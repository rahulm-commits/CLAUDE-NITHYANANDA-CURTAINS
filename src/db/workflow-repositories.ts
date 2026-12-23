import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  appSettings,
  bracketTypes,
  calculationProfiles,
  customers,
  employees,
  fittingRecords,
  materialRequirements,
  orderExpenses,
  orders,
  payments,
  pricingSettings,
  procurementItems,
  productionLogs,
  stickyNotes,
  tasks,
  windows,
} from './schema.ts';
import { ensureDefaultsSeeded, recordAuditLog, type EmployeeRecord } from './repositories.ts';
import {
  calculateOrderMaterials,
  calculateWindowMaterials,
  type CalculationProfileConfig,
} from '../shared/calculation-engine.ts';
import {
  allocateMonthlySalariesToOrders,
  calculateNetOrderTotal,
  computeOrderPricingEstimate,
  type PricingSettingInput,
  type SalaryAllocationMethod,
} from '../shared/pricing-engine.ts';

// ---------------------------------------------------------------------------
// 1. CUSTOMERS & ORDERS
// ---------------------------------------------------------------------------
export async function listCustomersAndOrders(filters?: {
  search?: string;
  status?: string;
  employeeId?: number;
  dateFrom?: string;
  dateTo?: string;
}) {
  try {
    const customerRows = await db.select().from(customers).orderBy(desc(customers.createdAt));
    const orderRows = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        customerId: orders.customerId,
        enquiryDate: orders.enquiryDate,
        siteVisitDate: orders.siteVisitDate,
        requirementDate: orders.requirementDate,
        status: orders.status,
        pendingActivity: orders.pendingActivity,
        assignedToId: orders.assignedToId,
        measurementUnit: orders.measurementUnit,
        materialCostInr: orders.materialCostInr,
        stitchingChargeInr: orders.stitchingChargeInr,
        fittingChargeInr: orders.fittingChargeInr,
        additionalChargesInr: orders.additionalChargesInr,
        discountInr: orders.discountInr,
        advanceTotalInr: orders.advanceTotalInr,
        totalPaidInr: orders.totalPaidInr,
        totalOrderValueInr: orders.totalOrderValueInr,
        calcSnapshotJson: orders.calcSnapshotJson,
        createdAt: orders.createdAt,
        updatedAt: orders.updatedAt,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
        customerAltPhone: customers.altPhone,
        customerAddress: customers.address,
        customerFlatDetails: customers.flatDetails,
        customerPhotoUrl: customers.photoUrl,
        customerGpsLat: customers.gpsLat,
        customerGpsLng: customers.gpsLng,
        customerMapsUrl: customers.mapsUrl,
        assignedEmployeeName: employees.name,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .leftJoin(employees, eq(orders.assignedToId, employees.id))
      .orderBy(desc(orders.createdAt));

    let filteredOrders = orderRows;

    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      filteredOrders = filteredOrders.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          (o.customerAltPhone || '').toLowerCase().includes(q) ||
          o.customerAddress.toLowerCase().includes(q)
      );
    }
    if (filters?.status && filters.status !== 'all') {
      if (filters.status === 'ongoing') {
        filteredOrders = filteredOrders.filter(
          (o) => o.status !== 'completed' && o.status !== 'cancelled'
        );
      } else {
        filteredOrders = filteredOrders.filter((o) => o.status === filters.status);
      }
    }
    if (filters?.employeeId) {
      filteredOrders = filteredOrders.filter((o) => o.assignedToId === filters.employeeId);
    }
    if (filters?.dateFrom) {
      filteredOrders = filteredOrders.filter((o) => o.enquiryDate >= filters.dateFrom!);
    }
    if (filters?.dateTo) {
      filteredOrders = filteredOrders.filter((o) => o.enquiryDate <= filters.dateTo!);
    }

    return { customers: customerRows, orders: filteredOrders };
  } catch (error) {
    console.error('Failed listing customers and orders:', error);
    throw new Error('Unable to load customers and orders.', { cause: error });
  }
}

export async function createCustomerRecord(
  actor: EmployeeRecord,
  input: {
    name: string;
    primaryPhone: string;
    altPhone?: string | null;
    address: string;
    flatDetails?: string | null;
    photoUrl?: string | null;
    gpsLat?: number | null;
    gpsLng?: number | null;
    mapsUrl?: string | null;
  }
) {
  try {
    const cleanPhone = input.primaryPhone.trim();
    const mapsUrl =
      input.mapsUrl?.trim() ||
      (typeof input.gpsLat === 'number' && typeof input.gpsLng === 'number'
        ? `https://www.google.com/maps?q=${input.gpsLat},${input.gpsLng}`
        : null);

    const [created] = await db
      .insert(customers)
      .values({
        name: input.name.trim(),
        primaryPhone: cleanPhone,
        altPhone: input.altPhone?.trim() || null,
        address: input.address.trim(),
        flatDetails: input.flatDetails?.trim() || null,
        photoUrl: input.photoUrl || null,
        gpsLat: typeof input.gpsLat === 'number' ? input.gpsLat : null,
        gpsLng: typeof input.gpsLng === 'number' ? input.gpsLng : null,
        mapsUrl,
        createdById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'customer',
      entityId: String(created.id),
      action: 'create',
      summary: `Registered customer ${created.name} (${created.primaryPhone})`,
    });

    return created;
  } catch (error) {
    console.error('Failed creating customer:', error);
    throw new Error('Unable to register customer.', { cause: error });
  }
}

export async function updateCustomerRecord(
  actor: EmployeeRecord,
  customerId: number,
  updates: Partial<{
    name: string;
    primaryPhone: string;
    altPhone: string | null;
    address: string;
    flatDetails: string | null;
    photoUrl: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    mapsUrl: string | null;
  }>
) {
  try {
    const [existing] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    if (!existing) throw new Error('Customer not found.');

    const [updated] = await db
      .update(customers)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'customer',
      entityId: String(customerId),
      action: 'update',
      summary: `Updated customer ${updated.name}`,
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Customer not found.') throw error;
    console.error('Failed updating customer:', error);
    throw new Error('Unable to update customer details.', { cause: error });
  }
}

async function generateNextOrderNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const [{ total }] = await db.select({ total: count() }).from(orders);
  let seq = Number(total) + 1;
  while (true) {
    const candidate = `NC-${year}-${String(seq).padStart(4, '0')}`;
    const existing = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderNumber, candidate))
      .limit(1);
    if (existing.length === 0) return candidate;
    seq += 1;
  }
}

export async function createOrderRecord(
  actor: EmployeeRecord,
  input: {
    customerId: number;
    enquiryDate: string;
    siteVisitDate?: string | null;
    requirementDate?: string | null;
    status?: string;
    pendingActivity?: string;
    assignedToId?: number | null;
    measurementUnit?: string;
    clientMutationId?: string | null;
  }
) {
  try {
    // Idempotency check for offline sync deduplication
    if (input.clientMutationId) {
      const existing = await db
        .select()
        .from(orders)
        .where(eq(orders.clientMutationId, input.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        return existing[0];
      }
    }

    const orderNumber = await generateNextOrderNumber();
    const [created] = await db
      .insert(orders)
      .values({
        orderNumber,
        customerId: input.customerId,
        enquiryDate: input.enquiryDate,
        siteVisitDate: input.siteVisitDate || null,
        requirementDate: input.requirementDate || null,
        status: input.status || 'new_enquiry',
        pendingActivity: input.pendingActivity || 'Schedule site visit',
        assignedToId: input.assignedToId ?? actor.id,
        measurementUnit: input.measurementUnit || 'inches',
        clientMutationId: input.clientMutationId || null,
        createdById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order',
      entityId: String(created.id),
      action: 'create',
      summary: `Created order ${created.orderNumber}`,
      afterJson: { orderNumber: created.orderNumber, status: created.status },
    });

    return created;
  } catch (error) {
    console.error('Failed creating order:', error);
    throw new Error('Unable to create order.', { cause: error });
  }
}

export async function updateOrderRecord(
  actor: EmployeeRecord,
  orderId: number,
  updates: {
    status?: string;
    pendingActivity?: string;
    siteVisitDate?: string | null;
    requirementDate?: string | null;
    assignedToId?: number | null;
    measurementUnit?: string;
    expectedUpdatedAt?: string;
    overrideProcurementGate?: boolean;
    overrideReason?: string;
  },
  canOverride: boolean
) {
  try {
    const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!existing) throw new Error('Order not found.');

    if (
      updates.expectedUpdatedAt &&
      new Date(existing.updatedAt).getTime() > new Date(updates.expectedUpdatedAt).getTime() + 1000
    ) {
      const conflictErr = new Error(
        `Conflict: Order ${existing.orderNumber} was modified online by another employee.`
      );
      (conflictErr as Error & { statusCode?: number }).statusCode = 409;
      throw conflictErr;
    }

    // Production readiness gate when transitioning to cutting/stitching/packing/fitting
    const productionStatuses = [
      'cutting_pending',
      'stitching_pending',
      'packing_pending',
      'fitting_pending',
    ];
    if (updates.status && productionStatuses.includes(updates.status)) {
      const procRows = await db
        .select()
        .from(procurementItems)
        .where(eq(procurementItems.orderId, orderId));

      const unready = procRows.filter(
        (p) => p.status !== 'Received' && p.status !== 'Completed' && !p.overrideReadyById
      );

      if (unready.length > 0) {
        if (!updates.overrideProcurementGate || !canOverride) {
          const gateErr = new Error(
            `${unready.length} material item(s) are not yet received. Complete procurement or request an authorized override.`
          );
          (gateErr as Error & { statusCode?: number }).statusCode = 400;
          throw gateErr;
        }
        await db
          .update(procurementItems)
          .set({
            overrideReadyById: actor.id,
            overrideReason: updates.overrideReason || 'Authorized production override',
            updatedAt: new Date(),
          })
          .where(eq(procurementItems.orderId, orderId));
      }
    }

    const [updated] = await db
      .update(orders)
      .set({
        status: updates.status ?? existing.status,
        pendingActivity: updates.pendingActivity ?? existing.pendingActivity,
        siteVisitDate:
          updates.siteVisitDate !== undefined ? updates.siteVisitDate : existing.siteVisitDate,
        requirementDate:
          updates.requirementDate !== undefined
            ? updates.requirementDate
            : existing.requirementDate,
        assignedToId:
          updates.assignedToId !== undefined ? updates.assignedToId : existing.assignedToId,
        measurementUnit: updates.measurementUnit ?? existing.measurementUnit,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order',
      entityId: String(orderId),
      action: 'update',
      summary: `Updated order ${updated.orderNumber} (${existing.status} -> ${updated.status})`,
      beforeJson: { status: existing.status },
      afterJson: { status: updated.status },
    });

    return updated;
  } catch (error) {
    if (
      error instanceof Error &&
      ('statusCode' in error || error.message === 'Order not found.')
    ) {
      throw error;
    }
    console.error('Failed updating order:', error);
    throw new Error('Unable to update order.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 2. CUSTOMER STICKY NOTEPAD
// ---------------------------------------------------------------------------
export async function listStickyNotes(customerId: number, orderId?: number) {
  try {
    return await db
      .select({
        id: stickyNotes.id,
        customerId: stickyNotes.customerId,
        orderId: stickyNotes.orderId,
        entryDate: stickyNotes.entryDate,
        noteText: stickyNotes.noteText,
        createdAt: stickyNotes.createdAt,
        updatedAt: stickyNotes.updatedAt,
        authorName: employees.name,
        authorDesignation: employees.designation,
      })
      .from(stickyNotes)
      .leftJoin(employees, eq(stickyNotes.authorId, employees.id))
      .where(
        orderId
          ? and(eq(stickyNotes.customerId, customerId), eq(stickyNotes.orderId, orderId))
          : eq(stickyNotes.customerId, customerId)
      )
      .orderBy(desc(stickyNotes.createdAt));
  } catch (error) {
    console.error('Failed loading sticky notes:', error);
    throw new Error('Unable to load sticky notes.', { cause: error });
  }
}

export async function createStickyNote(
  actor: EmployeeRecord,
  input: { customerId: number; orderId?: number | null; entryDate: string; noteText: string }
) {
  try {
    const [created] = await db
      .insert(stickyNotes)
      .values({
        customerId: input.customerId,
        orderId: input.orderId ?? null,
        authorId: actor.id,
        entryDate: input.entryDate,
        noteText: input.noteText.trim(),
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving sticky note:', error);
    throw new Error('Unable to save sticky note.', { cause: error });
  }
}

export async function updateStickyNote(
  actor: EmployeeRecord,
  noteId: number,
  noteText: string
) {
  try {
    const [updated] = await db
      .update(stickyNotes)
      .set({ noteText: noteText.trim(), updatedAt: new Date() })
      .where(eq(stickyNotes.id, noteId))
      .returning();
    if (!updated) throw new Error('Note not found.');
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'sticky_note',
      entityId: String(noteId),
      action: 'update',
      summary: `Edited sticky note #${noteId}`,
    });
    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Note not found.') throw error;
    console.error('Failed updating sticky note:', error);
    throw new Error('Unable to update sticky note.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 3. CENTRAL TO-DO LIST & FOLLOW-UP REMINDERS
// ---------------------------------------------------------------------------
export async function listTasks(actor: EmployeeRecord) {
  try {
    const isMgmt =
      actor.designation === 'Super Admin / Owner' || actor.designation === 'Management';
    return await db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        taskType: tasks.taskType,
        priority: tasks.priority,
        status: tasks.status,
        dueDate: tasks.dueDate,
        assignedToId: tasks.assignedToId,
        createdById: tasks.createdById,
        customerId: tasks.customerId,
        orderId: tasks.orderId,
        completedAt: tasks.completedAt,
        createdAt: tasks.createdAt,
        assignedToName: employees.name,
        customerName: customers.name,
        orderNumber: orders.orderNumber,
      })
      .from(tasks)
      .leftJoin(employees, eq(tasks.assignedToId, employees.id))
      .leftJoin(customers, eq(tasks.customerId, customers.id))
      .leftJoin(orders, eq(tasks.orderId, orders.id))
      .where(
        isMgmt
          ? sql`true`
          : or(eq(tasks.assignedToId, actor.id), eq(tasks.createdById, actor.id))
      )
      .orderBy(desc(tasks.createdAt));
  } catch (error) {
    console.error('Failed listing tasks:', error);
    throw new Error('Unable to load tasks.', { cause: error });
  }
}

export async function createTaskRecord(
  actor: EmployeeRecord,
  input: {
    title: string;
    description?: string | null;
    taskType?: string;
    priority?: string;
    dueDate?: string | null;
    assignedToId?: number | null;
    customerId?: number | null;
    orderId?: number | null;
  }
) {
  try {
    const [created] = await db
      .insert(tasks)
      .values({
        title: input.title.trim(),
        description: input.description?.trim() || null,
        taskType: input.taskType === 'follow_up' ? 'follow_up' : 'todo',
        priority: input.priority || 'medium',
        status: 'pending',
        dueDate: input.dueDate || null,
        assignedToId: input.assignedToId ?? actor.id,
        createdById: actor.id,
        customerId: input.customerId ?? null,
        orderId: input.orderId ?? null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed creating task:', error);
    throw new Error('Unable to create task.', { cause: error });
  }
}

export async function updateTaskRecord(
  taskId: number,
  updates: {
    status?: string;
    priority?: string;
    dueDate?: string | null;
    assignedToId?: number | null;
    description?: string | null;
  }
) {
  try {
    const [existing] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
    if (!existing) throw new Error('Task not found.');

    const nextStatus = updates.status ?? existing.status;
    const [updated] = await db
      .update(tasks)
      .set({
        status: nextStatus,
        priority: updates.priority ?? existing.priority,
        dueDate: updates.dueDate !== undefined ? updates.dueDate : existing.dueDate,
        assignedToId:
          updates.assignedToId !== undefined ? updates.assignedToId : existing.assignedToId,
        description:
          updates.description !== undefined ? updates.description : existing.description,
        completedAt: nextStatus === 'completed' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Task not found.') throw error;
    console.error('Failed updating task:', error);
    throw new Error('Unable to update task.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 4. MEASUREMENTS, CALCULATION PROFILES, BRACKETS & MATERIAL REQUIREMENTS
// ---------------------------------------------------------------------------
export async function listCalculationProfiles() {
  try {
    await ensureDefaultsSeeded();
    return await db.select().from(calculationProfiles).orderBy(calculationProfiles.id);
  } catch (error) {
    console.error('Failed loading calculation profiles:', error);
    throw new Error('Unable to load calculation profiles.', { cause: error });
  }
}

export async function updateCalculationProfile(
  actor: EmployeeRecord,
  profileId: number,
  input: Partial<typeof calculationProfiles.$inferInsert>
) {
  try {
    const [updated] = await db
      .update(calculationProfiles)
      .set({
        fullnessRatio: input.fullnessRatio,
        fabricWidthInches: input.fabricWidthInches,
        fabricOrientation: input.fabricOrientation || 'vertical',
        hemAllowanceInches: input.hemAllowanceInches,
        headingAllowanceInches: input.headingAllowanceInches,
        bottomAllowanceInches: input.bottomAllowanceInches,
        patternRepeatInches: input.patternRepeatInches,
        clothBufferPct: input.clothBufferPct,
        pipeBufferInches: input.pipeBufferInches,
        accessoriesConfigJson: input.accessoriesConfigJson ?? null,
        isConfigured: Boolean(input.isConfigured),
        formulaNotes: input.formulaNotes ?? null,
        defaultImageUrl:
          input.defaultImageUrl !== undefined ? input.defaultImageUrl : undefined,
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(calculationProfiles.id, profileId))
      .returning();

    if (!updated) throw new Error('Calculation profile not found.');

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'calculation_profile',
      entityId: String(profileId),
      action: 'update',
      summary: `Updated calculation rules for ${updated.curtainType}`,
      afterJson: updated,
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Calculation profile not found.') throw error;
    console.error('Failed updating calculation profile:', error);
    throw new Error('Unable to save calculation profile.', { cause: error });
  }
}

export async function listBracketTypes() {
  try {
    return await db.select().from(bracketTypes).orderBy(bracketTypes.name);
  } catch (error) {
    console.error('Failed listing bracket types:', error);
    throw new Error('Unable to load bracket types.', { cause: error });
  }
}

export async function createBracketType(actor: EmployeeRecord, name: string) {
  try {
    const clean = name.trim();
    const [created] = await db
      .insert(bracketTypes)
      .values({ name: clean, createdById: actor.id })
      .onConflictDoNothing({ target: bracketTypes.name })
      .returning();
    if (created) return created;
    const [existing] = await db
      .select()
      .from(bracketTypes)
      .where(eq(bracketTypes.name, clean))
      .limit(1);
    return existing;
  } catch (error) {
    console.error('Failed creating bracket type:', error);
    throw new Error('Unable to add bracket type.', { cause: error });
  }
}

export async function syncOrderMaterialsAndSnapshot(orderId: number, forceRecalculate = false) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw new Error('Order not found.');

  const profiles = await listCalculationProfiles();
  const profileMap = new Map<string, CalculationProfileConfig>();
  for (const p of profiles) {
    profileMap.set(p.curtainType, {
      curtainType: p.curtainType,
      fullnessRatio: p.fullnessRatio,
      fabricWidthInches: p.fabricWidthInches,
      fabricOrientation: p.fabricOrientation,
      hemAllowanceInches: p.hemAllowanceInches,
      headingAllowanceInches: p.headingAllowanceInches,
      bottomAllowanceInches: p.bottomAllowanceInches,
      patternRepeatInches: p.patternRepeatInches,
      clothBufferPct: p.clothBufferPct,
      pipeBufferInches: p.pipeBufferInches,
      accessoriesConfigJson: (p.accessoriesConfigJson || null) as CalculationProfileConfig['accessoriesConfigJson'],
      isConfigured: p.isConfigured,
      formulaNotes: p.formulaNotes,
      defaultImageUrl: p.defaultImageUrl,
    });
  }

  const orderWindows = await db
    .select()
    .from(windows)
    .where(eq(windows.orderId, orderId))
    .orderBy(windows.id);

  // Use stored window calcResultJson if preserving snapshot and not recalculating
  const summary = calculateOrderMaterials(orderWindows, profileMap);

  for (const win of orderWindows) {
    if (forceRecalculate || !win.calcResultJson) {
      const calcRes = calculateWindowMaterials(win, profileMap.get(win.curtainType));
      await db
        .update(windows)
        .set({ calcResultJson: calcRes, updatedAt: new Date() })
        .where(eq(windows.id, win.id));
    }
  }

  // Upsert consolidated material_requirements & procurement_items
  const existingReqs = await db
    .select()
    .from(materialRequirements)
    .where(eq(materialRequirements.orderId, orderId));

  // Preserve overrides on matching category+itemName
  const overrideByKey = new Map<string, { adjustedQty: number | null; overrideReason: string | null }>();
  for (const req of existingReqs) {
    overrideByKey.set(`${req.category}::${req.itemName}`, {
      adjustedQty: req.adjustedQty,
      overrideReason: req.overrideReason,
    });
  }

  // Replace unlinked order-level consolidated requirements cleanly
  const existingProc = await db
    .select()
    .from(procurementItems)
    .where(eq(procurementItems.orderId, orderId));
  const procByReqName = new Map<string, typeof existingProc[number]>();
  for (const pr of existingProc) {
    const matchReq = existingReqs.find((r) => r.id === pr.materialReqId);
    if (matchReq) {
      procByReqName.set(`${matchReq.category}::${matchReq.itemName}`, pr);
    }
  }

  // Remove old procurement & material rows only for items no longer present, update existing or insert new
  const activeKeys = new Set(summary.consolidatedMaterials.map((m) => `${m.category}::${m.itemName}`));

  for (const oldReq of existingReqs) {
    const key = `${oldReq.category}::${oldReq.itemName}`;
    if (!activeKeys.has(key)) {
      await db.delete(procurementItems).where(eq(procurementItems.materialReqId, oldReq.id));
      await db.delete(materialRequirements).where(eq(materialRequirements.id, oldReq.id));
    }
  }

  for (const item of summary.consolidatedMaterials) {
    const key = `${item.category}::${item.itemName}`;
    const prevReq = existingReqs.find((r) => `${r.category}::${r.itemName}` === key);
    if (prevReq) {
      await db
        .update(materialRequirements)
        .set({
          calculatedQty: item.qty,
          unit: item.unit,
          updatedAt: new Date(),
        })
        .where(eq(materialRequirements.id, prevReq.id));
    } else {
      const [insertedReq] = await db
        .insert(materialRequirements)
        .values({
          orderId,
          category: item.category,
          itemName: item.itemName,
          calculatedQty: item.qty,
          unit: item.unit,
        })
        .returning();

      await db.insert(procurementItems).values({
        orderId,
        materialReqId: insertedReq.id,
        availableStock: 0,
        purchasedQty: 0,
        pendingQty: item.qty,
        status: 'Not Ordered',
      });
    }
  }

  await db
    .update(orders)
    .set({
      calcSnapshotJson: summary,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderId));

  return summary;
}

export async function listOrderWindowsWithCalc(orderId: number) {
  try {
    const orderWindows = await db
      .select()
      .from(windows)
      .where(eq(windows.orderId, orderId))
      .orderBy(windows.id);
    const profiles = await listCalculationProfiles();
    const profileMap = new Map<string, CalculationProfileConfig>();
    for (const p of profiles) {
      profileMap.set(p.curtainType, {
        curtainType: p.curtainType,
        fullnessRatio: p.fullnessRatio,
        fabricWidthInches: p.fabricWidthInches,
        fabricOrientation: p.fabricOrientation,
        hemAllowanceInches: p.hemAllowanceInches,
        headingAllowanceInches: p.headingAllowanceInches,
        bottomAllowanceInches: p.bottomAllowanceInches,
        patternRepeatInches: p.patternRepeatInches,
        clothBufferPct: p.clothBufferPct,
        pipeBufferInches: p.pipeBufferInches,
        accessoriesConfigJson: (p.accessoriesConfigJson || null) as CalculationProfileConfig['accessoriesConfigJson'],
        isConfigured: p.isConfigured,
        formulaNotes: p.formulaNotes,
        defaultImageUrl: p.defaultImageUrl,
      });
    }

    const summary = calculateOrderMaterials(orderWindows, profileMap);
    const enrichedWindows = orderWindows.map((w) => ({
      ...w,
      liveCalculation: calculateWindowMaterials(w, profileMap.get(w.curtainType)),
    }));
    const defaultImagesByType = Object.fromEntries(
      profiles.map((p) => [p.curtainType, p.defaultImageUrl || null])
    );

    return { windows: enrichedWindows, summary, defaultImagesByType };
  } catch (error) {
    console.error('Failed loading order windows:', error);
    throw new Error('Unable to load measurements for this order.', { cause: error });
  }
}

export async function generateRoomWindows(
  actor: EmployeeRecord,
  orderId: number,
  rooms: Array<{
    roomCategory: string;
    count: number;
    defaultCurtainType: string;
    unit: string;
    mountType?: string;
    pipeExtraInches?: number;
  }>
) {
  try {
    const existing = await db.select().from(windows).where(eq(windows.orderId, orderId));
    const inserted: typeof existing = [];

    for (const room of rooms) {
      const targetCount = Math.max(0, Math.min(50, Math.floor(room.count)));
      if (targetCount === 0) continue;
      const existingInRoom = existing.filter((w) => w.roomCategory === room.roomCategory).length;
      const prefix = room.roomCategory
        .split(/\s+/)
        .map((s) => s[0]?.toUpperCase() || 'W')
        .join('');
      const mountType =
        room.mountType === 'wall_curtain' || room.mountType === 'glass_curtain'
          ? room.mountType
          : 'window';
      const defaultExtra =
        typeof room.pipeExtraInches === 'number' && Number.isFinite(room.pipeExtraInches)
          ? Math.max(0, room.pipeExtraInches)
          : mountType === 'window' && !room.defaultCurtainType.includes('Inside the Window')
            ? 10
            : 0;

      for (let i = 1; i <= targetCount; i++) {
        const windowCode = `${prefix}-${existingInRoom + i}`;
        const [row] = await db
          .insert(windows)
          .values({
            orderId,
            roomCategory: room.roomCategory,
            windowCode,
            curtainType: room.defaultCurtainType,
            mountType,
            width: 0,
            height: 0,
            unit: room.unit || 'inches',
            pipeExtraInches: defaultExtra,
            bracketQty: 2,
            beltRequired: false,
            sideHookQty: 0,
            endCapQty: 2,
          })
          .returning();
        inserted.push(row);
      }
    }

    await syncOrderMaterialsAndSnapshot(orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(orderId),
      action: 'generate_windows',
      summary: `Generated ${inserted.length} window measurement cards for order #${orderId}`,
    });

    return inserted;
  } catch (error) {
    console.error('Failed generating room windows:', error);
    throw new Error('Unable to generate window cards.', { cause: error });
  }
}

export async function updateWindowMeasurement(
  windowId: number,
  updates: Partial<typeof windows.$inferInsert>
) {
  try {
    const [existing] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!existing) throw new Error('Window measurement not found.');

    const [updated] = await db
      .update(windows)
      .set({
        roomCategory: updates.roomCategory ?? existing.roomCategory,
        windowCode: updates.windowCode ?? existing.windowCode,
        curtainType: updates.curtainType ?? existing.curtainType,
        mountType: updates.mountType ?? existing.mountType,
        width: updates.width !== undefined ? Number(updates.width) : existing.width,
        height: updates.height !== undefined ? Number(updates.height) : existing.height,
        unit: updates.unit ?? existing.unit,
        pipeExtraInches:
          updates.pipeExtraInches !== undefined
            ? Math.max(0, Number(updates.pipeExtraInches))
            : existing.pipeExtraInches,
        bracketType: updates.bracketType !== undefined ? updates.bracketType : existing.bracketType,
        bracketQty:
          updates.bracketQty !== undefined ? Number(updates.bracketQty) : existing.bracketQty,
        beltRequired:
          updates.beltRequired !== undefined ? Boolean(updates.beltRequired) : existing.beltRequired,
        sideHookQty:
          updates.sideHookQty !== undefined ? Number(updates.sideHookQty) : existing.sideHookQty,
        endCapType: updates.endCapType !== undefined ? updates.endCapType : existing.endCapType,
        endCapQty:
          updates.endCapQty !== undefined ? Number(updates.endCapQty) : existing.endCapQty,
        frontCloth: updates.frontCloth !== undefined ? updates.frontCloth : existing.frontCloth,
        frontClothImageUrl:
          updates.frontClothImageUrl !== undefined
            ? updates.frontClothImageUrl
            : existing.frontClothImageUrl,
        backCloth: updates.backCloth !== undefined ? updates.backCloth : existing.backCloth,
        backClothImageUrl:
          updates.backClothImageUrl !== undefined
            ? updates.backClothImageUrl
            : existing.backClothImageUrl,
        cloth1: updates.cloth1 !== undefined ? updates.cloth1 : existing.cloth1,
        cloth1ImageUrl:
          updates.cloth1ImageUrl !== undefined ? updates.cloth1ImageUrl : existing.cloth1ImageUrl,
        cloth2: updates.cloth2 !== undefined ? updates.cloth2 : existing.cloth2,
        cloth2ImageUrl:
          updates.cloth2ImageUrl !== undefined ? updates.cloth2ImageUrl : existing.cloth2ImageUrl,
        cloth3: updates.cloth3 !== undefined ? updates.cloth3 : existing.cloth3,
        cloth3ImageUrl:
          updates.cloth3ImageUrl !== undefined ? updates.cloth3ImageUrl : existing.cloth3ImageUrl,
        notes: updates.notes !== undefined ? updates.notes : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(windows.id, windowId))
      .returning();

    await syncOrderMaterialsAndSnapshot(existing.orderId, true);
    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Window measurement not found.') throw error;
    console.error('Failed updating window:', error);
    throw new Error('Unable to save window measurement.', { cause: error });
  }
}

export async function duplicateWindowMeasurement(
  actor: EmployeeRecord,
  windowId: number,
  targetRoomCategory?: string
) {
  try {
    const [source] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!source) throw new Error('Source window not found.');

    const roomCategory = targetRoomCategory?.trim() || source.roomCategory;
    const sameOrderWindows = await db
      .select()
      .from(windows)
      .where(eq(windows.orderId, source.orderId));
    const roomCount = sameOrderWindows.filter((w) => w.roomCategory === roomCategory).length;
    const prefix = roomCategory
      .split(/\s+/)
      .map((s) => s[0]?.toUpperCase() || 'W')
      .join('');
    const windowCode = `${prefix}-${roomCount + 1}`;

    const [created] = await db
      .insert(windows)
      .values({
        orderId: source.orderId,
        roomCategory,
        windowCode,
        curtainType: source.curtainType,
        mountType: source.mountType,
        width: source.width,
        height: source.height,
        unit: source.unit,
        pipeExtraInches: source.pipeExtraInches,
        bracketType: source.bracketType,
        bracketQty: source.bracketQty,
        beltRequired: source.beltRequired,
        sideHookQty: source.sideHookQty,
        endCapType: source.endCapType,
        endCapQty: source.endCapQty,
        frontCloth: source.frontCloth,
        frontClothImageUrl: source.frontClothImageUrl,
        backCloth: source.backCloth,
        backClothImageUrl: source.backClothImageUrl,
        cloth1: source.cloth1,
        cloth1ImageUrl: source.cloth1ImageUrl,
        cloth2: source.cloth2,
        cloth2ImageUrl: source.cloth2ImageUrl,
        cloth3: source.cloth3,
        cloth3ImageUrl: source.cloth3ImageUrl,
        notes: source.notes,
      })
      .returning();

    await syncOrderMaterialsAndSnapshot(source.orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(created.id),
      action: 'duplicate',
      summary: `Duplicated ${source.roomCategory} · ${source.windowCode} as ${created.roomCategory} · ${created.windowCode}`,
    });

    return created;
  } catch (error) {
    if (error instanceof Error && error.message === 'Source window not found.') throw error;
    console.error('Failed duplicating window:', error);
    throw new Error('Unable to duplicate window card.', { cause: error });
  }
}

export async function bulkApplyWindowTemplate(
  actor: EmployeeRecord,
  orderId: number,
  input: {
    sourceWindowId: number;
    targetWindowIds: number[];
    copyDimensions?: boolean;
    copyCloth?: boolean;
    copyTypeAndMount?: boolean;
    copyHardware?: boolean;
  }
) {
  try {
    const [source] = await db
      .select()
      .from(windows)
      .where(and(eq(windows.id, input.sourceWindowId), eq(windows.orderId, orderId)))
      .limit(1);
    if (!source) throw new Error('Source window not found in this order.');

    const cleanTargetIds = input.targetWindowIds.filter(
      (id) => Number.isInteger(id) && id > 0 && id !== source.id
    );
    if (cleanTargetIds.length === 0) {
      throw new Error('Select at least one target window to copy details into.');
    }

    const patch: Partial<typeof windows.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.copyDimensions !== false) {
      patch.width = source.width;
      patch.height = source.height;
      patch.unit = source.unit;
      patch.pipeExtraInches = source.pipeExtraInches;
    }
    if (input.copyTypeAndMount !== false) {
      patch.curtainType = source.curtainType;
      patch.mountType = source.mountType;
    }
    if (input.copyCloth !== false) {
      patch.frontCloth = source.frontCloth;
      patch.frontClothImageUrl = source.frontClothImageUrl;
      patch.backCloth = source.backCloth;
      patch.backClothImageUrl = source.backClothImageUrl;
      patch.cloth1 = source.cloth1;
      patch.cloth1ImageUrl = source.cloth1ImageUrl;
      patch.cloth2 = source.cloth2;
      patch.cloth2ImageUrl = source.cloth2ImageUrl;
      patch.cloth3 = source.cloth3;
      patch.cloth3ImageUrl = source.cloth3ImageUrl;
    }
    if (input.copyHardware !== false) {
      patch.bracketType = source.bracketType;
      patch.bracketQty = source.bracketQty;
      patch.beltRequired = source.beltRequired;
      patch.sideHookQty = source.sideHookQty;
      patch.endCapType = source.endCapType;
      patch.endCapQty = source.endCapQty;
    }

    let updatedCount = 0;
    for (const targetId of cleanTargetIds) {
      const updatedRows = await db
        .update(windows)
        .set(patch)
        .where(and(eq(windows.id, targetId), eq(windows.orderId, orderId)))
        .returning();
      updatedCount += updatedRows.length;
    }

    await syncOrderMaterialsAndSnapshot(orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(orderId),
      action: 'bulk_copy',
      summary: `Copied specifications from ${source.windowCode} to ${updatedCount} window(s) in order #${orderId}`,
    });

    return { updatedCount };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') || error.message.includes('Select at least one'))
    ) {
      throw error;
    }
    console.error('Failed bulk applying window template:', error);
    throw new Error('Unable to copy specifications across windows.', { cause: error });
  }
}

export async function deleteWindowMeasurement(actor: EmployeeRecord, windowId: number) {
  try {
    const [existing] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!existing) throw new Error('Window measurement not found.');

    await db.delete(productionLogs).where(eq(productionLogs.windowId, windowId));
    await db.delete(fittingRecords).where(eq(fittingRecords.windowId, windowId));
    await db.delete(windows).where(eq(windows.id, windowId));

    await syncOrderMaterialsAndSnapshot(existing.orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(windowId),
      action: 'delete',
      summary: `Deleted window ${existing.roomCategory} · ${existing.windowCode}`,
    });
    return { deleted: true };
  } catch (error) {
    if (error instanceof Error && error.message === 'Window measurement not found.') throw error;
    console.error('Failed deleting window:', error);
    throw new Error('Unable to delete window card.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 5. MATERIAL REQUIREMENTS & PROCUREMENT
// ---------------------------------------------------------------------------
export async function listOrderMaterialsAndProcurement(orderId: number) {
  try {
    const rows = await db
      .select({
        reqId: materialRequirements.id,
        orderId: materialRequirements.orderId,
        category: materialRequirements.category,
        itemName: materialRequirements.itemName,
        calculatedQty: materialRequirements.calculatedQty,
        adjustedQty: materialRequirements.adjustedQty,
        unit: materialRequirements.unit,
        overrideReason: materialRequirements.overrideReason,
        procId: procurementItems.id,
        availableStock: procurementItems.availableStock,
        purchasedQty: procurementItems.purchasedQty,
        pendingQty: procurementItems.pendingQty,
        supplier: procurementItems.supplier,
        purchaseDate: procurementItems.purchaseDate,
        unitCostInr: procurementItems.unitCostInr,
        status: procurementItems.status,
        overrideReadyById: procurementItems.overrideReadyById,
      })
      .from(materialRequirements)
      .leftJoin(procurementItems, eq(procurementItems.materialReqId, materialRequirements.id))
      .where(eq(materialRequirements.orderId, orderId))
      .orderBy(materialRequirements.id);

    const allReady =
      rows.length > 0 &&
      rows.every(
        (r) => r.status === 'Received' || r.status === 'Completed' || Boolean(r.overrideReadyById)
      );

    return { items: rows, readyForProduction: allReady };
  } catch (error) {
    console.error('Failed loading procurement items:', error);
    throw new Error('Unable to load material procurement list.', { cause: error });
  }
}

export async function overrideMaterialQuantity(
  actor: EmployeeRecord,
  reqId: number,
  adjustedQty: number,
  reason: string
) {
  try {
    const [existing] = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.id, reqId))
      .limit(1);
    if (!existing) throw new Error('Material requirement not found.');

    const [updated] = await db
      .update(materialRequirements)
      .set({
        adjustedQty,
        overrideReason: reason.trim(),
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(materialRequirements.id, reqId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'material_requirement',
      entityId: String(reqId),
      action: 'override_quantity',
      summary: `Adjusted ${existing.itemName} qty from ${existing.calculatedQty} to ${adjustedQty} (${reason})`,
      beforeJson: { calculatedQty: existing.calculatedQty, adjustedQty: existing.adjustedQty },
      afterJson: { adjustedQty, reason },
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Material requirement not found.') throw error;
    console.error('Failed overriding material qty:', error);
    throw new Error('Unable to adjust material quantity.', { cause: error });
  }
}

export async function updateProcurementItem(
  procId: number,
  input: {
    availableStock?: number;
    purchasedQty?: number;
    supplier?: string | null;
    purchaseDate?: string | null;
    unitCostInr?: number;
    status?: string;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(procurementItems)
      .where(eq(procurementItems.id, procId))
      .limit(1);
    if (!existing) throw new Error('Procurement item not found.');

    const [req] = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.id, existing.materialReqId))
      .limit(1);

    const requiredQty = req?.adjustedQty ?? req?.calculatedQty ?? 0;
    const stock = input.availableStock ?? existing.availableStock;
    const purchased = input.purchasedQty ?? existing.purchasedQty;
    const pendingQty = Math.max(0, Math.round((requiredQty - stock - purchased) * 100) / 100);

    const [updated] = await db
      .update(procurementItems)
      .set({
        availableStock: stock,
        purchasedQty: purchased,
        pendingQty,
        supplier: input.supplier !== undefined ? input.supplier : existing.supplier,
        purchaseDate:
          input.purchaseDate !== undefined ? input.purchaseDate : existing.purchaseDate,
        unitCostInr:
          input.unitCostInr !== undefined ? Math.max(0, Math.round(input.unitCostInr)) : existing.unitCostInr,
        status: input.status ?? existing.status,
        updatedAt: new Date(),
      })
      .where(eq(procurementItems.id, procId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Procurement item not found.') throw error;
    console.error('Failed updating procurement item:', error);
    throw new Error('Unable to update procurement record.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 6. PRODUCTION (CUTTING, STITCHING, PACKING) & FITTING
// ---------------------------------------------------------------------------
export async function listProductionStageQueue(stage: 'cutting' | 'stitching' | 'packing') {
  try {
    const orderRows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        requirementDate: orders.requirementDate,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allWindows = await db.select().from(windows).orderBy(windows.id);
    const logs = await db
      .select({
        id: productionLogs.id,
        orderId: productionLogs.orderId,
        windowId: productionLogs.windowId,
        stage: productionLogs.stage,
        status: productionLogs.status,
        assignedToId: productionLogs.assignedToId,
        checklistJson: productionLogs.checklistJson,
        notes: productionLogs.notes,
        startedAt: productionLogs.startedAt,
        completedAt: productionLogs.completedAt,
        assignedToName: employees.name,
      })
      .from(productionLogs)
      .leftJoin(employees, eq(productionLogs.assignedToId, employees.id))
      .where(eq(productionLogs.stage, stage));

    return orderRows.map((o) => ({
      ...o,
      windows: allWindows.filter((w) => w.orderId === o.orderId),
      logs: logs.filter((l) => l.orderId === o.orderId),
    }));
  } catch (error) {
    console.error('Failed loading production queue:', error);
    throw new Error('Unable to load production workflow.', { cause: error });
  }
}

export async function upsertProductionLog(input: {
  orderId: number;
  windowId?: number | null;
  stage: 'cutting' | 'stitching' | 'packing';
  status: 'Pending' | 'In Progress' | 'Completed';
  assignedToId?: number | null;
  checklistJson?: unknown;
  notes?: string | null;
}) {
  try {
    const condition = input.windowId
      ? and(
          eq(productionLogs.orderId, input.orderId),
          eq(productionLogs.windowId, input.windowId),
          eq(productionLogs.stage, input.stage)
        )
      : and(
          eq(productionLogs.orderId, input.orderId),
          eq(productionLogs.stage, input.stage),
          sql`${productionLogs.windowId} IS NULL`
        );

    const existing = await db.select().from(productionLogs).where(condition).limit(1);

    const now = new Date();
    if (existing.length > 0) {
      const [updated] = await db
        .update(productionLogs)
        .set({
          status: input.status,
          assignedToId:
            input.assignedToId !== undefined ? input.assignedToId : existing[0].assignedToId,
          checklistJson:
            input.checklistJson !== undefined ? input.checklistJson : existing[0].checklistJson,
          notes: input.notes !== undefined ? input.notes : existing[0].notes,
          startedAt:
            input.status === 'In Progress' && !existing[0].startedAt
              ? now
              : existing[0].startedAt,
          completedAt: input.status === 'Completed' ? now : null,
          updatedAt: now,
        })
        .where(eq(productionLogs.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(productionLogs)
      .values({
        orderId: input.orderId,
        windowId: input.windowId ?? null,
        stage: input.stage,
        status: input.status,
        assignedToId: input.assignedToId ?? null,
        checklistJson: input.checklistJson ?? null,
        notes: input.notes ?? null,
        startedAt: input.status !== 'Pending' ? now : null,
        completedAt: input.status === 'Completed' ? now : null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving production log:', error);
    throw new Error('Unable to update production status.', { cause: error });
  }
}

export async function listFittingQueue() {
  try {
    const orderRows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        requirementDate: orders.requirementDate,
        materialCostInr: orders.materialCostInr,
        stitchingChargeInr: orders.stitchingChargeInr,
        fittingChargeInr: orders.fittingChargeInr,
        additionalChargesInr: orders.additionalChargesInr,
        discountInr: orders.discountInr,
        advanceTotalInr: orders.advanceTotalInr,
        totalPaidInr: orders.totalPaidInr,
        totalOrderValueInr: orders.totalOrderValueInr,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
        customerAddress: customers.address,
        customerFlatDetails: customers.flatDetails,
        customerGpsLat: customers.gpsLat,
        customerGpsLng: customers.gpsLng,
        customerMapsUrl: customers.mapsUrl,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allWindows = await db.select().from(windows).orderBy(windows.id);
    const allMaterials = await db.select().from(materialRequirements);
    const allFittings = await db.select().from(fittingRecords);

    return orderRows.map((o) => ({
      ...o,
      windows: allWindows.filter((w) => w.orderId === o.orderId),
      materials: allMaterials.filter((m) => m.orderId === o.orderId),
      fittings: allFittings.filter((f) => f.orderId === o.orderId),
    }));
  } catch (error) {
    console.error('Failed loading fitting queue:', error);
    throw new Error('Unable to load fitting records.', { cause: error });
  }
}

export async function upsertFittingRecord(input: {
  orderId: number;
  windowId?: number | null;
  scheduledDate?: string | null;
  status: 'Pending' | 'Scheduled' | 'In Progress' | 'Completed';
  carriedChecklistJson?: unknown;
  installedById?: number | null;
  notes?: string | null;
}) {
  try {
    const condition = input.windowId
      ? and(eq(fittingRecords.orderId, input.orderId), eq(fittingRecords.windowId, input.windowId))
      : and(eq(fittingRecords.orderId, input.orderId), sql`${fittingRecords.windowId} IS NULL`);

    const existing = await db.select().from(fittingRecords).where(condition).limit(1);
    const now = new Date();

    if (existing.length > 0) {
      const [updated] = await db
        .update(fittingRecords)
        .set({
          scheduledDate:
            input.scheduledDate !== undefined ? input.scheduledDate : existing[0].scheduledDate,
          status: input.status,
          carriedChecklistJson:
            input.carriedChecklistJson !== undefined
              ? input.carriedChecklistJson
              : existing[0].carriedChecklistJson,
          installedById:
            input.installedById !== undefined ? input.installedById : existing[0].installedById,
          notes: input.notes !== undefined ? input.notes : existing[0].notes,
          completedAt: input.status === 'Completed' ? now : null,
          updatedAt: now,
        })
        .where(eq(fittingRecords.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(fittingRecords)
      .values({
        orderId: input.orderId,
        windowId: input.windowId ?? null,
        scheduledDate: input.scheduledDate ?? null,
        status: input.status,
        carriedChecklistJson: input.carriedChecklistJson ?? null,
        installedById: input.installedById ?? null,
        notes: input.notes ?? null,
        completedAt: input.status === 'Completed' ? now : null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving fitting record:', error);
    throw new Error('Unable to update fitting status.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 7. BILLING, PAYMENTS, PRICING SETTINGS, EXPENSES & PROFIT
// ---------------------------------------------------------------------------
export async function listOrderPayments(orderId: number) {
  try {
    const rows = await db
      .select({
        id: payments.id,
        orderId: payments.orderId,
        amountInr: payments.amountInr,
        paymentType: payments.paymentType,
        method: payments.method,
        paymentDate: payments.paymentDate,
        transactionRef: payments.transactionRef,
        notes: payments.notes,
        createdAt: payments.createdAt,
        recordedByName: employees.name,
      })
      .from(payments)
      .leftJoin(employees, eq(payments.recordedById, employees.id))
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt));

    return rows;
  } catch (error) {
    console.error('Failed listing payments:', error);
    throw new Error('Unable to load payment history.', { cause: error });
  }
}

export async function recordOrderPayment(
  actor: EmployeeRecord,
  input: {
    orderId: number;
    amountInr: number;
    paymentType: 'advance' | 'installment' | 'final';
    method: string;
    paymentDate: string;
    transactionRef?: string | null;
    notes?: string | null;
  }
) {
  try {
    const cleanAmount = Math.round(input.amountInr);
    if (cleanAmount <= 0) throw new Error('Payment amount must be greater than zero.');

    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    if (!order) throw new Error('Order not found.');

    // Duplicate transaction ref check if provided
    if (input.transactionRef?.trim()) {
      const dup = await db
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, input.orderId),
            eq(payments.transactionRef, input.transactionRef.trim())
          )
        )
        .limit(1);
      if (dup.length > 0) {
        throw new Error('A payment with this transaction reference is already recorded for this order.');
      }
    }

    const [created] = await db
      .insert(payments)
      .values({
        orderId: input.orderId,
        amountInr: cleanAmount,
        paymentType: input.paymentType,
        method: input.method,
        paymentDate: input.paymentDate,
        transactionRef: input.transactionRef?.trim() || null,
        notes: input.notes?.trim() || null,
        recordedById: actor.id,
      })
      .returning();

    // Recompute totals directly from payments ledger so advances & payments are never double-counted
    const [agg] = await db
      .select({
        totalPaid: sql<number>`coalesce(sum(${payments.amountInr}), 0)`,
        totalAdvance: sql<number>`coalesce(sum(case when ${payments.paymentType} = 'advance' then ${payments.amountInr} else 0 end), 0)`,
      })
      .from(payments)
      .where(eq(payments.orderId, input.orderId));

    const [updatedOrder] = await db
      .update(orders)
      .set({
        advanceTotalInr: Number(agg?.totalAdvance ?? 0),
        totalPaidInr: Number(agg?.totalPaid ?? 0),
        updatedAt: new Date(),
      })
      .where(eq(orders.id, input.orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'payment',
      entityId: String(created.id),
      action: 'record_payment',
      summary: `Recorded ${input.paymentType} payment of INR ${cleanAmount} via ${input.method} for ${order.orderNumber}`,
    });

    return { payment: created, order: updatedOrder };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('greater than zero') ||
        error.message.includes('already recorded') ||
        error.message === 'Order not found.')
    ) {
      throw error;
    }
    console.error('Failed recording payment:', error);
    throw new Error('Unable to record payment.', { cause: error });
  }
}

export async function listPricingSettings() {
  try {
    return await db.select().from(pricingSettings).orderBy(pricingSettings.category, pricingSettings.id);
  } catch (error) {
    console.error('Failed listing pricing settings:', error);
    throw new Error('Unable to load pricing settings.', { cause: error });
  }
}

export async function upsertPricingSetting(
  actor: EmployeeRecord,
  input: {
    category: string;
    itemKey: string;
    displayName: string;
    unit: string;
    purchaseCostInr: number | null;
    sellingRateInr: number | null;
    defaultMarginPct: number | null;
    isConfigured: boolean;
  }
) {
  try {
    const cleanKey = input.itemKey.trim().toLowerCase();
    const [saved] = await db
      .insert(pricingSettings)
      .values({
        category: input.category,
        itemKey: cleanKey,
        displayName: input.displayName.trim(),
        unit: input.unit,
        purchaseCostInr: input.purchaseCostInr,
        sellingRateInr: input.sellingRateInr,
        defaultMarginPct: input.defaultMarginPct,
        isConfigured: input.isConfigured,
        updatedById: actor.id,
      })
      .onConflictDoUpdate({
        target: pricingSettings.itemKey,
        set: {
          category: input.category,
          displayName: input.displayName.trim(),
          unit: input.unit,
          purchaseCostInr: input.purchaseCostInr,
          sellingRateInr: input.sellingRateInr,
          defaultMarginPct: input.defaultMarginPct,
          isConfigured: input.isConfigured,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'pricing_setting',
      entityId: String(saved.id),
      action: 'upsert',
      summary: `Updated pricing rule for ${saved.displayName} (Sell: INR ${saved.sellingRateInr ?? 0})`,
    });

    return saved;
  } catch (error) {
    console.error('Failed saving pricing setting:', error);
    throw new Error('Unable to save pricing rate.', { cause: error });
  }
}

export async function updateOrderPricingBreakdown(
  actor: EmployeeRecord,
  orderId: number,
  input: {
    materialCostInr: number;
    stitchingChargeInr: number;
    fittingChargeInr: number;
    additionalChargesInr: number;
    discountInr: number;
  }
) {
  try {
    const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!existing) throw new Error('Order not found.');

    const totalOrderValueInr = calculateNetOrderTotal(input);
    const [updated] = await db
      .update(orders)
      .set({
        materialCostInr: Math.max(0, Math.round(input.materialCostInr)),
        stitchingChargeInr: Math.max(0, Math.round(input.stitchingChargeInr)),
        fittingChargeInr: Math.max(0, Math.round(input.fittingChargeInr)),
        additionalChargesInr: Math.max(0, Math.round(input.additionalChargesInr)),
        discountInr: Math.max(0, Math.round(input.discountInr)),
        totalOrderValueInr,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order_pricing',
      entityId: String(orderId),
      action: 'update_pricing',
      summary: `Updated pricing for ${existing.orderNumber} (Total: INR ${totalOrderValueInr})`,
      beforeJson: { totalOrderValueInr: existing.totalOrderValueInr },
      afterJson: { ...input, totalOrderValueInr },
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Order not found.') throw error;
    console.error('Failed updating order pricing:', error);
    throw new Error('Unable to save order pricing.', { cause: error });
  }
}

export async function estimateOrderPrice(orderId: number) {
  try {
    const reqs = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.orderId, orderId));
    const settings = await listPricingSettings();
    const map = new Map<string, PricingSettingInput>();
    for (const s of settings) {
      map.set(s.itemKey.toLowerCase(), s);
    }

    return computeOrderPricingEstimate(
      reqs.map((r) => ({
        category: r.category,
        itemName: r.itemName,
        qty: r.adjustedQty ?? r.calculatedQty,
        unit: r.unit,
      })),
      map
    );
  } catch (error) {
    console.error('Failed estimating order price:', error);
    throw new Error('Unable to estimate order pricing.', { cause: error });
  }
}

export async function createExpenseRecord(
  actor: EmployeeRecord,
  input: {
    orderId?: number | null;
    category: string;
    description: string;
    amountInr: number;
    expenseDate: string;
  }
) {
  try {
    const [created] = await db
      .insert(orderExpenses)
      .values({
        orderId: input.orderId ?? null,
        category: input.category,
        description: input.description.trim(),
        amountInr: Math.max(0, Math.round(input.amountInr)),
        expenseDate: input.expenseDate,
        recordedById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'expense',
      entityId: String(created.id),
      action: 'create',
      summary: `Recorded ${created.category} expense of INR ${created.amountInr}: ${created.description}`,
    });

    return created;
  } catch (error) {
    console.error('Failed recording expense:', error);
    throw new Error('Unable to record expense.', { cause: error });
  }
}

export async function getSalaryAllocationMethod(): Promise<SalaryAllocationMethod> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, 'salary_allocation_method'))
    .limit(1);
  const val = (rows[0]?.valueJson as { method?: SalaryAllocationMethod } | undefined)?.method;
  return val || 'equal_per_order';
}

export async function setSalaryAllocationMethod(
  actor: EmployeeRecord,
  method: SalaryAllocationMethod
) {
  await db
    .insert(appSettings)
    .values({
      settingKey: 'salary_allocation_method',
      valueJson: { method },
      updatedById: actor.id,
    })
    .onConflictDoUpdate({
      target: appSettings.settingKey,
      set: {
        valueJson: { method },
        updatedById: actor.id,
        updatedAt: new Date(),
      },
    });

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'app_settings',
    entityId: 'salary_allocation_method',
    action: 'update',
    summary: `Changed salary allocation method to ${method}`,
  });

  return method;
}

export async function getProfitAndFinancialReport() {
  try {
    const allOrders = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        enquiryDate: orders.enquiryDate,
        status: orders.status,
        totalOrderValueInr: orders.totalOrderValueInr,
        totalPaidInr: orders.totalPaidInr,
        customerName: customers.name,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allProc = await db.select().from(procurementItems);
    const allReqs = await db.select().from(materialRequirements);
    const allExpenses = await db.select().from(orderExpenses).orderBy(desc(orderExpenses.createdAt));
    const activeEmps = await db
      .select({ salaryMonthly: employees.salaryMonthly })
      .from(employees)
      .where(eq(employees.isActive, true));

    const totalMonthlyPayrollInr = activeEmps.reduce((sum, e) => sum + e.salaryMonthly, 0);
    const allocationMethod = await getSalaryAllocationMethod();
    const salaryByOrder = allocateMonthlySalariesToOrders({
      method: allocationMethod,
      totalMonthlyPayrollInr,
      orders: allOrders,
    });

    const reqMap = new Map<number, typeof allReqs[number]>();
    for (const r of allReqs) reqMap.set(r.id, r);

    const orderBreakdown = allOrders.map((o) => {
      const procCost = allProc
        .filter((p) => p.orderId === o.id)
        .reduce((sum, p) => {
          const req = reqMap.get(p.materialReqId);
          const qty = p.purchasedQty > 0 ? p.purchasedQty : (req?.adjustedQty ?? req?.calculatedQty ?? 0);
          return sum + Math.round(qty * p.unitCostInr);
        }, 0);

      const expensesForOrder = allExpenses.filter((e) => e.orderId === o.id);
      const directOtherExpenses = expensesForOrder.reduce((sum, e) => sum + e.amountInr, 0);
      const allocatedSalaryInr = salaryByOrder.get(o.id) ?? 0;

      const grossProfitInr = o.totalOrderValueInr - procCost;
      const netProfitInr = o.totalOrderValueInr - (procCost + directOtherExpenses + allocatedSalaryInr);
      const outstandingInr = Math.max(0, o.totalOrderValueInr - o.totalPaidInr);

      return {
        ...o,
        procurementCostInr: procCost,
        directExpensesInr: directOtherExpenses,
        allocatedSalaryInr,
        grossProfitInr,
        netProfitInr,
        outstandingInr,
      };
    });

    const generalExpenses = allExpenses
      .filter((e) => !e.orderId)
      .reduce((sum, e) => sum + e.amountInr, 0);

    const totalRevenueInr = orderBreakdown.reduce((s, o) => s + o.totalOrderValueInr, 0);
    const totalCollectedInr = orderBreakdown.reduce((s, o) => s + o.totalPaidInr, 0);
    const totalOutstandingInr = orderBreakdown.reduce((s, o) => s + o.outstandingInr, 0);
    const totalProcurementCostInr = orderBreakdown.reduce((s, o) => s + o.procurementCostInr, 0);
    const totalOrderExpensesInr = orderBreakdown.reduce((s, o) => s + o.directExpensesInr, 0);
    const totalExpensesInr =
      totalProcurementCostInr +
      totalOrderExpensesInr +
      generalExpenses +
      (allocationMethod === 'none' ? 0 : totalMonthlyPayrollInr);
    const totalGrossProfitInr = totalRevenueInr - totalProcurementCostInr;
    const totalNetProfitInr = totalRevenueInr - totalExpensesInr;

    return {
      allocationMethod,
      totalMonthlyPayrollInr,
      summary: {
        totalRevenueInr,
        totalCollectedInr,
        totalOutstandingInr,
        totalProcurementCostInr,
        totalOrderExpensesInr,
        generalExpensesInr: generalExpenses,
        totalExpensesInr,
        totalGrossProfitInr,
        totalNetProfitInr,
      },
      orders: orderBreakdown,
      expenses: allExpenses,
    };
  } catch (error) {
    console.error('Failed building profit report:', error);
    throw new Error('Unable to compute profit report.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 8. REPORTS & GLOBAL SEARCH
// ---------------------------------------------------------------------------
export async function generateReportDataset(reportType: string) {
  try {
    if (reportType === 'orders' || reportType === 'outstanding') {
      const { orders: orderRows } = await listCustomersAndOrders();
      if (reportType === 'outstanding') {
        return orderRows.filter((o) => o.totalOrderValueInr - o.totalPaidInr > 0);
      }
      return orderRows;
    }
    if (reportType === 'measurements') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          roomCategory: windows.roomCategory,
          windowCode: windows.windowCode,
          curtainType: windows.curtainType,
          width: windows.width,
          height: windows.height,
          unit: windows.unit,
          cloth1: windows.cloth1,
          cloth2: windows.cloth2,
          cloth3: windows.cloth3,
        })
        .from(windows)
        .innerJoin(orders, eq(windows.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id));
    }
    if (reportType === 'materials' || reportType === 'procurement') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          category: materialRequirements.category,
          itemName: materialRequirements.itemName,
          calculatedQty: materialRequirements.calculatedQty,
          adjustedQty: materialRequirements.adjustedQty,
          unit: materialRequirements.unit,
          availableStock: procurementItems.availableStock,
          purchasedQty: procurementItems.purchasedQty,
          pendingQty: procurementItems.pendingQty,
          supplier: procurementItems.supplier,
          status: procurementItems.status,
        })
        .from(materialRequirements)
        .innerJoin(orders, eq(materialRequirements.orderId, orders.id))
        .leftJoin(procurementItems, eq(procurementItems.materialReqId, materialRequirements.id));
    }
    if (reportType === 'production') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          stage: productionLogs.stage,
          status: productionLogs.status,
          notes: productionLogs.notes,
          startedAt: productionLogs.startedAt,
          completedAt: productionLogs.completedAt,
        })
        .from(productionLogs)
        .innerJoin(orders, eq(productionLogs.orderId, orders.id));
    }
    if (reportType === 'fitting') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          scheduledDate: fittingRecords.scheduledDate,
          status: fittingRecords.status,
          notes: fittingRecords.notes,
          completedAt: fittingRecords.completedAt,
        })
        .from(fittingRecords)
        .innerJoin(orders, eq(fittingRecords.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id));
    }
    if (reportType === 'payments') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          amountInr: payments.amountInr,
          paymentType: payments.paymentType,
          method: payments.method,
          paymentDate: payments.paymentDate,
          transactionRef: payments.transactionRef,
        })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id))
        .orderBy(desc(payments.createdAt));
    }
    if (reportType === 'expenses') {
      return await db.select().from(orderExpenses).orderBy(desc(orderExpenses.createdAt));
    }
    if (reportType === 'profit') {
      const profit = await getProfitAndFinancialReport();
      return profit.orders;
    }

    return [];
  } catch (error) {
    console.error('Failed generating report dataset:', error);
    throw new Error('Unable to generate report.', { cause: error });
  }
}

export async function globalSearchRecords(query: string) {
  try {
    const q = `%${query.trim()}%`;
    const matchedCustomers = await db
      .select()
      .from(customers)
      .where(
        or(
          ilike(customers.name, q),
          ilike(customers.primaryPhone, q),
          ilike(customers.address, q)
        )
      )
      .limit(10);

    const matchedOrders = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(
        or(
          ilike(orders.orderNumber, q),
          ilike(customers.name, q),
          ilike(customers.primaryPhone, q),
          ilike(customers.address, q)
        )
      )
      .limit(10);

    return { customers: matchedCustomers, orders: matchedOrders };
  } catch (error) {
    console.error('Global search failed:', error);
    throw new Error('Search failed.', { cause: error });
  }
}
