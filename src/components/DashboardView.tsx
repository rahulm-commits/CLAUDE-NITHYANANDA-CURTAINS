import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ModuleKey } from '../shared/rbac';

interface DashboardSummary {
  metrics: {
    ongoingOrders: number;
    newEnquiries: number;
    pendingSiteVisits: number;
    pendingMeasurements: number;
    pendingProcurement: number;
    pendingCutting: number;
    pendingStitching: number;
    pendingPacking: number;
    pendingFitting: number;
    completedOrders: number;
    totalCustomers: number;
    pendingTasksCount: number;
    followUpCount: number;
    activeProductionCount: number;
    unconfiguredProfilesCount: number;
    totalAdvancesInr: number | null;
    pendingPaymentsInr: number | null;
    recordedPaymentsCount: number | null;
  };
  pipeline: Array<{ key: string; label: string; count: number }>;
  recentTasks: Array<{
    id: number;
    title: string;
    taskType: string;
    priority: string;
    status: string;
    dueDate: string | null;
  }>;
}

interface DashboardViewProps {
  onNavigate: (moduleKey: ModuleKey) => void;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const { employee, getAuthHeaders, canAccess } = useAuth();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/dashboard/summary', { headers });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.error || 'Failed to load dashboard summary.');
      }
      setData(body);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  if (!employee) return null;

  const showFinancials =
    data?.metrics.totalAdvancesInr !== null && data?.metrics.pendingPaymentsInr !== null;

  // Build role-scoped KPI cards
  const kpiCards: Array<{ label: string; value: string | number; module: ModuleKey }> = [];

  kpiCards.push({
    label: 'Ongoing Orders',
    value: data?.metrics.ongoingOrders ?? 0,
    module: 'orders',
  });

  if (canAccess('customers') || canAccess('orders')) {
    kpiCards.push(
      { label: 'New Enquiries', value: data?.metrics.newEnquiries ?? 0, module: 'orders' },
      { label: 'Pending Site Visits', value: data?.metrics.pendingSiteVisits ?? 0, module: 'customers' }
    );
  }
  if (canAccess('measurements')) {
    kpiCards.push({
      label: 'Pending Measurements',
      value: data?.metrics.pendingMeasurements ?? 0,
      module: 'measurements',
    });
  }
  if (canAccess('procurement') || canAccess('materials')) {
    kpiCards.push({
      label: 'Pending Procurement',
      value: data?.metrics.pendingProcurement ?? 0,
      module: 'procurement',
    });
  }
  if (canAccess('cutting')) {
    kpiCards.push({
      label: 'Pending Cutting',
      value: data?.metrics.pendingCutting ?? 0,
      module: 'cutting',
    });
  }
  if (canAccess('stitching_packing')) {
    kpiCards.push(
      { label: 'Pending Stitching', value: data?.metrics.pendingStitching ?? 0, module: 'stitching_packing' },
      { label: 'Pending Packing', value: data?.metrics.pendingPacking ?? 0, module: 'stitching_packing' }
    );
  }
  if (canAccess('fitting')) {
    kpiCards.push({
      label: 'Pending Fittings',
      value: data?.metrics.pendingFitting ?? 0,
      module: 'fitting',
    });
  }
  kpiCards.push({
    label: 'Completed Orders',
    value: data?.metrics.completedOrders ?? 0,
    module: 'orders',
  });

  if (showFinancials && data) {
    kpiCards.push(
      {
        label: 'Advances Collected',
        value: formatInr(data.metrics.totalAdvancesInr ?? 0),
        module: 'billing',
      },
      {
        label: 'Pending Customer Payments',
        value: formatInr(data.metrics.pendingPaymentsInr ?? 0),
        module: 'billing',
      }
    );
  }

  const quickActions: Array<{ label: string; module: ModuleKey }> = [
    ...(canAccess('customers', 'canCreate')
      ? [{ label: 'Add New Customer', module: 'customers' as ModuleKey }]
      : []),
    ...(canAccess('orders', 'canCreate')
      ? [{ label: 'Create New Order', module: 'orders' as ModuleKey }]
      : []),
    ...(canAccess('measurements')
      ? [{ label: 'View Measurements', module: 'measurements' as ModuleKey }]
      : []),
    ...(canAccess('materials')
      ? [{ label: 'Material Status', module: 'materials' as ModuleKey }]
      : []),
    ...(canAccess('fitting')
      ? [{ label: 'Pending Fittings', module: 'fitting' as ModuleKey }]
      : []),
    ...(canAccess('tasks')
      ? [{ label: 'To-Do & Follow-Ups', module: 'tasks' as ModuleKey }]
      : []),
    ...(canAccess('employees')
      ? [{ label: 'Manage Employees & Roles', module: 'employees' as ModuleKey }]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header + Refresh */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#065F46]">
            {employee.designation} · {employee.employeeCode}
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#1C1917]">
            Welcome back, {employee.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void loadSummary()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[40px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Counts</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-900">
          {error}
        </div>
      )}

      {/* Role-Scoped KPI Metrics Grid */}
      {loading && !data ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl border border-[#E4DFD5] bg-white p-4 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <section aria-label="Department Key Metrics">
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
            {kpiCards.map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={() => onNavigate(card.module)}
                className="flex flex-col justify-between rounded-xl border border-[#E4DFD5] bg-white p-4 text-left transition-colors hover:border-[#065F46]/50 hover:bg-[#FAF8F4] min-h-[96px]"
              >
                <span className="text-xs font-medium text-[#57534E]">{card.label}</span>
                <span className="mt-2 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
                  {card.value}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Middle Row: Pipeline Status + Quick Actions & Reminders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Order Workflow Pipeline */}
        <section className="lg:col-span-7 rounded-xl border border-[#E4DFD5] bg-white p-5">
          <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3.5">
            <h3 className="font-display text-base font-semibold text-[#1C1917]">
              Order Workflow Pipeline
            </h3>
            <span className="text-xs text-[#57534E] tabular-nums">
              {data?.metrics.totalCustomers ?? 0} Registered Customers
            </span>
          </div>

          <div className="mt-4 divide-y divide-[#E4DFD5]">
            {(data?.pipeline ?? []).map((stageItem) => {
              const totalActive = Math.max(
                1,
                (data?.metrics.ongoingOrders ?? 0) + (data?.metrics.completedOrders ?? 0)
              );
              const pct = Math.round((stageItem.count / totalActive) * 100);

              return (
                <div key={stageItem.key} className="py-2.5 flex items-center gap-4">
                  <span className="w-36 shrink-0 text-sm text-[#1C1917]">{stageItem.label}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F2EFE9]">
                    <div
                      className="h-full rounded-full bg-[#065F46] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-10 text-right font-mono text-sm font-medium text-[#1C1917] tabular-nums">
                    {stageItem.count}
                  </span>
                </div>
              );
            })}
          </div>

          {data && data.metrics.unconfiguredProfilesCount > 0 && canAccess('settings') && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  <strong className="font-semibold">
                    {data.metrics.unconfiguredProfilesCount} curtain calculation profiles
                  </strong>{' '}
                  are awaiting management formula settings.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="font-medium text-amber-950 underline hover:no-underline whitespace-nowrap shrink-0"
              >
                Configure Settings
              </button>
            </div>
          )}
        </section>

        {/* Right Column: Quick Actions + Tasks */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-xl border border-[#E4DFD5] bg-white p-5">
            <h3 className="font-display text-base font-semibold text-[#1C1917] border-b border-[#E4DFD5] pb-3.5">
              Quick Actions
            </h3>
            <div className="mt-3.5 grid grid-cols-1 gap-2">
              {quickActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => onNavigate(action.module)}
                  className="flex items-center justify-between rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3.5 py-2.5 text-left text-sm font-medium text-[#1C1917] transition-colors hover:border-[#065F46] hover:bg-white min-h-[44px]"
                >
                  <span>{action.label}</span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#065F46]" />
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-[#E4DFD5] bg-white p-5">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3.5">
              <h3 className="font-display text-base font-semibold text-[#1C1917]">
                Pending Tasks &amp; Follow-Ups
              </h3>
              <span className="font-mono text-xs text-[#57534E] tabular-nums">
                {data?.metrics.pendingTasksCount ?? 0} Open
              </span>
            </div>

            {data && data.recentTasks.length > 0 ? (
              <ul className="mt-3 divide-y divide-[#E4DFD5]">
                {data.recentTasks.map((task) => (
                  <li key={task.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#1C1917]">{task.title}</p>
                      <p className="mt-0.5 text-xs text-[#57534E]">
                        {task.taskType === 'follow_up' ? 'Follow-up' : 'Task'} · {task.priority}
                        {task.dueDate ? ` · Due ${task.dueDate}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-4 py-4 text-center">
                <p className="text-sm text-[#57534E]">
                  No pending tasks or follow-up reminders recorded yet.
                </p>
                {canAccess('tasks') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('tasks')}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3.5 py-2 text-xs font-medium text-[#065F46] hover:bg-white min-h-[40px]"
                  >
                    <span>Open To-Do &amp; Follow-Ups</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
