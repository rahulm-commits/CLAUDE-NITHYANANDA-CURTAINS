import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  createEmployeeRecord,
  getDashboardSummary,
  getOrCreateTestEmployee,
  listAllRolePermissions,
  listAuditLogs,
  listEmployees,
  recordAuditLog,
  updateDesignationPermissions,
  updateEmployeeRecord,
} from './src/db/repositories.ts';
import { signTestToken } from './src/lib/test-session.ts';
import { requireAuth, requirePermission, type AuthRequest } from './src/middleware/auth.ts';
import { erpRouter } from './src/routes/erp-routes.ts';
import { DESIGNATIONS, type Designation, type ModuleKey, type ModulePermission } from './src/shared/rbac.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '15mb' }));

// Public health endpoint (does not probe DB at startup)
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'nithyananda-curtains-erp' });
});

// Test login endpoint for verifying role-based workflows
app.post('/api/auth/test-login', async (req, res) => {
  if (process.env.DISABLE_TEST_LOGIN === 'true') {
    return res.status(403).json({ error: 'Test login is disabled.' });
  }

  try {
    const requestedRole = req.body?.designation || 'Super Admin / Owner';
    if (!DESIGNATIONS.includes(requestedRole as Designation)) {
      return res.status(400).json({ error: 'Invalid test role designation.' });
    }

    const designation = requestedRole as Designation;
    const employee = await getOrCreateTestEmployee(designation);
    const token = signTestToken({
      uid: employee.uid || `test-uid-${employee.id}`,
      email: employee.email,
      designation,
    });

    await recordAuditLog({
      employeeId: employee.id,
      entityType: 'auth',
      entityId: String(employee.id),
      action: 'test_login',
      summary: `Started test session as ${employee.designation} (${employee.employeeCode})`,
    });

    res.json({ token });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Test login failed.';
    res.status(500).json({ error: message });
  }
});

// Authenticated session profile & permissions
app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  const emp = req.employee!;
  res.json({
    employee: {
      id: emp.id,
      employeeCode: emp.employeeCode,
      name: emp.name,
      email: emp.email,
      phone: emp.phone,
      designation: emp.designation,
      isActive: emp.isActive,
      avatarUrl: emp.avatarUrl,
      lastLoginAt: emp.lastLoginAt,
    },
    permissions: req.permissions,
    isTestSession: Boolean(req.isTestSession),
  });
});

// Role-adaptive dashboard summary
app.get(
  '/api/dashboard/summary',
  requireAuth,
  requirePermission('dashboard', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const summary = await getDashboardSummary(req.employee!, req.permissions!);
      res.json(summary);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load dashboard.';
      res.status(500).json({ error: message });
    }
  }
);

// Employee directory & credential management
app.get(
  '/api/employees',
  requireAuth,
  requirePermission('employees', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const canSeeSalary =
        req.employee!.designation === 'Super Admin / Owner' ||
        (req.employee!.designation === 'Management' && Boolean(req.permissions?.profit_finance.canView));
      const rows = await listEmployees(canSeeSalary);
      res.json({ employees: rows, canSeeSalary });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to fetch employees.';
      res.status(500).json({ error: message });
    }
  }
);

app.post(
  '/api/employees',
  requireAuth,
  requirePermission('employees', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { name, email, phone, designation, salaryMonthly, isActive } = req.body || {};

      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Employee name is required.' });
      }
      if (!email || typeof email !== 'string' || !email.includes('@')) {
        return res.status(400).json({ error: 'Valid Google email address is required.' });
      }
      if (!designation || !DESIGNATIONS.includes(designation as Designation)) {
        return res.status(400).json({ error: 'Please select a valid employee designation.' });
      }
      if (
        designation === 'Super Admin / Owner' &&
        req.employee!.designation !== 'Super Admin / Owner'
      ) {
        return res.status(403).json({
          error: 'Only an existing Super Admin / Owner can assign the Super Admin designation.',
        });
      }

      const canSetSalary =
        req.employee!.designation === 'Super Admin / Owner' ||
        req.employee!.designation === 'Management';

      const created = await createEmployeeRecord(req.employee!, {
        name,
        email,
        phone: typeof phone === 'string' ? phone : undefined,
        designation: designation as Designation,
        salaryMonthly: canSetSalary && typeof salaryMonthly === 'number' ? salaryMonthly : 0,
        isActive: typeof isActive === 'boolean' ? isActive : true,
      });

      res.status(201).json({ employee: created });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to create employee.';
      const status = message.includes('already exists') ? 409 : 500;
      res.status(status).json({ error: message });
    }
  }
);

app.patch(
  '/api/employees/:id',
  requireAuth,
  requirePermission('employees', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'Invalid employee ID.' });
      }

      const { name, phone, designation, isActive, salaryMonthly } = req.body || {};
      if (designation !== undefined && !DESIGNATIONS.includes(designation as Designation)) {
        return res.status(400).json({ error: 'Invalid employee designation.' });
      }
      if (
        designation === 'Super Admin / Owner' &&
        req.employee!.designation !== 'Super Admin / Owner'
      ) {
        return res.status(403).json({
          error: 'Only an existing Super Admin / Owner can assign the Super Admin designation.',
        });
      }

      const canEditSalary =
        req.employee!.designation === 'Super Admin / Owner' ||
        (req.employee!.designation === 'Management' && Boolean(req.permissions?.profit_finance.canEdit));

      const updated = await updateEmployeeRecord(
        req.employee!,
        targetId,
        {
          name: typeof name === 'string' ? name : undefined,
          phone: phone === null || typeof phone === 'string' ? phone : undefined,
          designation: designation as Designation | undefined,
          isActive: typeof isActive === 'boolean' ? isActive : undefined,
          salaryMonthly: typeof salaryMonthly === 'number' ? salaryMonthly : undefined,
        },
        canEditSalary
      );

      res.json({ employee: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update employee.';
      const status = message === 'Employee not found.' ? 404 : 400;
      res.status(status).json({ error: message });
    }
  }
);

// Permission matrix management
app.get(
  '/api/permissions',
  requireAuth,
  requirePermission('employees', 'canView'),
  async (_req: AuthRequest, res) => {
    try {
      const matrix = await listAllRolePermissions();
      res.json({ matrix });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load permissions.';
      res.status(500).json({ error: message });
    }
  }
);

app.put(
  '/api/permissions/:designation',
  requireAuth,
  requirePermission('employees', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const designation = decodeURIComponent(req.params.designation);
      if (!DESIGNATIONS.includes(designation as Designation)) {
        return res.status(400).json({ error: 'Invalid designation.' });
      }

      const permissions = req.body?.permissions as
        | Partial<Record<ModuleKey, ModulePermission>>
        | undefined;
      if (!permissions || typeof permissions !== 'object') {
        return res.status(400).json({ error: 'Permissions payload is required.' });
      }

      const updated = await updateDesignationPermissions(
        req.employee!,
        designation as Designation,
        permissions
      );
      res.json({ designation, permissions: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to save permissions.';
      res.status(500).json({ error: message });
    }
  }
);

// Audit log viewer for Owner & Management
app.get(
  '/api/audit-logs',
  requireAuth,
  requirePermission('employees', 'canView'),
  async (_req: AuthRequest, res) => {
    try {
      const logs = await listAuditLogs(50);
      res.json({ logs });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to fetch audit logs.';
      res.status(500).json({ error: message });
    }
  }
);

app.use('/api', erpRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Nithyananda Curtains ERP running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
