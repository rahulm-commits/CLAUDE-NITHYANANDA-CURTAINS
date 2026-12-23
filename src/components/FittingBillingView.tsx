import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  CreditCard,
  ExternalLink,
  MapPin,
  Phone,
  Printer,
  Share2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatPhoneDisplay } from '../shared/phone';

interface FittingOrder {
  orderId: number;
  orderNumber: string;
  status: string;
  requirementDate: string | null;
  materialCostInr: number;
  stitchingChargeInr: number;
  fittingChargeInr: number;
  additionalChargesInr: number;
  discountInr: number;
  advanceTotalInr: number;
  totalPaidInr: number;
  totalOrderValueInr: number;
  customerName: string;
  customerCode?: string;
  homeTag?: string;
  customerPhone: string;
  customerAddress: string;
  customerFlatDetails: string | null;
  customerMapsUrl: string | null;
  windows: Array<{
    id: number;
    roomCategory: string;
    windowCode: string;
    curtainType: string;
    width: number;
    height: number;
    unit: string;
    notes: string | null;
  }>;
  materials: Array<{
    id: number;
    itemName: string;
    calculatedQty: number;
    adjustedQty: number | null;
    unit: string;
  }>;
  fittings: Array<{
    id: number;
    windowId: number | null;
    scheduledDate: string | null;
    status: string;
    carriedChecklistJson: Record<string, boolean> | null;
    notes: string | null;
  }>;
}

interface PaymentRow {
  id: number;
  amountInr: number;
  paymentType: string;
  method: string;
  paymentDate: string;
  transactionRef: string | null;
  recordedByName: string | null;
}

function formatInr(v: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(v);
}

export const FittingBillingView: React.FC<{ mode: 'fitting' | 'billing' }> = ({ mode }) => {
  const { getAuthHeaders } = useAuth();
  const [orders, setOrders] = useState<FittingOrder[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [showBillModal, setShowBillModal] = useState(false);

  const [payAmount, setPayAmount] = useState('');
  const [payType, setPayType] = useState<'installment' | 'final' | 'advance'>('installment');
  const [payMethod, setPayMethod] = useState('UPI');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payRef, setPayRef] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/fittings', { headers });
    const body = await res.json();
    if (res.ok) {
      const list: FittingOrder[] = body.orders || [];
      setOrders(list);
      const target = selectedOrderId || (list[0]?.orderId ?? null);
      if (target) {
        setSelectedOrderId(target);
        const pRes = await fetch(`/api/orders/${target}/payments`, { headers }).catch(() => null);
        if (pRes && pRes.ok) {
          const pBody = await pRes.json();
          setPayments(pBody.payments || []);
        }
      }
    }
  }, [getAuthHeaders, selectedOrderId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'All') return orders;
    return orders.filter((o) => {
      const overall = o.fittings.find((f) => f.windowId === null)?.status || 'Pending';
      return overall === statusFilter;
    });
  }, [orders, statusFilter]);

  const activeOrder = orders.find((o) => o.orderId === selectedOrderId) || filteredOrders[0];

  const updateFitting = async (payload: {
    orderId: number;
    windowId?: number | null;
    scheduledDate?: string | null;
    status: string;
    carriedChecklistJson?: Record<string, boolean>;
  }) => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/fittings', {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setFeedback('Fitting status updated.');
      await loadData();
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder || !payAmount) return;
    setFeedback(null);
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${activeOrder.orderId}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amountInr: Number(payAmount),
        paymentType: payType,
        method: payMethod,
        paymentDate: payDate,
        transactionRef: payRef || null,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      setFeedback(body.error || 'Failed to record payment.');
    } else {
      setPayAmount('');
      setPayRef('');
      setFeedback('Payment recorded and remaining balance updated.');
      await loadData();
    }
  };

  const handleShareBill = async () => {
    if (!activeOrder) return;
    const balance = Math.max(0, activeOrder.totalOrderValueInr - activeOrder.totalPaidInr);
    const text = `Nithyananda Curtains Bill\nOrder: ${activeOrder.orderNumber}\nCustomer: ${activeOrder.customerName}\nTotal Value: ${formatInr(
      activeOrder.totalOrderValueInr
    )}\nPaid: ${formatInr(activeOrder.totalPaidInr)}\nRemaining Balance: ${formatInr(balance)}`;
    if (navigator.share) {
      await navigator.share({ title: `Bill ${activeOrder.orderNumber}`, text });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      setFeedback('Bill summary copied to clipboard.');
    }
  };

  const overallFitting = activeOrder?.fittings.find((f) => f.windowId === null);
  const carriedChecklist = (overallFitting?.carriedChecklistJson || {}) as Record<string, boolean>;
  const remainingBalance = activeOrder
    ? Math.max(0, activeOrder.totalOrderValueInr - activeOrder.totalPaidInr)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            {mode === 'fitting'
              ? 'Fitting & Site Installation'
              : 'Billing & Customer Payment Collection'}
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Manage site installation checklists, window status, payment ledger, and customer bills.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1">
          {['All', 'Pending', 'Scheduled', 'In Progress', 'Completed'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                statusFilter === st ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Order Selector List */}
        <div className="lg:col-span-4 rounded-xl border border-[#E4DFD5] bg-white p-3 space-y-1.5 h-fit">
          {filteredOrders.length === 0 ? (
            <p className="p-4 text-center text-xs text-[#57534E]">No matching orders.</p>
          ) : (
            filteredOrders.map((o) => {
              const st = o.fittings.find((f) => f.windowId === null)?.status || 'Pending';
              return (
                <button
                  key={o.orderId}
                  type="button"
                  onClick={() => setSelectedOrderId(o.orderId)}
                  className={`w-full rounded-lg p-3 text-left transition-colors ${
                    activeOrder?.orderId === o.orderId
                      ? 'bg-[#065F46] text-white'
                      : 'hover:bg-[#FAF8F4]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold">{o.orderNumber}</span>
                    <span>{st}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-semibold">
                    {o.customerName}
                    {o.homeTag ? ` · ${o.homeTag}` : ''}
                  </p>
                  {o.customerCode && (
                    <p
                      className={`font-mono text-[11px] ${
                        activeOrder?.orderId === o.orderId ? 'text-emerald-100' : 'text-[#57534E]'
                      }`}
                    >
                      {o.customerCode}
                    </p>
                  )}
                  <p
                    className={`mt-0.5 text-xs ${
                      activeOrder?.orderId === o.orderId ? 'text-emerald-100' : 'text-[#57534E]'
                    }`}
                  >
                    Balance: {formatInr(Math.max(0, o.totalOrderValueInr - o.totalPaidInr))}
                  </p>
                </button>
              );
            })
          )}
        </div>

        {/* Active Fitting + Billing Details */}
        {activeOrder && (
          <div className="lg:col-span-8 space-y-6">
            {/* Customer Site Info & Fitting Controls */}
            <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E4DFD5] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono text-xs font-semibold text-[#065F46]">
                      {activeOrder.orderNumber}
                    </span>
                    {activeOrder.customerCode && (
                      <span className="font-mono text-[11px] text-[#57534E]">
                        {activeOrder.customerCode}
                      </span>
                    )}
                    {activeOrder.homeTag && (
                      <span className="rounded bg-[#FAF8F4] border border-[#E4DFD5] px-1.5 py-0.5 text-[11px] font-medium text-[#1C1917]">
                        {activeOrder.homeTag}
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#1C1917]">
                    {activeOrder.customerName}
                  </h3>
                  <p className="mt-1 flex items-center gap-2 text-xs text-[#57534E]">
                    <Phone className="h-3.5 w-3.5" />
                    <span className="font-mono">{formatPhoneDisplay(activeOrder.customerPhone)}</span>
                  </p>
                  <p className="mt-1 flex items-start gap-2 text-xs text-[#57534E]">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {activeOrder.customerAddress}
                      {activeOrder.customerFlatDetails
                        ? ` (${activeOrder.customerFlatDetails})`
                        : ''}
                    </span>
                  </p>
                  {activeOrder.customerMapsUrl &&
                    (activeOrder.customerMapsUrl.startsWith('https://') ||
                      activeOrder.customerMapsUrl.startsWith('http://')) && (
                      <a
                        href={activeOrder.customerMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#065F46] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Navigate with Google Maps</span>
                      </a>
                    )}
                </div>

                <div className="space-y-2 text-xs">
                  <label className="block font-medium text-[#57534E]">Overall Fitting Status</label>
                  <select
                    value={overallFitting?.status || 'Pending'}
                    onChange={(e) =>
                      void updateFitting({
                        orderId: activeOrder.orderId,
                        status: e.target.value,
                      })
                    }
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-medium"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Scheduled">Scheduled</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
              </div>

              {/* Materials to Carry Checklist */}
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                  <CheckSquare className="h-4 w-4 text-[#065F46]" />
                  <span>Materials to Carry Checklist</span>
                </p>
                {activeOrder.materials.length === 0 ? (
                  <p className="text-xs text-[#57534E]">No calculated materials attached yet.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                    {activeOrder.materials.map((m) => (
                      <label
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(carriedChecklist[String(m.id)])}
                            onChange={() =>
                              void updateFitting({
                                orderId: activeOrder.orderId,
                                status: overallFitting?.status || 'In Progress',
                                carriedChecklistJson: {
                                  ...carriedChecklist,
                                  [String(m.id)]: !carriedChecklist[String(m.id)],
                                },
                              })
                            }
                            className="h-4 w-4 accent-[#065F46]"
                          />
                          <span>{m.itemName}</span>
                        </span>
                        <span className="font-mono font-semibold">
                          {m.adjustedQty ?? m.calculatedQty} {m.unit}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Window-Wise Fitting Details */}
              {activeOrder.windows.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-semibold text-[#1C1917]">
                    Window-Wise Installation Status
                  </p>
                  <div className="divide-y divide-[#E4DFD5] rounded-lg border border-[#E4DFD5]">
                    {activeOrder.windows.map((w) => {
                      const wf = activeOrder.fittings.find((f) => f.windowId === w.id);
                      return (
                        <div
                          key={w.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-medium text-[#1C1917]">
                              {w.roomCategory} · {w.windowCode} ({w.width} × {w.height} {w.unit})
                            </p>
                            <p className="text-[#57534E]">
                              {w.curtainType}
                              {w.notes ? ` · ${w.notes}` : ''}
                            </p>
                          </div>
                          <select
                            value={wf?.status || 'Pending'}
                            onChange={(e) =>
                              void updateFitting({
                                orderId: activeOrder.orderId,
                                windowId: w.id,
                                status: e.target.value,
                              })
                            }
                            className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Billing & Payment Collection */}
            <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3.5">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-[#065F46]" />
                  <h3 className="font-display text-base font-semibold text-[#1C1917]">
                    Billing &amp; Payment Collection
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBillModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] px-3 py-1.5 text-xs font-medium hover:bg-[#F2EFE9]"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Print / PDF Bill</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareBill()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] px-3 py-1.5 text-xs font-medium hover:bg-[#F2EFE9]"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Share</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                  <p className="text-[#57534E]">Total Order Value</p>
                  <p className="mt-1 font-mono text-base font-bold text-[#1C1917] tabular-nums">
                    {formatInr(activeOrder.totalOrderValueInr)}
                  </p>
                </div>
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                  <p className="text-[#57534E]">Advance Collected</p>
                  <p className="mt-1 font-mono text-base font-bold text-[#1C1917] tabular-nums">
                    {formatInr(activeOrder.advanceTotalInr)}
                  </p>
                </div>
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                  <p className="text-[#57534E]">Total Payments Received</p>
                  <p className="mt-1 font-mono text-base font-bold text-emerald-700 tabular-nums">
                    {formatInr(activeOrder.totalPaidInr)}
                  </p>
                </div>
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                  <p className="text-[#57534E]">Remaining Balance</p>
                  <p className="mt-1 font-mono text-base font-bold text-amber-800 tabular-nums">
                    {formatInr(remainingBalance)}
                  </p>
                </div>
              </div>

              {/* Record Payment Form */}
              <form
                onSubmit={(e) => void handleRecordPayment(e)}
                className="grid grid-cols-1 gap-3 border-t border-[#E4DFD5] pt-4 sm:grid-cols-5 text-xs"
              >
                <input
                  type="number"
                  min={1}
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder="Amount (₹)"
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
                <select
                  value={payType}
                  onChange={(e) =>
                    setPayType(e.target.value as 'advance' | 'installment' | 'final')
                  }
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                >
                  <option value="installment">Installment</option>
                  <option value="final">Final Settlement</option>
                  <option value="advance">Advance</option>
                </select>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                >
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card</option>
                  <option value="Cheque">Cheque</option>
                </select>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Txn Reference"
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#065F46] px-4 py-2 font-medium text-white hover:bg-[#047857]"
                >
                  Record Payment
                </button>
              </form>

              {payments.length > 0 && (
                <div className="divide-y divide-[#E4DFD5] border-t border-[#E4DFD5] pt-2 text-xs">
                  {payments.map((p) => (
                    <div key={p.id} className="flex flex-wrap justify-between py-2">
                      <span>
                        <span className="font-mono">{p.paymentDate}</span> · {p.paymentType} ·{' '}
                        {p.method}
                        {p.transactionRef ? ` (Ref: ${p.transactionRef})` : ''}
                      </span>
                      <span className="font-mono font-semibold text-[#1C1917]">
                        {formatInr(p.amountInr)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Printable Customer Invoice Modal */}
      {showBillModal && activeOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 print:bg-white print:p-0">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E4DFD5] bg-white p-8 shadow-2xl print:border-none print:shadow-none">
            <div className="flex items-start justify-between border-b border-[#E4DFD5] pb-4 print:border-black">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#065F46]">
                  NITHYANANDA CURTAINS
                </h2>
                <p className="text-xs text-[#57534E]">
                  Custom Drapery Manufacturing, Stitching &amp; Installation
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBillModal(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9] print:hidden"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="font-semibold text-[#57534E]">Billed To</p>
                <p className="mt-1 text-sm font-bold text-[#1C1917]">
                  {activeOrder.customerName}
                  {activeOrder.homeTag ? ` · ${activeOrder.homeTag}` : ''}
                </p>
                {activeOrder.customerCode && (
                  <p className="font-mono text-[11px] text-[#57534E]">{activeOrder.customerCode}</p>
                )}
                <p>{formatPhoneDisplay(activeOrder.customerPhone)}</p>
                <p className="text-[#57534E]">{activeOrder.customerAddress}</p>
              </div>
              <div className="text-right">
                <p className="font-semibold text-[#57534E]">Invoice Details</p>
                <p className="mt-1 font-mono text-sm font-bold">{activeOrder.orderNumber}</p>
                <p className="font-mono">Date: {new Date().toISOString().slice(0, 10)}</p>
              </div>
            </div>

            <div className="mt-6 divide-y divide-[#E4DFD5] border-y border-[#E4DFD5] text-sm">
              <div className="flex justify-between py-2.5">
                <span>Material Cost</span>
                <span className="font-mono">{formatInr(activeOrder.materialCostInr)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span>Stitching Charges</span>
                <span className="font-mono">{formatInr(activeOrder.stitchingChargeInr)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span>Fitting &amp; Installation Charges</span>
                <span className="font-mono">{formatInr(activeOrder.fittingChargeInr)}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span>Additional Charges</span>
                <span className="font-mono">{formatInr(activeOrder.additionalChargesInr)}</span>
              </div>
              <div className="flex justify-between py-2.5 text-emerald-700">
                <span>Discount</span>
                <span className="font-mono">- {formatInr(activeOrder.discountInr)}</span>
              </div>
              <div className="flex justify-between py-3 font-bold text-base">
                <span>Total Order Value</span>
                <span className="font-mono">{formatInr(activeOrder.totalOrderValueInr)}</span>
              </div>
              <div className="flex justify-between py-2.5 text-[#57534E]">
                <span>Total Payments Received (incl. Advance)</span>
                <span className="font-mono">- {formatInr(activeOrder.totalPaidInr)}</span>
              </div>
              <div className="flex justify-between py-3 font-bold text-lg text-[#065F46]">
                <span>Remaining Balance</span>
                <span className="font-mono">{formatInr(remainingBalance)}</span>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
              >
                <Printer className="h-4 w-4" />
                <span>Print / Save as PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
