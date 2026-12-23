import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Plus,
  Shield,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  DESIGNATIONS,
  MODULE_KEYS,
  MODULE_LABELS,
  type Designation,
  type ModuleKey,
  type ModulePermission,
  type PermissionMap,
} from '../shared/rbac';

interface EmployeeRow {
  id: number;
  employeeCode: string;
  name: string;
  email: string;
  phone: string | null;
  designation: Designation;
  isActive: boolean;
  salaryMonthly: number | null;
  lastLoginAt: string | null;
}

interface AuditLogRow {
  id: number;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  createdAt: string;
  employeeName: string | null;
  employeeDesignation: string | null;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const EmployeesView: React.FC = () => {
  const { employee: currentEmployee, getAuthHeaders, canAccess, refreshSession } = useAuth();
  const [activeTab, setActiveTab] = useState<'directory' | 'permissions' | 'audit'>('directory');

  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [canSeeSalary, setCanSeeSalary] = useState(false);
  const [matrix, setMatrix] = useState<Record<string, PermissionMap>>({});
  const [selectedRole, setSelectedRole] = useState<Designation>('Management');
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Add / Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<EmployeeRow | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formDesignation, setFormDesignation] = useState<Designation>('Call and Site Collection');
  const [formSalary, setFormSalary] = useState('0');
  const [formActive, setFormActive] = useState(true);

  const canCreate = canAccess('employees', 'canCreate');
  const canEdit = canAccess('employees', 'canEdit');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [empRes, permRes, auditRes] = await Promise.all([
        fetch('/api/employees', { headers }),
        fetch('/api/permissions', { headers }),
        fetch('/api/audit-logs', { headers }),
      ]);

      const empData = await empRes.json();
      const permData = await permRes.json();
      const auditData = await auditRes.json();

      if (!empRes.ok) throw new Error(empData.error || 'Failed to load employees.');
      if (!permRes.ok) throw new Error(permData.error || 'Failed to load permissions.');

      setEmployees(empData.employees || []);
      setCanSeeSalary(Boolean(empData.canSeeSalary));
      setMatrix(permData.matrix || {});
      setAuditLogs(auditData.logs || []);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load employee module.',
      });
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreateModal = () => {
    setEditingEmployee(null);
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormDesignation('Call and Site Collection');
    setFormSalary('0');
    setFormActive(true);
    setModalOpen(true);
  };

  const openEditModal = (emp: EmployeeRow) => {
    setEditingEmployee(emp);
    setFormName(emp.name);
    setFormEmail(emp.email);
    setFormPhone(emp.phone || '');
    setFormDesignation(emp.designation);
    setFormSalary(String(emp.salaryMonthly ?? 0));
    setFormActive(emp.isActive);
    setModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const salaryNumber = Number(formSalary) || 0;

      if (editingEmployee) {
        const res = await fetch(`/api/employees/${editingEmployee.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            name: formName,
            phone: formPhone || null,
            designation: formDesignation,
            isActive: formActive,
            ...(canSeeSalary ? { salaryMonthly: salaryNumber } : {}),
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Failed to update employee.');
        setFeedback({ type: 'success', text: `Updated ${formName} successfully.` });
      } else {
        const res = await fetch('/api/employees', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: formName,
            email: formEmail,
            phone: formPhone || undefined,
            designation: formDesignation,
            isActive: formActive,
            ...(canSeeSalary ? { salaryMonthly: salaryNumber } : {}),
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Failed to register employee.');
        setFeedback({
          type: 'success',
          text: `Added ${formName} (${formDesignation}). They can now sign in with Google.`,
        });
      }

      setModalOpen(false);
      await loadData();
      await refreshSession();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save employee.',
      });
    } finally {
      setSaving(false);
    }
  };

  const togglePermissionCell = (
    moduleKey: ModuleKey,
    field: keyof ModulePermission
  ) => {
    if (!canEdit) return;
    if (
      selectedRole === 'Super Admin / Owner' &&
      (moduleKey === 'employees' || moduleKey === 'dashboard')
    ) {
      return;
    }

    setMatrix((prev) => {
      const roleMap = { ...(prev[selectedRole] || {}) } as PermissionMap;
      const current = { ...(roleMap[moduleKey] || {}) } as ModulePermission;
      current[field] = !current[field];
      if (field !== 'canView' && current[field]) {
        current.canView = true;
      }
      if (field === 'canView' && !current.canView) {
        current.canCreate = false;
        current.canEdit = false;
        current.canDelete = false;
        current.canOverride = false;
      }
      roleMap[moduleKey] = current;
      return { ...prev, [selectedRole]: roleMap };
    });
  };

  const handleSavePermissions = async () => {
    if (!canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/permissions/${encodeURIComponent(selectedRole)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ permissions: matrix[selectedRole] }),
        }
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save permissions.');
      setFeedback({
        type: 'success',
        text: `Saved backend access rules for ${selectedRole}.`,
      });
      await loadData();
      await refreshSession();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save permissions.',
      });
    } finally {
      setSaving(false);
    }
  };

  const currentRolePerms = matrix[selectedRole];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#1C1917]">
            Employees &amp; Role Access Control
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Manage employee profiles, designations, active status, salary access, and backend
            permissions.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#047857] whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Plus className="h-4 w-4" />
            <span>Add Employee</span>
          </button>
        )}
      </div>

      {/* Segmented Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'directory'
              ? 'bg-white text-[#1C1917] shadow-xs'
              : 'text-[#57534E] hover:text-[#1C1917]'
          }`}
        >
          Employee Directory ({employees.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('permissions')}
          className={`rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'permissions'
              ? 'bg-white text-[#1C1917] shadow-xs'
              : 'text-[#57534E] hover:text-[#1C1917]'
          }`}
        >
          Role Permission Matrix
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
            activeTab === 'audit'
              ? 'bg-white text-[#1C1917] shadow-xs'
              : 'text-[#57534E] hover:text-[#1C1917]'
          }`}
        >
          Audit Trail
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border p-4 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
              : 'border-red-200 bg-red-50/70 text-red-950'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: Employee Directory */}
      {activeTab === 'directory' && (
        <section className="overflow-hidden rounded-xl border border-[#E4DFD5] bg-white">
          {loading ? (
            <div className="p-8 text-center text-sm text-[#57534E]">
              Loading employee directory...
            </div>
          ) : employees.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#57534E]">
              No employees found. Add your first team member to assign a designation.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] text-xs font-semibold text-[#57534E]">
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Designation</th>
                    <th className="px-4 py-3">Contact</th>
                    <th className="px-4 py-3">Status</th>
                    {canSeeSalary && <th className="px-4 py-3 text-right">Monthly Salary</th>}
                    {canEdit && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4DFD5]">
                  {employees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-[#FAF8F4]/70">
                      <td className="px-4 py-3 font-mono text-xs text-[#57534E] whitespace-nowrap">
                        {emp.employeeCode}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1C1917]">
                          {emp.name}
                          {currentEmployee?.id === emp.id && (
                            <span className="ml-2 text-xs font-normal text-[#065F46]">(You)</span>
                          )}
                        </p>
                        <p className="text-xs text-[#57534E]">{emp.email}</p>
                      </td>
                      <td className="px-4 py-3 text-[#1C1917] whitespace-nowrap">
                        {emp.designation}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#57534E] whitespace-nowrap">
                        {emp.phone || 'Not provided'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {emp.isActive ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>Active</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                            <UserX className="h-3.5 w-3.5" />
                            <span>Inactive</span>
                          </span>
                        )}
                      </td>
                      {canSeeSalary && (
                        <td className="px-4 py-3 text-right font-mono text-sm text-[#1C1917] tabular-nums whitespace-nowrap">
                          {formatInr(emp.salaryMonthly ?? 0)}
                        </td>
                      )}
                      {canEdit && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(emp)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[#57534E]" />
                            <span>Edit</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: Role Permission Matrix */}
      {activeTab === 'permissions' && (
        <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4DFD5] pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="role-select" className="text-sm font-medium text-[#1C1917]">
                Configure Designation:
              </label>
              <select
                id="role-select"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value as Designation)}
                className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917] min-h-[40px]"
              >
                {DESIGNATIONS.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSavePermissions()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-60 min-h-[40px]"
              >
                <Shield className="h-4 w-4" />
                <span>{saving ? 'Saving...' : 'Save Role Rules'}</span>
              </button>
            )}
          </div>

          {currentRolePerms && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] text-xs font-semibold text-[#57534E]">
                    <th className="px-4 py-2.5">Module</th>
                    <th className="px-4 py-2.5 text-center">View</th>
                    <th className="px-4 py-2.5 text-center">Create</th>
                    <th className="px-4 py-2.5 text-center">Edit</th>
                    <th className="px-4 py-2.5 text-center">Delete</th>
                    <th className="px-4 py-2.5 text-center">Override</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4DFD5]">
                  {MODULE_KEYS.map((moduleKey) => {
                    const perm = currentRolePerms[moduleKey];
                    const isLocked =
                      selectedRole === 'Super Admin / Owner' &&
                      (moduleKey === 'employees' || moduleKey === 'dashboard');

                    return (
                      <tr key={moduleKey} className="hover:bg-[#FAF8F4]/70">
                        <td className="px-4 py-2.5 font-medium text-[#1C1917]">
                          {MODULE_LABELS[moduleKey]}
                          {isLocked && (
                            <span className="ml-2 text-xs font-normal text-[#57534E]">
                              (Required)
                            </span>
                          )}
                        </td>
                        {(['canView', 'canCreate', 'canEdit', 'canDelete', 'canOverride'] as const).map(
                          (field) => (
                            <td key={field} className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={Boolean(perm?.[field])}
                                disabled={!canEdit || isLocked}
                                onChange={() => togglePermissionCell(moduleKey, field)}
                                className="h-4 w-4 accent-[#065F46] cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                          )
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Audit Trail */}
      {activeTab === 'audit' && (
        <section className="overflow-hidden rounded-xl border border-[#E4DFD5] bg-white">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#57534E]">
              No audit events recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[#E4DFD5]">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
                >
                  <div>
                    <p className="font-medium text-[#1C1917]">{log.summary}</p>
                    <p className="mt-0.5 text-xs text-[#57534E]">
                      {log.employeeName || 'System'} · {log.employeeDesignation || 'Bootstrap'} ·{' '}
                      <span className="font-mono">{log.action}</span>
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#57534E] tabular-nums">
                    {new Date(log.createdAt).toLocaleString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Add / Edit Employee Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3.5">
              <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                {editingEmployee ? 'Edit Employee Profile' : 'Add New Employee'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9]"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEmployee(e)} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#1C1917]">Full Name</label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Karthik Nair"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1C1917]">
                  Google Sign-In Email
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingEmployee)}
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="employee@gmail.com"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917] disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">Designation</label>
                  <select
                    value={formDesignation}
                    onChange={(e) => setFormDesignation(e.target.value as Designation)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917]"
                  >
                    {DESIGNATIONS.filter(
                      (d) =>
                        d !== 'Super Admin / Owner' ||
                        currentEmployee?.designation === 'Super Admin / Owner'
                    ).map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-center">
                {canSeeSalary && (
                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">
                      Monthly Salary (INR ₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={formSalary}
                      onChange={(e) => setFormSalary(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm text-[#1C1917]"
                    />
                  </div>
                )}

                <label className="flex items-center gap-2.5 pt-4 text-sm text-[#1C1917] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="h-4 w-4 accent-[#065F46]"
                  />
                  <span>Active Employee Account</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-[#E4DFD5] pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-[#E4DFD5] bg-white px-4 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{saving ? 'Saving...' : 'Save Employee'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
