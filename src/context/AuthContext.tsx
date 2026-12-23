import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { Designation, ModuleKey, ModulePermission, PermissionMap } from '../shared/rbac';

export interface EmployeeProfile {
  id: number;
  employeeCode: string;
  name: string;
  email: string;
  phone: string | null;
  designation: Designation;
  isActive: boolean;
  avatarUrl: string | null;
  lastLoginAt: string | null;
}

interface AuthContextValue {
  firebaseUser: User | null;
  employee: EmployeeProfile | null;
  permissions: PermissionMap | null;
  isTestSession: boolean;
  loading: boolean;
  authError: { message: string; code?: string; email?: string } | null;
  signInWithGoogle: () => Promise<void>;
  signInAsTestUser: (designation?: Designation) => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  getAuthHeaders: () => Promise<Record<string, string>>;
  canAccess: (moduleKey: ModuleKey, action?: keyof ModulePermission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const testTokenRef = useRef<string | null>(null);
  const [isTestSession, setIsTestSession] = useState(false);
  const [employee, setEmployee] = useState<EmployeeProfile | null>(null);
  const [permissions, setPermissions] = useState<PermissionMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<{ message: string; code?: string; email?: string } | null>(
    null
  );

  const hydrateSessionWithToken = useCallback(async (token: string, fallbackEmail?: string) => {
    try {
      const response = await fetch('/api/auth/me', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await response.json();

      if (!response.ok) {
        setEmployee(null);
        setPermissions(null);
        setIsTestSession(false);
        setAuthError({
          message: data.error || 'Unable to verify employee access.',
          code: data.code,
          email: data.email || fallbackEmail,
        });
      } else {
        setEmployee(data.employee);
        setPermissions(data.permissions);
        setIsTestSession(Boolean(data.isTestSession));
        setAuthError(null);
      }
    } catch {
      setAuthError({
        message: 'Could not reach the Nithyananda Curtains server. Check your connection and retry.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchEmployeeSession = useCallback(
    async (user: User | null) => {
      if (testTokenRef.current) {
        await hydrateSessionWithToken(testTokenRef.current);
        return;
      }

      if (!user) {
        setEmployee(null);
        setPermissions(null);
        setIsTestSession(false);
        setAuthError(null);
        setLoading(false);
        return;
      }

      const idToken = await user.getIdToken();
      await hydrateSessionWithToken(idToken, user.email || undefined);
    },
    [hydrateSessionWithToken]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (!testTokenRef.current) {
        setLoading(true);
        void fetchEmployeeSession(user);
      }
    });
    return () => unsubscribe();
  }, [fetchEmployeeSession]);

  const signInWithGoogle = useCallback(async () => {
    testTokenRef.current = null;
    setEmployee(null);
    setPermissions(null);
    setIsTestSession(false);
    setAuthError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (error: unknown) {
      setLoading(false);
      const message =
        error instanceof Error ? error.message : 'Google Sign-In was cancelled or failed.';
      setAuthError({ message });
    }
  }, []);

  const signInAsTestUser = useCallback(
    async (designation: Designation = 'Super Admin / Owner') => {
      testTokenRef.current = null;
      setEmployee(null);
      setPermissions(null);
      setIsTestSession(false);
      setAuthError(null);
      setLoading(true);
      try {
        const res = await fetch('/api/auth/test-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ designation }),
        });
        const body = await res.json();
        if (!res.ok || !body.token) {
          throw new Error(body.error || 'Test login failed.');
        }
        testTokenRef.current = body.token;
        await hydrateSessionWithToken(body.token);
      } catch (error: unknown) {
        testTokenRef.current = null;
        setEmployee(null);
        setPermissions(null);
        setIsTestSession(false);
        setLoading(false);
        setAuthError({
          message: error instanceof Error ? error.message : 'Unable to start test login.',
        });
      }
    },
    [hydrateSessionWithToken]
  );

  const signOut = useCallback(async () => {
    testTokenRef.current = null;
    setEmployee(null);
    setPermissions(null);
    setIsTestSession(false);
    setAuthError(null);
    if (firebaseUser) {
      await firebaseSignOut(auth);
    }
  }, [firebaseUser]);

  const refreshSession = useCallback(async () => {
    if (testTokenRef.current) {
      await hydrateSessionWithToken(testTokenRef.current);
      return;
    }
    if (firebaseUser) {
      await fetchEmployeeSession(firebaseUser);
    }
  }, [firebaseUser, fetchEmployeeSession, hydrateSessionWithToken]);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (testTokenRef.current) {
      return {
        Authorization: `Bearer ${testTokenRef.current}`,
        'Content-Type': 'application/json',
      };
    }
    if (!firebaseUser) {
      throw new Error('Not authenticated.');
    }
    const token = await firebaseUser.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }, [firebaseUser]);

  const canAccess = useCallback(
    (moduleKey: ModuleKey, action: keyof ModulePermission = 'canView') => {
      if (!employee || !permissions) return false;
      if (employee.designation === 'Super Admin / Owner') return true;
      return Boolean(permissions[moduleKey]?.[action]);
    },
    [employee, permissions]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        employee,
        permissions,
        isTestSession,
        loading,
        authError,
        signInWithGoogle,
        signInAsTestUser,
        signOut,
        refreshSession,
        getAuthHeaders,
        canAccess,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
