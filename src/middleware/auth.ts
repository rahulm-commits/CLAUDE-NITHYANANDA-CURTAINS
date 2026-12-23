import { type NextFunction, type Request, type Response } from 'express';
import { type DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { isTestToken, verifyTestToken } from '../lib/test-session.ts';
import {
  getOrCreateTestEmployee,
  getPermissionsForDesignation,
  syncAuthenticatedEmployee,
  type EmployeeRecord,
} from '../db/repositories.ts';
import type { ModuleKey, ModulePermission, PermissionMap } from '../shared/rbac.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  employee?: EmployeeRecord;
  permissions?: PermissionMap;
  isTestSession?: boolean;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing authentication token.' });
  }

  const token = authHeader.split('Bearer ')[1];

  // Support server-signed Test Login tokens when test login is not disabled
  if (isTestToken(token)) {
    if (process.env.DISABLE_TEST_LOGIN === 'true') {
      return res.status(403).json({ error: 'Test login is disabled in this environment.' });
    }
    const payload = verifyTestToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired test session.' });
    }
    try {
      const employee = await getOrCreateTestEmployee(payload.designation);
      if (!employee.isActive) {
        return res.status(403).json({
          error: 'This test employee account is inactive.',
          code: 'INACTIVE_EMPLOYEE',
        });
      }
      req.employee = employee;
      req.permissions = await getPermissionsForDesignation(employee.designation);
      req.isTestSession = true;
      return next();
    } catch (error) {
      console.error('Test session verification failed:', error);
      return res.status(500).json({ error: 'Failed to load test employee session.' });
    }
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;

    if (!decoded.email) {
      return res.status(403).json({
        error: 'Access denied: Google account must provide an email address.',
        code: 'NO_EMAIL',
      });
    }

    const { employee, reason } = await syncAuthenticatedEmployee({
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
      avatarUrl: decoded.picture,
    });

    if (!employee) {
      return res.status(403).json({
        error:
          'Your Google account is not registered as an employee. Ask the Owner or Management to add your email.',
        code: reason === 'unregistered' ? 'UNREGISTERED_EMPLOYEE' : 'ACCESS_DENIED',
        email: decoded.email,
      });
    }

    if (!employee.isActive) {
      return res.status(403).json({
        error: 'Your employee account is currently inactive. Contact Management to restore access.',
        code: 'INACTIVE_EMPLOYEE',
        email: employee.email,
      });
    }

    req.employee = employee;
    req.permissions = await getPermissionsForDesignation(employee.designation);
    req.isTestSession = false;
    next();
  } catch (error) {
    console.error('Authentication verification failed:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

export const requirePermission =
  (moduleKey: ModuleKey, action: keyof ModulePermission) =>
  (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.employee || !req.permissions) {
      return res.status(401).json({ error: 'Unauthorized: Employee session required.' });
    }

    if (req.employee.designation === 'Super Admin / Owner') {
      return next();
    }

    const modPerm = req.permissions[moduleKey];
    if (!modPerm || !modPerm[action]) {
      return res.status(403).json({
        error: `Access restricted: Your designation (${req.employee.designation}) does not have permission for this action.`,
        code: 'FORBIDDEN_ROLE',
      });
    }

    next();
  };
