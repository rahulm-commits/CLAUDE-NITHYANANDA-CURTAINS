import React, { useState } from 'react';
import { AlertCircle, ArrowRight, FlaskConical, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DESIGNATIONS, type Designation } from '../shared/rbac';
import { PWAInstallButton } from './PWAControls';

export const LoginScreen: React.FC = () => {
  const { signInWithGoogle, signInAsTestUser, signOut, authError, loading, firebaseUser } =
    useAuth();
  const [testRole, setTestRole] = useState<Designation>('Super Admin / Owner');

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1C1917] flex flex-col justify-between px-4 py-8 sm:px-8">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <div className="flex items-center gap-3">
          <img
            src="/icon.svg"
            alt="Nithyananda Curtains emblem"
            className="h-9 w-9 rounded-lg border border-[#E4DFD5]"
          />
          <span className="font-display text-lg font-bold tracking-tight text-[#1C1917]">
            Nithyananda Curtains
          </span>
        </div>
        <PWAInstallButton variant="header" />
      </div>

      <main className="mx-auto my-10 grid w-full max-w-5xl grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7 space-y-5">
          <p className="text-xs font-medium tracking-wide text-[#065F46]">
            Enterprise Curtain Manufacturing &amp; Workflow System
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#1C1917] sm:text-4xl [text-wrap:balance]">
            One connected workspace from site measurement to final installation.
          </h1>
          <p className="max-w-xl text-base leading-relaxed text-[#57534E]">
            Sign in with your authorized employee Google account to access your department
            workspace, customer orders, measurement sheets, and workshop schedules.
          </p>

          <div className="grid grid-cols-1 gap-4 pt-3 sm:grid-cols-3 border-t border-[#E4DFD5]">
            <div>
              <p className="text-sm font-semibold text-[#1C1917]">9 Department Roles</p>
              <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                Backend-enforced access for site collection, measurement, procurement, stitching,
                fitting, pricing, and management.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#1C1917]">Central PostgreSQL</p>
              <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                Single source of truth linking customers, orders, window measurements, billing, and
                audit trails.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#1C1917]">Cross-Device PWA</p>
              <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                Installable across Windows, Android, iOS, and desktop browsers for workshop and
                field operations.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-[#E4DFD5] bg-white p-7 sm:p-8">
            <div className="flex items-center gap-2.5 text-[#065F46]">
              <ShieldCheck className="h-5 w-5" />
              <h2 className="font-display text-lg font-semibold text-[#1C1917]">
                Employee Sign-In
              </h2>
            </div>
            <p className="mt-2 text-sm text-[#57534E]">
              Access is restricted to registered Nithyananda Curtains employees.
            </p>

            {authError && (
              <div className="mt-5 rounded-lg border border-red-200 bg-red-50/70 p-4 text-sm text-red-900">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                  <div className="space-y-2">
                    <p className="font-medium">{authError.message}</p>
                    {authError.email && (
                      <p className="font-mono text-xs text-red-800">
                        Signed in as: {authError.email}
                      </p>
                    )}
                    {firebaseUser && (
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Switch Google Account</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void signInWithGoogle()}
              className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg bg-[#065F46] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#047857] disabled:opacity-60 min-h-[48px]"
            >
              <span>{loading ? 'Verifying account...' : 'Continue with Google'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>

            <div className="mt-6 border-t border-[#E4DFD5] pt-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E]">
                  <FlaskConical className="h-3.5 w-3.5 text-[#065F46]" />
                  <span>Quick Verification Access</span>
                </span>
                <span className="text-[11px] text-[#57534E]">Role Test Mode</span>
              </div>

              <div>
                <label htmlFor="test-role-select" className="sr-only">
                  Select test designation
                </label>
                <select
                  id="test-role-select"
                  value={testRole}
                  onChange={(e) => setTestRole(e.target.value as Designation)}
                  disabled={loading}
                  className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917] min-h-[44px]"
                >
                  {DESIGNATIONS.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={() => void signInAsTestUser(testRole)}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:border-[#065F46] hover:bg-[#F2EFE9] disabled:opacity-60 min-h-[44px]"
              >
                <span>Test Login</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 border-t border-[#E4DFD5] pt-5 text-xs text-[#57534E]">
        <span>Nithyananda Curtains · Business Management System</span>
        <span>Measurement Unit: Inches · Currency: INR (₹)</span>
      </footer>
    </div>
  );
};
