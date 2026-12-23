import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Edit3, Save, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface MaterialProcRow {
  reqId: number;
  orderId: number;
  category: string;
  itemName: string;
  calculatedQty: number;
  adjustedQty: number | null;
  unit: string;
  overrideReason: string | null;
  procId: number | null;
  availableStock: number | null;
  purchasedQty: number | null;
  pendingQty: number | null;
  supplier: string | null;
  purchaseDate: string | null;
  unitCostInr: number | null;
  status: string | null;
  overrideReadyById: number | null;
}

const PROC_STATUSES = [
  'Not Ordered',
  'Ordered',
  'Partially Received',
  'Received',
  'Completed',
];

export const MaterialsProcurementView: React.FC<{ mode: 'materials' | 'procurement' }> = ({
  mode,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [orders, setOrders] = useState<Array<{ id: number; orderNumber: string; customerName: string; status: string }>>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [items, setItems] = useState<MaterialProcRow[]>([]);
  const [readyForProduction, setReadyForProduction] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [overrideTarget, setOverrideTarget] = useState<MaterialProcRow | null>(null);
  const [overrideQty, setOverrideQty] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  const loadData = useCallback(async () => {
    const headers = await getAuthHeaders();
    const oRes = await fetch('/api/customers-orders', { headers });
    const oBody = await oRes.json();
    const list = oBody.orders || [];
    setOrders(list);

    const targetId = selectedOrderId || (list[0]?.id ?? null);
    if (targetId) {
      setSelectedOrderId(targetId);
      const mRes = await fetch(`/api/orders/${targetId}/materials`, { headers });
      const mBody = await mRes.json();
      if (mRes.ok) {
        setItems(mBody.items || []);
        setReadyForProduction(Boolean(mBody.readyForProduction));
      }
    }
  }, [getAuthHeaders, selectedOrderId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const updateRowLocal = (reqId: number, field: keyof MaterialProcRow, value: unknown) => {
    setItems((prev) => prev.map((r) => (r.reqId === reqId ? { ...r, [field]: value } : r)));
  };

  const handleSaveProcurement = async (row: MaterialProcRow) => {
    if (!row.procId) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/procurement/${row.procId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        availableStock: Number(row.availableStock ?? 0),
        purchasedQty: Number(row.purchasedQty ?? 0),
        supplier: row.supplier,
        purchaseDate: row.purchaseDate,
        unitCostInr: Number(row.unitCostInr ?? 0),
        status: row.status || 'Not Ordered',
      }),
    });
    if (res.ok) {
      setFeedback(`Updated procurement for ${row.itemName}.`);
      await loadData();
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/materials/${overrideTarget.reqId}/override`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        adjustedQty: Number(overrideQty),
        reason: overrideReason,
      }),
    });
    if (res.ok) {
      setOverrideTarget(null);
      setOverrideReason('');
      setFeedback('Quantity override saved with audit record.');
      await loadData();
    }
  };

  const handleMoveToCutting = async (overrideGate = false) => {
    if (!selectedOrderId) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        status: 'cutting_pending',
        pendingActivity: 'Ready for cutting and processing',
        overrideProcurementGate: overrideGate,
        overrideReason: overrideGate ? 'Authorized management production override' : undefined,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      setFeedback(body.error || 'Unable to advance order to cutting.');
    } else {
      setFeedback('Order moved to Cutting & Processing.');
      await loadData();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            {mode === 'materials' ? 'Material Requirements' : 'Material Procurement'}
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Consolidated cloth, pipe, and accessory requirements with stock, supplier, and
            production-readiness tracking.
          </p>
        </div>

        <select
          value={selectedOrderId ?? ''}
          onChange={(e) => setSelectedOrderId(Number(e.target.value))}
          className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm font-medium min-h-[42px]"
        >
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {o.orderNumber} — {o.customerName}
            </option>
          ))}
        </select>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      {/* Overall Procurement Readiness Banner */}
      {selectedOrderId && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E4DFD5] bg-white p-4">
          <div className="flex items-center gap-3 text-sm">
            {readyForProduction ? (
              <>
                <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                <span className="font-medium text-[#1C1917]">
                  All materials received or cleared — Ready for Cutting &amp; Production.
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                <span className="font-medium text-[#1C1917]">
                  Pending essential materials — Production gate active until received.
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {readyForProduction ? (
              <button
                type="button"
                onClick={() => void handleMoveToCutting(false)}
                className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white hover:bg-[#047857]"
              >
                Release to Cutting
              </button>
            ) : (
              (canAccess('procurement', 'canOverride') || canAccess('orders', 'canOverride')) && (
                <button
                  type="button"
                  onClick={() => void handleMoveToCutting(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100"
                >
                  <ShieldAlert className="h-4 w-4" />
                  <span>Override &amp; Release to Cutting</span>
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* Consolidated Table */}
      <div className="overflow-hidden rounded-xl border border-[#E4DFD5] bg-white">
        {items.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#57534E]">
            No material requirements generated yet. Save window measurements with configured
            calculation profiles first.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] font-semibold text-[#57534E]">
                  <th className="px-3.5 py-3">Category</th>
                  <th className="px-3.5 py-3">Material Name</th>
                  <th className="px-3.5 py-3 text-right">Required</th>
                  <th className="px-3.5 py-3 text-right">Stock</th>
                  <th className="px-3.5 py-3 text-right">Purchased</th>
                  <th className="px-3.5 py-3 text-right">Pending</th>
                  <th className="px-3.5 py-3">Supplier</th>
                  <th className="px-3.5 py-3">Date</th>
                  <th className="px-3.5 py-3 text-right">Unit Cost (₹)</th>
                  <th className="px-3.5 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DFD5]">
                {items.map((row) => {
                  const effectiveQty = row.adjustedQty ?? row.calculatedQty;
                  return (
                    <tr key={row.reqId} className="hover:bg-[#FAF8F4]">
                      <td className="px-3.5 py-2.5 capitalize text-[#57534E]">
                        {row.category.replace(/_/g, ' ')}
                      </td>
                      <td className="px-3.5 py-2.5 font-medium text-[#1C1917]">
                        {row.itemName}
                        {row.adjustedQty !== null && (
                          <span className="block text-[10px] text-amber-800">
                            Overridden ({row.overrideReason})
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {effectiveQty} {row.unit}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <input
                          type="number"
                          step="0.1"
                          value={row.availableStock ?? 0}
                          onChange={(e) =>
                            updateRowLocal(row.reqId, 'availableStock', e.target.value)
                          }
                          className="w-16 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-1.5 py-1 text-right font-mono"
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <input
                          type="number"
                          step="0.1"
                          value={row.purchasedQty ?? 0}
                          onChange={(e) =>
                            updateRowLocal(row.reqId, 'purchasedQty', e.target.value)
                          }
                          className="w-16 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-1.5 py-1 text-right font-mono"
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-[#57534E]">
                        {row.pendingQty ?? effectiveQty}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <input
                          type="text"
                          value={row.supplier || ''}
                          onChange={(e) => updateRowLocal(row.reqId, 'supplier', e.target.value)}
                          placeholder="Supplier"
                          className="w-28 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-1"
                        />
                      </td>
                      <td className="px-3.5 py-2.5">
                        <input
                          type="date"
                          value={row.purchaseDate || ''}
                          onChange={(e) =>
                            updateRowLocal(row.reqId, 'purchaseDate', e.target.value)
                          }
                          className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-1.5 py-1 font-mono"
                        />
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <input
                          type="number"
                          value={row.unitCostInr ?? 0}
                          onChange={(e) =>
                            updateRowLocal(row.reqId, 'unitCostInr', e.target.value)
                          }
                          className="w-20 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-1.5 py-1 text-right font-mono"
                        />
                      </td>
                      <td className="px-3.5 py-2.5">
                        <select
                          value={row.status || 'Not Ordered'}
                          onChange={(e) => updateRowLocal(row.reqId, 'status', e.target.value)}
                          className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-1"
                        >
                          {PROC_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {canAccess('procurement', 'canEdit') && (
                          <button
                            type="button"
                            onClick={() => void handleSaveProcurement(row)}
                            className="inline-flex items-center gap-1 rounded bg-[#065F46] px-2 py-1 text-white"
                          >
                            <Save className="h-3 w-3" />
                            <span>Save</span>
                          </button>
                        )}
                        {canAccess('materials', 'canEdit') && (
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideTarget(row);
                              setOverrideQty(String(effectiveQty));
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#E4DFD5] px-2 py-1 text-[#1C1917]"
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>Qty</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {overrideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={(e) => void handleSaveOverride(e)}
            className="w-full max-w-md rounded-xl border border-[#E4DFD5] bg-white p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-display text-base font-bold text-[#1C1917]">
              Adjust Material Quantity — {overrideTarget.itemName}
            </h3>
            <div>
              <label className="block text-xs font-medium">
                New Quantity ({overrideTarget.unit})
              </label>
              <input
                type="number"
                step="0.1"
                required
                value={overrideQty}
                onChange={(e) => setOverrideQty(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium">Audit Reason *</label>
              <input
                type="text"
                required
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Reason for manual quantity change"
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="rounded-lg border border-[#E4DFD5] px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white"
              >
                Save Override
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
