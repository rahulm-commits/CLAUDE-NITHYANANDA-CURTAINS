import React, { useCallback, useEffect, useState } from 'react';
import { CheckSquare, Scissors } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface ProductionOrder {
  orderId: number;
  orderNumber: string;
  status: string;
  requirementDate: string | null;
  customerName: string;
  customerPhone: string;
  windows: Array<{
    id: number;
    roomCategory: string;
    windowCode: string;
    curtainType: string;
    width: number;
    height: number;
    unit: string;
    mountType?: string;
    pipeExtraInches?: number;
    cloth1: string | null;
    cloth1ImageUrl?: string | null;
    cloth2: string | null;
    cloth2ImageUrl?: string | null;
    cloth3: string | null;
    cloth3ImageUrl?: string | null;
    frontCloth: string | null;
    frontClothImageUrl?: string | null;
    backCloth: string | null;
    backClothImageUrl?: string | null;
    notes: string | null;
  }>;
  logs: Array<{
    id: number;
    windowId: number | null;
    stage: string;
    status: string;
    assignedToId: number | null;
    assignedToName: string | null;
    checklistJson: Record<string, boolean> | null;
    notes: string | null;
    startedAt: string | null;
    completedAt: string | null;
  }>;
}

const PACKING_ITEMS = [
  'Curtains Pressed & Folded',
  'Pipes & Rods Bundled',
  'Brackets & End Caps Packed',
  'Rings / Runners / Hooks Counted',
  'Order Label Attached',
];

export const ProductionView: React.FC<{ mode: 'cutting' | 'stitching_packing' }> = ({
  mode,
}) => {
  const { getAuthHeaders } = useAuth();
  const [subStage, setSubStage] = useState<'stitching' | 'packing'>('stitching');
  const activeStage = mode === 'cutting' ? 'cutting' : subStage;

  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [employees, setEmployees] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [qRes, eRes] = await Promise.all([
        fetch(`/api/production/${activeStage}`, { headers }),
        fetch('/api/employees', { headers }).catch(() => null),
      ]);
      const qBody = await qRes.json();
      if (qRes.ok) setOrders(qBody.orders || []);
      if (eRes && eRes.ok) {
        const eBody = await eRes.json();
        setEmployees(eBody.employees || []);
      }
    } finally {
      setLoading(false);
    }
  }, [activeStage, getAuthHeaders]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const updateLog = async (payload: {
    orderId: number;
    windowId?: number | null;
    status: string;
    assignedToId?: number | null;
    checklistJson?: Record<string, boolean>;
    notes?: string;
  }) => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/production', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        ...payload,
        stage: activeStage,
      }),
    });
    if (res.ok) {
      setFeedback(`Updated ${activeStage} status.`);
      await loadQueue();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            {mode === 'cutting' ? 'Cutting & Processing' : 'Stitching & Packing'}
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            {mode === 'cutting'
              ? 'Manage window-wise cloth cutting, pipe preparation, and workshop instructions.'
              : 'Track stitching and packing queues separately with employee assignments and packing checklists.'}
          </p>
        </div>

        {mode === 'stitching_packing' && (
          <div className="flex gap-1 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1">
            <button
              type="button"
              onClick={() => setSubStage('stitching')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium ${
                subStage === 'stitching' ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
              }`}
            >
              Stitching Queue
            </button>
            <button
              type="button"
              onClick={() => setSubStage('packing')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium ${
                subStage === 'packing' ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
              }`}
            >
              Packing Queue
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
          Loading {activeStage} queue...
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
          No active orders in production queue.
        </div>
      ) : (
        <div className="space-y-5">
          {orders.map((order) => {
            const orderLog = order.logs.find((l) => l.windowId === null);
            const checklist = (orderLog?.checklistJson || {}) as Record<string, boolean>;

            return (
              <section
                key={order.orderId}
                className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4DFD5] pb-3.5">
                  <div>
                    <p className="font-mono text-xs font-semibold text-[#065F46]">
                      {order.orderNumber}
                    </p>
                    <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                      {order.customerName}
                    </h3>
                    <p className="text-xs text-[#57534E]">
                      {order.windows.length} windows ·{' '}
                      {order.requirementDate ? `Req: ${order.requirementDate}` : 'No req date'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {employees.length > 0 && (
                      <select
                        value={orderLog?.assignedToId ?? ''}
                        onChange={(e) =>
                          void updateLog({
                            orderId: order.orderId,
                            status: orderLog?.status || 'Pending',
                            assignedToId: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                      >
                        <option value="">Assign Employee...</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <select
                      value={orderLog?.status || 'Pending'}
                      onChange={(e) =>
                        void updateLog({
                          orderId: order.orderId,
                          status: e.target.value,
                        })
                      }
                      className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 font-medium"
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </div>
                </div>

                {/* Window-Wise Cutting / Production Table */}
                {order.windows.length > 0 && (
                  <div className="divide-y divide-[#E4DFD5] rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]">
                    {order.windows.map((w) => {
                      const winLog = order.logs.find((l) => l.windowId === w.id);
                      return (
                        <div
                          key={w.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="flex items-start gap-3">
                            <div className="flex gap-1 shrink-0">
                              {[
                                w.frontClothImageUrl,
                                w.backClothImageUrl,
                                w.cloth1ImageUrl,
                                w.cloth2ImageUrl,
                                w.cloth3ImageUrl,
                              ]
                                .filter((src): src is string => Boolean(src))
                                .map((src, idx) => (
                                  <img
                                    key={idx}
                                    src={src}
                                    alt="Cloth"
                                    className="h-9 w-9 rounded border border-[#E4DFD5] bg-white object-cover"
                                  />
                                ))}
                            </div>
                            <div>
                              <p className="font-semibold text-[#1C1917]">
                                <Scissors className="mr-1.5 inline h-3.5 w-3.5 text-[#065F46]" />
                                {w.roomCategory} · {w.windowCode} ({w.width} × {w.height} {w.unit}
                                {typeof w.pipeExtraInches === 'number'
                                  ? ` · Pipe +${w.pipeExtraInches}"`
                                  : ''}
                                )
                              </p>
                              <p className="mt-0.5 text-[#57534E]">
                                {w.curtainType}
                                {w.mountType === 'wall_curtain'
                                  ? ' · Wall Curtain (End-to-End)'
                                  : w.mountType === 'glass_curtain'
                                    ? ' · Glass Curtain / Partition'
                                    : ''}
                                {w.cloth1 ? ` · Cloth: ${w.cloth1}` : ''}
                                {w.frontCloth ? ` · Front: ${w.frontCloth}` : ''}
                                {w.backCloth ? ` · Back: ${w.backCloth}` : ''}
                                {w.notes ? ` · Note: ${w.notes}` : ''}
                              </p>
                            </div>
                          </div>

                          <select
                            value={winLog?.status || 'Pending'}
                            onChange={(e) =>
                              void updateLog({
                                orderId: order.orderId,
                                windowId: w.id,
                                status: e.target.value,
                              })
                            }
                            className="rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1.5 font-medium"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Packing Checklist */}
                {activeStage === 'packing' && (
                  <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                      <CheckSquare className="h-3.5 w-3.5 text-[#065F46]" />
                      <span>Packing Verification Checklist</span>
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                      {PACKING_ITEMS.map((item) => (
                        <label key={item} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(checklist[item])}
                            onChange={() =>
                              void updateLog({
                                orderId: order.orderId,
                                status: orderLog?.status || 'In Progress',
                                checklistJson: { ...checklist, [item]: !checklist[item] },
                              })
                            }
                            className="h-4 w-4 accent-[#065F46]"
                          />
                          <span>{item}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
