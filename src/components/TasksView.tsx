import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, PhoneCall, Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';

interface TaskRow {
  id: number;
  title: string;
  description: string | null;
  taskType: string;
  priority: string;
  status: string;
  dueDate: string | null;
  assignedToId: number | null;
  assignedToName: string | null;
  customerName: string | null;
  orderNumber: string | null;
}

export const TasksView: React.FC = () => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [employees, setEmployees] = useState<Array<{ id: number; name: string }>>([]);
  const [filter, setFilter] = useState<'pending' | 'follow_up' | 'overdue' | 'completed'>('pending');
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [taskType, setTaskType] = useState<'todo' | 'follow_up'>('todo');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [assignedToId, setAssignedToId] = useState('');
  const [saving, setSaving] = useState(false);

  const today = new Date().toISOString().slice(0, 10);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [tRes, eRes] = await Promise.all([
        fetch('/api/tasks', { headers }),
        fetch('/api/employees', { headers }).catch(() => null),
      ]);
      const tBody = await tRes.json();
      if (tRes.ok) {
        setTasks(tBody.tasks || []);
        await cacheRecords('tasks_list', tBody.tasks || []);
      }
      if (eRes && eRes.ok) {
        const eBody = await eRes.json();
        setEmployees(eBody.employees || []);
      }
    } catch {
      const cached = await getCachedRecords<TaskRow[]>('tasks_list');
      if (cached?.data) setTasks(cached.data);
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title,
          description: description || null,
          taskType,
          priority,
          dueDate: dueDate || null,
          assignedToId: assignedToId ? Number(assignedToId) : null,
        }),
      });
      if (res.ok) {
        setTitle('');
        setDescription('');
        await loadTasks();
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (task: TaskRow) => {
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
    if (!navigator.onLine) {
      await enqueueOfflineMutation({
        type: 'update_task_status',
        label: `Mark task "${task.title}" ${nextStatus}`,
        endpoint: `/api/tasks/${task.id}`,
        method: 'PATCH',
        payload: { status: nextStatus },
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
      return;
    }

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) await loadTasks();
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      const isOverdue = Boolean(t.dueDate && t.dueDate < today && t.status !== 'completed');
      if (filter === 'completed') return t.status === 'completed';
      if (filter === 'follow_up') return t.taskType === 'follow_up' && t.status !== 'completed';
      if (filter === 'overdue') return isOverdue;
      return t.status !== 'completed';
    });
  }, [filter, tasks, today]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            To-Do List &amp; Follow-Up Reminders
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Track departmental tasks, customer call follow-ups, due dates, and overdue items.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1">
          {(
            [
              ['pending', 'Pending'],
              ['follow_up', 'Call Follow-Ups'],
              ['overdue', 'Overdue'],
              ['completed', 'Completed'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                filter === key ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {canAccess('tasks', 'canCreate') && (
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="lg:col-span-4 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-3.5 h-fit"
          >
            <h3 className="font-display text-base font-semibold text-[#1C1917] border-b border-[#E4DFD5] pb-3">
              New Task / Reminder
            </h3>
            <div>
              <label className="block text-xs font-medium text-[#1C1917]">Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Call customer regarding fabric choice"
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1C1917]">Type</label>
                <select
                  value={taskType}
                  onChange={(e) => setTaskType(e.target.value as 'todo' | 'follow_up')}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                >
                  <option value="todo">Department Task</option>
                  <option value="follow_up">Call Follow-Up</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#1C1917]">Priority</label>
                <select
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')
                  }
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#1C1917]">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-xs"
                />
              </div>
              {employees.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">Assign To</label>
                  <select
                    value={assignedToId}
                    onChange={(e) => setAssignedToId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                  >
                    <option value="">Myself</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#1C1917]">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#047857] min-h-[44px]"
            >
              <Plus className="h-4 w-4" />
              <span>{saving ? 'Adding...' : 'Add Task'}</span>
            </button>
          </form>
        )}

        <div className="lg:col-span-8 rounded-xl border border-[#E4DFD5] bg-white">
          {loading ? (
            <div className="p-8 text-center text-sm text-[#57534E]">Loading tasks...</div>
          ) : filteredTasks.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#57534E]">
              No tasks in this view.
            </div>
          ) : (
            <div className="divide-y divide-[#E4DFD5]">
              {filteredTasks.map((t) => {
                const isOverdue = Boolean(t.dueDate && t.dueDate < today && t.status !== 'completed');
                return (
                  <div key={t.id} className="flex items-start gap-3.5 p-4">
                    <button
                      type="button"
                      onClick={() => void toggleStatus(t)}
                      aria-label="Toggle task completion"
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                        t.status === 'completed'
                          ? 'border-[#065F46] bg-[#065F46] text-white'
                          : 'border-[#E4DFD5] bg-white text-transparent hover:border-[#065F46]'
                      }`}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p
                          className={`text-sm font-semibold ${
                            t.status === 'completed'
                              ? 'line-through text-[#57534E]'
                              : 'text-[#1C1917]'
                          }`}
                        >
                          {t.title}
                        </p>
                        <div className="flex items-center gap-2 text-xs">
                          {t.taskType === 'follow_up' && (
                            <span className="inline-flex items-center gap-1 text-[#065F46]">
                              <PhoneCall className="h-3.5 w-3.5" />
                              <span>Follow-Up</span>
                            </span>
                          )}
                          {isOverdue && (
                            <span className="inline-flex items-center gap-1 font-medium text-red-700">
                              <AlertCircle className="h-3.5 w-3.5" />
                              <span>Overdue</span>
                            </span>
                          )}
                        </div>
                      </div>
                      {t.description && (
                        <p className="mt-1 text-xs text-[#57534E]">{t.description}</p>
                      )}
                      <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                        <span className="capitalize">Priority: {t.priority}</span>
                        {t.dueDate && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Clock className="h-3 w-3" />
                              {t.dueDate}
                            </span>
                          </>
                        )}
                        {t.assignedToName && (
                          <>
                            <span>·</span>
                            <span>Assigned: {t.assignedToName}</span>
                          </>
                        )}
                        {t.orderNumber && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[#065F46]">{t.orderNumber}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
