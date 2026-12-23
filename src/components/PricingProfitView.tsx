import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Calculator, Edit3, Plus, Save, TrendingUp, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { calculateNetOrderTotal, type OrderPricingEstimate, type SalaryAllocationMethod } from '../shared/pricing-engine';

interface PricingSettingRow {
  id: number;
  catalogueItemId?: number | null;
  category: string;
  itemKey: string;
  displayName: string;
  unit: string;
  purchaseCostInr: number | null;
  sellingRateInr: number | null;
  defaultMarginPct: number | null;
  isConfigured: boolean;
}

interface ProfitReportData {
  allocationMethod: SalaryAllocationMethod;
  totalMonthlyPayrollInr: number;
  summary: {
    totalRevenueInr: number;
    totalCollectedInr: number;
    totalOutstandingInr: number;
    totalProcurementCostInr: number;
    totalOrderExpensesInr: number;
    generalExpensesInr: number;
    totalExpensesInr: number;
    totalGrossProfitInr: number;
    totalNetProfitInr: number;
  };
  orders: Array<{
    id: number;
    orderNumber: string;
    customerName: string;
    status: string;
    totalOrderValueInr: number;
    totalPaidInr: number;
    outstandingInr: number;
    procurementCostInr: number;
    directExpensesInr: number;
    allocatedSalaryInr: number;
    grossProfitInr: number;
    netProfitInr: number;
  }>;
  expenses: Array<{
    id: number;
    orderId: number | null;
    category: string;
    description: string;
    amountInr: number;
    expenseDate: string;
  }>;
}

function formatInr(v: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(v);
}

export const PricingProfitView: React.FC<{ mode: 'pricing' | 'profit_finance' }> = ({ mode }) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [orders, setOrders] = useState<
    Array<{
      id: number;
      orderNumber: string;
      customerName: string;
      materialCostInr: number;
      stitchingChargeInr: number;
      fittingChargeInr: number;
      additionalChargesInr: number;
      discountInr: number;
      totalOrderValueInr: number;
    }>
  >([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<OrderPricingEstimate | null>(null);
  const [estimateDiagnostics, setEstimateDiagnostics] = useState<{
    windowCount: number;
    measuredWindowsCount: number;
    uncalculatedWindowCount?: number;
    unconfiguredCurtainTypes: string[];
    needsRecalculate: boolean;
    isIncomplete?: boolean;
  } | null>(null);
  const [pricingSettings, setPricingSettings] = useState<PricingSettingRow[]>([]);
  const [profitReport, setProfitReport] = useState<ProfitReportData | null>(null);

  // Order breakdown inputs
  const [matCost, setMatCost] = useState(0);
  const [stitchCharge, setStitchCharge] = useState(0);
  const [fitCharge, setFitCharge] = useState(0);
  const [addCharge, setAddCharge] = useState(0);
  const [discount, setDiscount] = useState(0);

  // Pricing rate form (add or edit existing)
  const [editingRate, setEditingRate] = useState<PricingSettingRow | null>(null);
  const [rateCategory, setRateCategory] = useState('cloth_1');
  const [rateName, setRateName] = useState('');
  const [rateUnit, setRateUnit] = useState('per_metre');
  const [ratePurchase, setRatePurchase] = useState('');
  const [rateSell, setRateSell] = useState('');
  const [rateMargin, setRateMargin] = useState('');

  // Expense input
  const [expOrderId, setExpOrderId] = useState('');
  const [expCategory, setExpCategory] = useState('transport');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const headers = await getAuthHeaders();
    if (mode === 'pricing') {
      const [oRes, pRes] = await Promise.all([
        fetch('/api/customers-orders', { headers }),
        fetch('/api/pricing-settings', { headers }),
      ]);
      const oBody = await oRes.json();
      const pBody = await pRes.json();
      const list = oBody.orders || [];
      setOrders(list);
      setPricingSettings(pBody.settings || []);

      const target = selectedOrderId || (list[0]?.id ?? null);
      if (target) {
        setSelectedOrderId(target);
        const ord = list.find((o: { id: number }) => o.id === target);
        if (ord) {
          setMatCost(ord.materialCostInr || 0);
          setStitchCharge(ord.stitchingChargeInr || 0);
          setFitCharge(ord.fittingChargeInr || 0);
          setAddCharge(ord.additionalChargesInr || 0);
          setDiscount(ord.discountInr || 0);
        }
        const estRes = await fetch(`/api/orders/${target}/pricing-estimate`, { headers });
        if (estRes.ok) {
          const estBody = await estRes.json();
          setEstimate(estBody.estimate || null);
          setEstimateDiagnostics(estBody.diagnostics || null);
        } else {
          setEstimate(null);
          setEstimateDiagnostics(null);
        }
      } else {
        setEstimate(null);
        setEstimateDiagnostics(null);
      }
    } else {
      const [rRes, oRes] = await Promise.all([
        fetch('/api/profit-report', { headers }),
        fetch('/api/customers-orders', { headers }).catch(() => null),
      ]);
      const rBody = await rRes.json();
      if (rRes.ok) setProfitReport(rBody);
      if (oRes && oRes.ok) {
        const oBody = await oRes.json();
        setOrders(oBody.orders || []);
      }
    }
  }, [getAuthHeaders, mode, selectedOrderId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveOrderPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}/pricing`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        materialCostInr: matCost,
        stitchingChargeInr: stitchCharge,
        fittingChargeInr: fitCharge,
        additionalChargesInr: addCharge,
        discountInr: discount,
      }),
    });
    if (res.ok) {
      setFeedback('Order price breakdown saved and logged.');
      await loadData();
    }
  };

  const handleEditRateRow = (row: PricingSettingRow) => {
    setEditingRate(row);
    setRateCategory(row.category);
    setRateName(row.displayName);
    setRateUnit(row.unit);
    setRatePurchase(row.purchaseCostInr !== null ? String(row.purchaseCostInr) : '');
    setRateSell(row.sellingRateInr !== null ? String(row.sellingRateInr) : '');
    setRateMargin(row.defaultMarginPct !== null ? String(row.defaultMarginPct) : '');
    setErrorMsg(null);
  };

  const resetRateForm = () => {
    setEditingRate(null);
    setRateName('');
    setRatePurchase('');
    setRateSell('');
    setRateMargin('');
    setErrorMsg(null);
  };

  const handleAddPricingRate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!rateName.trim()) return;
    if (ratePurchase !== '' && Number(ratePurchase) < 0) {
      setErrorMsg('Purchase cost must be 0 or more.');
      return;
    }
    if (rateSell !== '' && Number(rateSell) < 0) {
      setErrorMsg('Selling rate must be 0 or more.');
      return;
    }

    const headers = await getAuthHeaders();
    const res = await fetch('/api/pricing-settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        catalogueItemId: editingRate?.catalogueItemId ?? null,
        category: rateCategory,
        itemKey: editingRate ? editingRate.itemKey : rateName.trim().toLowerCase(),
        displayName: rateName.trim(),
        unit: rateUnit,
        purchaseCostInr: ratePurchase !== '' ? Number(ratePurchase) : null,
        sellingRateInr: rateSell !== '' ? Number(rateSell) : null,
        defaultMarginPct: rateMargin !== '' ? Number(rateMargin) : null,
        isConfigured: rateSell !== '' || ratePurchase !== '',
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorMsg(body?.error || 'Could not save pricing rate.');
      return;
    }
    resetRateForm();
    setFeedback('Pricing rate saved. Saved order totals are not changed automatically.');
    await loadData();
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expDesc.trim() || !expAmount) return;
    const headers = await getAuthHeaders();
    const res = await fetch('/api/expenses', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderId: expOrderId ? Number(expOrderId) : null,
        category: expCategory,
        description: expDesc,
        amountInr: Number(expAmount),
        expenseDate: expDate,
      }),
    });
    if (res.ok) {
      setExpDesc('');
      setExpAmount('');
      setFeedback('Expense recorded.');
      await loadData();
    }
  };

  const handleChangeSalaryAllocation = async (method: SalaryAllocationMethod) => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/settings/salary-allocation', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ method }),
    });
    if (res.ok) {
      setFeedback('Salary allocation method updated.');
      await loadData();
    }
  };

  const previewNetTotal = calculateNetOrderTotal({
    materialCostInr: matCost,
    stitchingChargeInr: stitchCharge,
    fittingChargeInr: fitCharge,
    additionalChargesInr: addCharge,
    discountInr: discount,
  });

  if (mode === 'pricing') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#1C1917]">
              Price Calculation Engine
            </h2>
            <p className="mt-1 text-sm text-[#57534E]">
              Configure material, stitching, fitting, and margin rates and compute order totals.
            </p>
          </div>
          <select
            value={selectedOrderId ?? ''}
            onChange={(e) => {
              setEstimate(null);
              setEstimateDiagnostics(null);
              setSelectedOrderId(Number(e.target.value));
            }}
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

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Order Price Builder */}
          <form
            onSubmit={(e) => void handleSaveOrderPrice(e)}
            className="lg:col-span-6 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
              <div className="flex items-center gap-2">
                <Calculator className="h-4 w-4 text-[#065F46]" />
                <h3 className="font-display text-base font-semibold">Order Quote &amp; Breakdown</h3>
              </div>
              {estimate && estimate.lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMatCost(estimate.materialSellingInr)}
                  className="text-xs font-medium text-[#065F46] hover:underline"
                >
                  Apply Estimated Material (₹{estimate.materialSellingInr})
                </button>
              )}
            </div>

            {estimate &&
              estimateDiagnostics &&
              (estimateDiagnostics.unconfiguredCurtainTypes.length > 0 ||
                estimateDiagnostics.needsRecalculate ||
                (estimateDiagnostics.uncalculatedWindowCount ?? 0) > 0 ||
                estimateDiagnostics.isIncomplete ||
                estimate.lines.length === 0) && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    {(() => {
                      const prefix =
                        estimate.lines.length > 0 ? 'Estimate is incomplete:' : 'No estimate yet:';
                      const uncalcCount = estimateDiagnostics.uncalculatedWindowCount ?? 0;
                      const parts: string[] = [];
                      if (estimateDiagnostics.unconfiguredCurtainTypes.length > 0) {
                        parts.push(
                          `calculation settings are not approved for ${estimateDiagnostics.unconfiguredCurtainTypes.join(', ')}`
                        );
                      }
                      if (estimateDiagnostics.needsRecalculate || uncalcCount > 0) {
                        parts.push(
                          uncalcCount > 0
                            ? `${uncalcCount} measured window(s) are not calculated yet — press Recalculate Snapshot in Measurements`
                            : 'windows were measured before calculation settings were approved — press Recalculate Snapshot in Measurements'
                        );
                      }
                      if (parts.length > 0) {
                        return `${prefix} ${parts.join('; ')}.`;
                      }
                      if (estimateDiagnostics.windowCount === 0) {
                        return 'No windows have been measured for this order yet.';
                      }
                      if (estimateDiagnostics.measuredWindowsCount === 0) {
                        return 'Enter window width and height in Measurements to calculate an estimate.';
                      }
                      return 'No material estimate is available for this order yet. Press Recalculate Snapshot in Measurements.';
                    })()}
                  </span>
                </p>
              )}

            {estimate && estimate.unitMismatchCount > 0 && (
              <p className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                <span>
                  {estimate.unitMismatchCount} item(s) have a unit mismatch between the calculated
                  quantity and the catalogue/rate unit. Those lines are excluded until fixed.
                </span>
              </p>
            )}

            {estimate && estimate.unconfiguredRateCount > 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {estimate.unconfiguredRateCount} material item(s) do not have configured rates yet.
                Set prices in Materials Catalogue or the rate table on the right.
              </p>
            )}

            {estimate && estimate.lines.length > 0 && (
              <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] overflow-hidden">
                <div className="border-b border-[#E4DFD5] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-[#57534E]">
                  Estimated Material Breakdown
                </div>
                <div className="divide-y divide-[#E4DFD5] max-h-56 overflow-y-auto text-xs">
                  {estimate.lines.map((line, idx) => (
                    <div
                      key={`${line.catalogueItemId ?? 'leg'}-${line.category}-${line.itemName}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#1C1917]">{line.itemName}</p>
                        <p className="text-[11px] text-[#57534E]">
                          {line.qty} {line.unit}
                          {line.unitSellingRateInr !== null
                            ? ` × ₹${line.unitSellingRateInr}`
                            : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        {line.status === 'unit_mismatch' ? (
                          <span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                            Check unit
                          </span>
                        ) : line.status === 'unconfigured' ? (
                          <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            Price not set
                          </span>
                        ) : (
                          <span className="font-mono font-semibold text-[#1C1917]">
                            {formatInr(line.lineSellingTotalInr)}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium">Material Total (INR ₹)</label>
                <input
                  type="number"
                  min={0}
                  value={matCost}
                  onChange={(e) => setMatCost(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Stitching Charge (INR ₹)</label>
                <input
                  type="number"
                  min={0}
                  value={stitchCharge}
                  onChange={(e) => setStitchCharge(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Fitting Charge (INR ₹)</label>
                <input
                  type="number"
                  min={0}
                  value={fitCharge}
                  onChange={(e) => setFitCharge(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Additional Labour / Other (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={addCharge}
                  onChange={(e) => setAddCharge(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium">Discount (INR ₹)</label>
                <input
                  type="number"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-2.5">
                <p className="text-[#57534E]">Total Order Value</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#065F46]">
                  {formatInr(previewNetTotal)}
                </p>
              </div>
            </div>

            {canAccess('pricing', 'canEdit') && (
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#065F46] py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
              >
                <Save className="h-4 w-4" />
                <span>Save Order Pricing</span>
              </button>
            )}
          </form>

          {/* Configurable Rate Table */}
          <div className="lg:col-span-6 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
            <h3 className="font-display text-base font-semibold border-b border-[#E4DFD5] pb-3">
              Configured Material &amp; Labour Rates
            </h3>

            {canAccess('pricing', 'canEdit') && (
              <form onSubmit={(e) => void handleAddPricingRate(e)} className="grid grid-cols-2 gap-2.5 text-xs">
                {editingRate && (
                  <div className="col-span-2 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-[11px] text-emerald-950">
                    <span>
                      Editing <strong>{editingRate.displayName}</strong>
                      {editingRate.catalogueItemId ? ' (linked to catalogue)' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={resetRateForm}
                      className="inline-flex items-center gap-1 font-medium text-emerald-900 hover:underline"
                    >
                      <X className="h-3 w-3" />
                      Cancel
                    </button>
                  </div>
                )}
                <input
                  type="text"
                  required
                  value={rateName}
                  onChange={(e) => setRateName(e.target.value)}
                  placeholder="Item key / name (e.g. Curtain Rings)"
                  className="col-span-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2"
                />
                <select
                  value={rateCategory}
                  onChange={(e) => setRateCategory(e.target.value)}
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                >
                  <option value="cloth_1">Cloth</option>
                  <option value="pipe">Pipe / Rod</option>
                  <option value="bracket">Bracket</option>
                  <option value="end_cap">End Cap</option>
                  <option value="ring">Ring</option>
                  <option value="runner">Runner</option>
                  <option value="side_hook">Hook</option>
                  <option value="belt">Belt</option>
                  <option value="stitching">Stitching</option>
                  <option value="fitting">Fitting</option>
                  <option value="other">Other</option>
                </select>
                <select
                  value={rateUnit}
                  onChange={(e) => setRateUnit(e.target.value)}
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                >
                  <option value="per_metre">Per Metre</option>
                  <option value="per_unit">Per Piece / Unit</option>
                  <option value="per_panel">Per Panel</option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={ratePurchase}
                  onChange={(e) => setRatePurchase(e.target.value)}
                  placeholder="Purchase Cost (₹)"
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={rateSell}
                  onChange={(e) => setRateSell(e.target.value)}
                  placeholder="Selling Rate (₹)"
                  className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono"
                />
                <button
                  type="submit"
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#065F46] py-2 font-medium text-white hover:bg-[#047857]"
                >
                  {editingRate ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                  <span>{editingRate ? 'Update Rate Rule' : 'Save Rate Rule'}</span>
                </button>
              </form>
            )}

            <div className="divide-y divide-[#E4DFD5] text-xs max-h-72 overflow-y-auto">
              {pricingSettings.length === 0 ? (
                <p className="py-4 text-center text-[#57534E]">No pricing rules configured yet.</p>
              ) : (
                pricingSettings.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="font-medium text-[#1C1917] truncate">
                        {s.displayName}
                        {s.catalogueItemId ? (
                          <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 border border-emerald-200">
                            Catalogue
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[#57534E]">
                        {s.category} · {s.unit}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right font-mono">
                        <p className="font-semibold text-[#1C1917]">
                          Sell: {s.sellingRateInr !== null ? formatInr(s.sellingRateInr) : 'Not set'}
                        </p>
                        <p className="text-[#57534E]">
                          Cost: {s.purchaseCostInr !== null ? formatInr(s.purchaseCostInr) : 'Not set'}
                        </p>
                      </div>
                      {canAccess('pricing', 'canEdit') && (
                        <button
                          type="button"
                          onClick={() => handleEditRateRow(s)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Management Profit & Financials View
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            Profit &amp; Financial Management
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            True order-wise and monthly profitability incorporating procurement, expenses, and
            employee salary allocation.
          </p>
        </div>

        {profitReport && canAccess('profit_finance', 'canEdit') && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-[#57534E]">Salary Allocation:</span>
            <select
              value={profitReport.allocationMethod}
              onChange={(e) =>
                void handleChangeSalaryAllocation(e.target.value as SalaryAllocationMethod)
              }
              className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-medium"
            >
              <option value="equal_per_order">Equal Split per Active Order</option>
              <option value="revenue_weighted">Revenue-Weighted Allocation</option>
              <option value="none">Exclude Payroll from Order View</option>
            </select>
          </div>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      {profitReport && (
        <>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Total Revenue', profitReport.summary.totalRevenueInr],
              ['Total Expenses', profitReport.summary.totalExpensesInr],
              ['Gross Profit', profitReport.summary.totalGrossProfitInr],
              ['Net Profit', profitReport.summary.totalNetProfitInr],
              ['Outstanding Payments', profitReport.summary.totalOutstandingInr],
              ['Monthly Payroll', profitReport.totalMonthlyPayrollInr],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-[#E4DFD5] bg-white p-4">
                <p className="text-xs text-[#57534E]">{label}</p>
                <p className="mt-1.5 font-mono text-lg font-bold text-[#1C1917] tabular-nums">
                  {formatInr(Number(val))}
                </p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Order-wise Profit Table */}
            <div className="lg:col-span-8 overflow-hidden rounded-xl border border-[#E4DFD5] bg-white">
              <div className="border-b border-[#E4DFD5] px-5 py-3.5 flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#065F46]" />
                <h3 className="font-display text-base font-semibold">
                  Order-Wise Profitability Breakdown
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] font-semibold text-[#57534E]">
                      <th className="px-3.5 py-2.5">Order</th>
                      <th className="px-3.5 py-2.5 text-right">Revenue</th>
                      <th className="px-3.5 py-2.5 text-right">Procurement</th>
                      <th className="px-3.5 py-2.5 text-right">Expenses</th>
                      <th className="px-3.5 py-2.5 text-right">Salary Alloc</th>
                      <th className="px-3.5 py-2.5 text-right">Gross Profit</th>
                      <th className="px-3.5 py-2.5 text-right">Net Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4DFD5]">
                    {profitReport.orders.map((o) => (
                      <tr key={o.id} className="hover:bg-[#FAF8F4]">
                        <td className="px-3.5 py-2.5">
                          <span className="font-mono font-semibold text-[#065F46]">
                            {o.orderNumber}
                          </span>
                          <span className="block text-[#57534E]">{o.customerName}</span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {formatInr(o.totalOrderValueInr)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {formatInr(o.procurementCostInr)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {formatInr(o.directExpensesInr)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                          {formatInr(o.allocatedSalaryInr)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums">
                          {formatInr(o.grossProfitInr)}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono font-bold tabular-nums ${
                            o.netProfitInr >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatInr(o.netProfitInr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Record Business / Order Expense */}
            <form
              onSubmit={(e) => void handleAddExpense(e)}
              className="lg:col-span-4 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-3.5 h-fit"
            >
              <h3 className="font-display text-base font-semibold border-b border-[#E4DFD5] pb-3">
                Record Expense
              </h3>
              <div className="text-xs space-y-3">
                <div>
                  <label className="block font-medium">Order (Optional)</label>
                  <select
                    value={expOrderId}
                    onChange={(e) => setExpOrderId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                  >
                    <option value="">General Workshop Expense</option>
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.orderNumber} — {o.customerName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium">Category</label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2"
                  >
                    <option value="transport">Transportation</option>
                    <option value="stitching">Stitching Expense</option>
                    <option value="fitting">Fitting Expense</option>
                    <option value="labour">Employee Labour</option>
                    <option value="material">Material Expense</option>
                    <option value="other">Other Expense</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium">Description *</label>
                  <input
                    type="text"
                    required
                    value={expDesc}
                    onChange={(e) => setExpDesc(e.target.value)}
                    placeholder="e.g. Site delivery van fare"
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium">Amount (₹) *</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={expAmount}
                      onChange={(e) => setExpAmount(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium">Date</label>
                    <input
                      type="date"
                      value={expDate}
                      onChange={(e) => setExpDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#065F46] py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
};
