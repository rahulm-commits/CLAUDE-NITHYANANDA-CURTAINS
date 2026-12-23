import { and, count, desc, eq, ne, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  calculationProfiles,
  customers,
  employees,
  fittingRecords,
  orders,
  payments,
  procurementItems,
  productionLogs,
  rolePermissions,
  tasks,
} from './schema.ts';
import {
  CURTAIN_TYPES,
  DEFAULT_ROLE_PERMISSIONS,
  DESIGNATIONS,
  MODULE_KEYS,
  type Designation,
  type ModuleKey,
  type ModulePermission,
  type PermissionMap,
} from '../shared/rbac.ts';

export type EmployeeRecord = typeof employees.$inferSelect;

const BOOTSTRAP_OWNER_EMAIL = (process.env.OWNER_EMAIL || 'Rahul.mathumal123@gmail.com').toLowerCase();

let defaultsSeededPromise: Promise<void> | null = null;

export async function ensureDefaultsSeeded(): Promise<void> {
  if (!defaultsSeededPromise) {
    defaultsSeededPromise = (async () => {
      try {
        // Seed default role permissions if missing (never overwrites existing customized rows)
        const permissionRows: Array<{
          designation: string;
          moduleKey: string;
          canView: boolean;
          canCreate: boolean;
          canEdit: boolean;
          canDelete: boolean;
          canOverride: boolean;
        }> = [];

        for (const designation of DESIGNATIONS) {
          const map = DEFAULT_ROLE_PERMISSIONS[designation];
          for (const moduleKey of MODULE_KEYS) {
            permissionRows.push({
              designation,
              moduleKey,
              ...map[moduleKey],
            });
          }
        }

        await db
          .insert(rolePermissions)
          .values(permissionRows)
          .onConflictDoNothing({
            target: [rolePermissions.designation, rolePermissions.moduleKey],
          });

        // Seed unconfigured calculation profiles for the 9 curtain types (zero invented formulas)
        const profileRows = CURTAIN_TYPES.map((curtainType) => ({
          curtainType,
          isConfigured: false,
          formulaNotes: 'Awaiting management formula configuration',
        }));

        await db
          .insert(calculationProfiles)
          .values(profileRows)
          .onConflictDoNothing({
            target: calculationProfiles.curtainType,
          });
      } catch (error) {
        defaultsSeededPromise = null;
        console.error('Failed seeding default RBAC and calculation profiles:', error);
        throw new Error('Failed to initialize system defaults.', { cause: error });
      }
    })();
  }
  return defaultsSeededPromise;
}

export async function getPermissionsForDesignation(designation: string): Promise<PermissionMap> {
  try {
    await ensureDefaultsSeeded();
    const rows = await db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.designation, designation));

    const fallback =
      DEFAULT_ROLE_PERMISSIONS[designation as Designation] ||
      DEFAULT_ROLE_PERMISSIONS['Call and Site Collection'];

    const map = {} as PermissionMap;
    for (const key of MODULE_KEYS) {
      map[key] = { ...fallback[key] };
    }
    for (const row of rows) {
      const key = row.moduleKey as ModuleKey;
      if (MODULE_KEYS.includes(key)) {
        map[key] = {
          canView: row.canView,
          canCreate: row.canCreate,
          canEdit: row.canEdit,
          canDelete: row.canDelete,
          canOverride: row.canOverride,
        };
      }
    }
    return map;
  } catch (error) {
    console.error('Failed loading role permissions:', error);
    throw new Error('Could not load role permissions.', { cause: error });
  }
}

export async function syncAuthenticatedEmployee(params: {
  uid: string;
  email: string;
  name?: string;
  avatarUrl?: string;
}): Promise<{ employee: EmployeeRecord | null; reason?: 'unregistered' }> {
  const normalizedEmail = params.email.trim().toLowerCase();

  try {
    await ensureDefaultsSeeded();

    // 1. Match by Firebase UID first
    const byUid = await db
      .select()
      .from(employees)
      .where(eq(employees.uid, params.uid))
      .limit(1);

    if (byUid.length > 0) {
      const updated = await db
        .update(employees)
        .set({
          avatarUrl: params.avatarUrl || byUid[0].avatarUrl,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(employees.id, byUid[0].id))
        .returning();
      return { employee: updated[0] };
    }

    // 2. Match pre-invited employee by normalized email
    const byEmail = await db
      .select()
      .from(employees)
      .where(sql`lower(${employees.email}) = ${normalizedEmail}`)
      .limit(1);

    if (byEmail.length > 0) {
      const updated = await db
        .update(employees)
        .set({
          uid: params.uid,
          avatarUrl: params.avatarUrl || byEmail[0].avatarUrl,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(employees.id, byEmail[0].id))
        .returning();
      return { employee: updated[0] };
    }

    // 3. Bootstrap Owner if first user or matching configured owner email
    const [{ totalEmployees }] = await db
      .select({ totalEmployees: count() })
      .from(employees);

    if (totalEmployees === 0 || normalizedEmail === BOOTSTRAP_OWNER_EMAIL) {
      const nextCode = `NC-EMP-${String(totalEmployees + 1).padStart(3, '0')}`;
      const inserted = await db
        .insert(employees)
        .values({
          uid: params.uid,
          employeeCode: nextCode,
          name: params.name?.trim() || normalizedEmail.split('@')[0],
          email: normalizedEmail,
          designation: 'Super Admin / Owner',
          isActive: true,
          salaryMonthly: 0,
          avatarUrl: params.avatarUrl || null,
          lastLoginAt: new Date(),
        })
        .onConflictDoUpdate({
          target: employees.email,
          set: {
            uid: params.uid,
            avatarUrl: params.avatarUrl || null,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          },
        })
        .returning();

      await recordAuditLog({
        employeeId: inserted[0].id,
        entityType: 'employee',
        entityId: String(inserted[0].id),
        action: 'bootstrap_owner',
        summary: `Registered ${inserted[0].name} (${normalizedEmail}) as Super Admin / Owner`,
        afterJson: { designation: 'Super Admin / Owner', email: normalizedEmail },
      });

      return { employee: inserted[0] };
    }

    return { employee: null, reason: 'unregistered' };
  } catch (error) {
    console.error('Failed syncing authenticated employee:', error);
    throw new Error('Failed to verify employee account.', { cause: error });
  }
}

export async function getOrCreateTestEmployee(designation: Designation): Promise<EmployeeRecord> {
  const index = Math.max(1, DESIGNATIONS.indexOf(designation) + 1);
  const slug = designation
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const email = `test.${slug}@nithyananda.local`;
  const uid = `test-uid-${slug}`;
  const employeeCode = `NC-TEST-${String(index).padStart(2, '0')}`;

  try {
    await ensureDefaultsSeeded();

    const [inserted] = await db
      .insert(employees)
      .values({
        uid,
        employeeCode,
        name: `Test ${designation}`,
        email,
        phone: '+91 90000 00000',
        designation,
        isActive: true,
        salaryMonthly: 0,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: employees.email,
        set: {
          uid,
          designation,
          isActive: true,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning();

    return inserted;
  } catch (error) {
    console.error('Failed provisioning test employee:', error);
    throw new Error('Unable to create test session.', { cause: error });
  }
}

export async function listEmployees(includeSalary: boolean) {
  try {
    const rows = await db.select().from(employees).orderBy(employees.id);
    return rows.map((emp) => ({
      id: emp.id,
      employeeCode: emp.employeeCode,
      name: emp.name,
      email: emp.email,
      phone: emp.phone,
      designation: emp.designation,
      isActive: emp.isActive,
      salaryMonthly: includeSalary ? emp.salaryMonthly : null,
      avatarUrl: emp.avatarUrl,
      lastLoginAt: emp.lastLoginAt,
      createdAt: emp.createdAt,
    }));
  } catch (error) {
    console.error('Failed listing employees:', error);
    throw new Error('Unable to load employee directory.', { cause: error });
  }
}

export async function createEmployeeRecord(
  actor: EmployeeRecord,
  input: {
    name: string;
    email: string;
    phone?: string;
    designation: Designation;
    salaryMonthly?: number;
    isActive?: boolean;
  }
) {
  try {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await db
      .select()
      .from(employees)
      .where(sql`lower(${employees.email}) = ${normalizedEmail}`)
      .limit(1);

    if (existing.length > 0) {
      throw new Error('An employee with this email already exists.');
    }

    const [{ total }] = await db.select({ total: count() }).from(employees);
    const employeeCode = `NC-EMP-${String(total + 1).padStart(3, '0')}`;

    const [created] = await db
      .insert(employees)
      .values({
        employeeCode,
        name: input.name.trim(),
        email: normalizedEmail,
        phone: input.phone?.trim() || null,
        designation: input.designation,
        isActive: input.isActive ?? true,
        salaryMonthly: Math.max(0, Math.round(input.salaryMonthly ?? 0)),
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'employee',
      entityId: String(created.id),
      action: 'create',
      summary: `Created employee ${created.name} (${created.designation})`,
      afterJson: {
        employeeCode: created.employeeCode,
        email: created.email,
        designation: created.designation,
        isActive: created.isActive,
      },
    });

    return created;
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    console.error('Failed creating employee:', error);
    throw new Error('Unable to create employee record.', { cause: error });
  }
}

export async function updateEmployeeRecord(
  actor: EmployeeRecord,
  targetId: number,
  updates: {
    name?: string;
    phone?: string | null;
    designation?: Designation;
    isActive?: boolean;
    salaryMonthly?: number;
  },
  canEditSalary: boolean
) {
  try {
    const [existing] = await db
      .select()
      .from(employees)
      .where(eq(employees.id, targetId))
      .limit(1);

    if (!existing) {
      throw new Error('Employee not found.');
    }

    if (existing.id === actor.id && updates.isActive === false) {
      throw new Error('You cannot deactivate your own active session account.');
    }

    const nextValues: Partial<typeof employees.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (updates.name !== undefined) nextValues.name = updates.name.trim();
    if (updates.phone !== undefined) nextValues.phone = updates.phone?.trim() || null;
    if (updates.designation !== undefined) nextValues.designation = updates.designation;
    if (updates.isActive !== undefined) nextValues.isActive = updates.isActive;
    if (canEditSalary && updates.salaryMonthly !== undefined) {
      nextValues.salaryMonthly = Math.max(0, Math.round(updates.salaryMonthly));
    }

    const [updated] = await db
      .update(employees)
      .set(nextValues)
      .where(eq(employees.id, targetId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'employee',
      entityId: String(updated.id),
      action: 'update',
      summary: `Updated employee ${updated.name} (${updated.designation})`,
      beforeJson: {
        designation: existing.designation,
        isActive: existing.isActive,
      },
      afterJson: {
        designation: updated.designation,
        isActive: updated.isActive,
      },
    });

    return updated;
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      (error.message === 'Employee not found.' ||
        error.message.includes('cannot deactivate your own'))
    ) {
      throw error;
    }
    console.error('Failed updating employee:', error);
    throw new Error('Unable to update employee record.', { cause: error });
  }
}

export async function listAllRolePermissions() {
  try {
    await ensureDefaultsSeeded();
    const rows = await db.select().from(rolePermissions);
    const matrix: Record<string, PermissionMap> = {};
    for (const designation of DESIGNATIONS) {
      matrix[designation] = { ...DEFAULT_ROLE_PERMISSIONS[designation] };
    }
    for (const row of rows) {
      const key = row.moduleKey as ModuleKey;
      if (matrix[row.designation] && MODULE_KEYS.includes(key)) {
        matrix[row.designation][key] = {
          canView: row.canView,
          canCreate: row.canCreate,
          canEdit: row.canEdit,
          canDelete: row.canDelete,
          canOverride: row.canOverride,
        };
      }
    }
    return matrix;
  } catch (error) {
    console.error('Failed loading permission matrix:', error);
    throw new Error('Unable to load permission matrix.', { cause: error });
  }
}

export async function updateDesignationPermissions(
  actor: EmployeeRecord,
  designation: Designation,
  permissions: Partial<Record<ModuleKey, ModulePermission>>
) {
  try {
    await ensureDefaultsSeeded();

    for (const moduleKey of Object.keys(permissions) as ModuleKey[]) {
      if (!MODULE_KEYS.includes(moduleKey)) continue;
      const perm = permissions[moduleKey];
      if (!perm) continue;

      // Safeguard: Super Admin / Owner always retains access to employees & settings
      const safePerm: ModulePermission =
        designation === 'Super Admin / Owner' &&
        (moduleKey === 'employees' || moduleKey === 'dashboard')
          ? {
              canView: true,
              canCreate: true,
              canEdit: true,
              canDelete: true,
              canOverride: true,
            }
          : {
              canView: Boolean(perm.canView),
              canCreate: Boolean(perm.canCreate),
              canEdit: Boolean(perm.canEdit),
              canDelete: Boolean(perm.canDelete),
              canOverride: Boolean(perm.canOverride),
            };

      await db
        .insert(rolePermissions)
        .values({
          designation,
          moduleKey,
          ...safePerm,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [rolePermissions.designation, rolePermissions.moduleKey],
          set: {
            ...safePerm,
            updatedAt: new Date(),
          },
        });
    }

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'role_permissions',
      entityId: designation,
      action: 'update_permissions',
      summary: `Updated module permissions for ${designation}`,
      afterJson: permissions,
    });

    return await getPermissionsForDesignation(designation);
  } catch (error) {
    console.error('Failed updating role permissions:', error);
    throw new Error('Unable to update role permissions.', { cause: error });
  }
}

export async function getDashboardSummary(
  employee: EmployeeRecord,
  permissions: PermissionMap
) {
  try {
    const statusRows = await db
      .select({
        status: orders.status,
        total: count(),
      })
      .from(orders)
      .groupBy(orders.status);

    const statusCounts: Record<string, number> = {
      new_enquiry: 0,
      site_visit_pending: 0,
      measurement_pending: 0,
      procurement_pending: 0,
      cutting_pending: 0,
      stitching_pending: 0,
      packing_pending: 0,
      fitting_pending: 0,
      completed: 0,
      cancelled: 0,
    };

    for (const row of statusRows) {
      statusCounts[row.status] = Number(row.total);
    }

    const ongoingOrders =
      statusCounts.new_enquiry +
      statusCounts.site_visit_pending +
      statusCounts.measurement_pending +
      statusCounts.procurement_pending +
      statusCounts.cutting_pending +
      statusCounts.stitching_pending +
      statusCounts.packing_pending +
      statusCounts.fitting_pending;

    // Financial KPIs only computed if employee has financial/billing/orders visibility
    const canSeeFinancials =
      permissions.billing.canView ||
      permissions.profit_finance.canView ||
      permissions.pricing.canView;

    let totalAdvancesInr = 0;
    let pendingPaymentsInr = 0;

    if (canSeeFinancials) {
      const [financialAgg] = await db
        .select({
          advances: sql<number>`coalesce(sum(${orders.advanceTotalInr}), 0)`,
          outstanding: sql<number>`coalesce(sum(greatest(0, ${orders.totalOrderValueInr} - ${orders.totalPaidInr})), 0)`,
        })
        .from(orders)
        .where(ne(orders.status, 'cancelled'));

      totalAdvancesInr = Number(financialAgg?.advances ?? 0);
      pendingPaymentsInr = Number(financialAgg?.outstanding ?? 0);
    }

    const [{ totalCustomers }] = await db.select({ totalCustomers: count() }).from(customers);

    const [{ pendingTasksCount }] = await db
      .select({ pendingTasksCount: count() })
      .from(tasks)
      .where(
        and(
          ne(tasks.status, 'completed'),
          employee.designation === 'Super Admin / Owner' || employee.designation === 'Management'
            ? sql`true`
            : eq(tasks.assignedToId, employee.id)
        )
      );

    const [{ followUpCount }] = await db
      .select({ followUpCount: count() })
      .from(tasks)
      .where(and(eq(tasks.taskType, 'follow_up'), ne(tasks.status, 'completed')));

    const [{ unconfiguredProfilesCount }] = await db
      .select({ unconfiguredProfilesCount: count() })
      .from(calculationProfiles)
      .where(eq(calculationProfiles.isConfigured, false));

    const [{ pendingProcurementCount }] = await db
      .select({ pendingProcurementCount: count() })
      .from(procurementItems)
      .where(ne(procurementItems.status, 'Completed'));

    const [{ activeProductionCount }] = await db
      .select({ activeProductionCount: count() })
      .from(productionLogs)
      .where(ne(productionLogs.status, 'Completed'));

    const [{ pendingFittingCount }] = await db
      .select({ pendingFittingCount: count() })
      .from(fittingRecords)
      .where(ne(fittingRecords.status, 'Completed'));

    const recentTasks = await db
      .select({
        id: tasks.id,
        title: tasks.title,
        taskType: tasks.taskType,
        priority: tasks.priority,
        status: tasks.status,
        dueDate: tasks.dueDate,
      })
      .from(tasks)
      .where(ne(tasks.status, 'completed'))
      .orderBy(desc(tasks.createdAt))
      .limit(6);

    const [{ recordedPaymentsCount }] = await db
      .select({ recordedPaymentsCount: count() })
      .from(payments);

    return {
      metrics: {
        ongoingOrders,
        newEnquiries: statusCounts.new_enquiry,
        pendingSiteVisits: statusCounts.site_visit_pending,
        pendingMeasurements: statusCounts.measurement_pending,
        pendingProcurement: Math.max(statusCounts.procurement_pending, Number(pendingProcurementCount)),
        pendingCutting: statusCounts.cutting_pending,
        pendingStitching: statusCounts.stitching_pending,
        pendingPacking: statusCounts.packing_pending,
        pendingFitting: Math.max(statusCounts.fitting_pending, Number(pendingFittingCount)),
        completedOrders: statusCounts.completed,
        totalCustomers: Number(totalCustomers),
        pendingTasksCount: Number(pendingTasksCount),
        followUpCount: Number(followUpCount),
        activeProductionCount: Number(activeProductionCount),
        unconfiguredProfilesCount: Number(unconfiguredProfilesCount),
        totalAdvancesInr: canSeeFinancials ? totalAdvancesInr : null,
        pendingPaymentsInr: canSeeFinancials ? pendingPaymentsInr : null,
        recordedPaymentsCount: canSeeFinancials ? Number(recordedPaymentsCount) : null,
      },
      pipeline: [
        { key: 'new_enquiry', label: 'New Enquiries', count: statusCounts.new_enquiry },
        { key: 'site_visit_pending', label: 'Site Visits', count: statusCounts.site_visit_pending },
        { key: 'measurement_pending', label: 'Measurements', count: statusCounts.measurement_pending },
        { key: 'procurement_pending', label: 'Procurement', count: statusCounts.procurement_pending },
        { key: 'cutting_pending', label: 'Cutting', count: statusCounts.cutting_pending },
        { key: 'stitching_pending', label: 'Stitching', count: statusCounts.stitching_pending },
        { key: 'packing_pending', label: 'Packing', count: statusCounts.packing_pending },
        { key: 'fitting_pending', label: 'Fitting', count: statusCounts.fitting_pending },
        { key: 'completed', label: 'Completed', count: statusCounts.completed },
      ],
      recentTasks,
    };
  } catch (error) {
    console.error('Failed loading dashboard summary:', error);
    throw new Error('Unable to load dashboard summary.', { cause: error });
  }
}

export async function listAuditLogs(limitCount = 40) {
  try {
    return await db
      .select({
        id: auditLogs.id,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        action: auditLogs.action,
        summary: auditLogs.summary,
        createdAt: auditLogs.createdAt,
        employeeName: employees.name,
        employeeDesignation: employees.designation,
      })
      .from(auditLogs)
      .leftJoin(employees, eq(auditLogs.employeeId, employees.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limitCount);
  } catch (error) {
    console.error('Failed listing audit logs:', error);
    throw new Error('Unable to load audit logs.', { cause: error });
  }
}

export async function recordAuditLog(entry: {
  employeeId: number | null;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  beforeJson?: unknown;
  afterJson?: unknown;
}) {
  try {
    await db.insert(auditLogs).values({
      employeeId: entry.employeeId,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      summary: entry.summary,
      beforeJson: entry.beforeJson ?? null,
      afterJson: entry.afterJson ?? null,
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}
