import { areUnitsCompatible } from './catalogue.ts';

export interface PricingSettingInput {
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

export interface MaterialPricingLine {
  catalogueItemId?: number | null;
  itemName: string;
  category: string;
  qty: number;
  unit: string;
  unitPurchaseCostInr: number | null;
  unitSellingRateInr: number | null;
  linePurchaseCostInr: number;
  lineSellingTotalInr: number;
  isConfigured: boolean;
  unitMismatch?: boolean;
  expectedUnit?: string | null;
  status: 'ok' | 'unconfigured' | 'unit_mismatch';
}

export interface OrderPricingEstimate {
  lines: MaterialPricingLine[];
  materialCostInr: number;
  materialSellingInr: number;
  unconfiguredRateCount: number;
  unitMismatchCount: number;
}

export type SalaryAllocationMethod = 'none' | 'equal_per_order' | 'revenue_weighted';

export function computeOrderPricingEstimate(
  materials: Array<{
    catalogueItemId?: number | null;
    category: string;
    itemName: string;
    qty: number;
    unit: string;
  }>,
  pricingMap: Map<string, PricingSettingInput>,
  pricingByCatalogueId?: Map<number, PricingSettingInput>
): OrderPricingEstimate {
  let materialCostInr = 0;
  let materialSellingInr = 0;
  let unconfiguredRateCount = 0;
  let unitMismatchCount = 0;

  const lines: MaterialPricingLine[] = materials.map((mat) => {
    const byId =
      mat.catalogueItemId && pricingByCatalogueId
        ? pricingByCatalogueId.get(mat.catalogueItemId)
        : undefined;
    const setting =
      byId ||
      pricingMap.get(mat.itemName.toLowerCase()) ||
      pricingMap.get(mat.category.toLowerCase());

    if (!setting || !setting.isConfigured || setting.sellingRateInr === null) {
      unconfiguredRateCount += 1;
      return {
        catalogueItemId: mat.catalogueItemId ?? null,
        itemName: mat.itemName,
        category: mat.category,
        qty: mat.qty,
        unit: mat.unit,
        unitPurchaseCostInr: setting?.purchaseCostInr ?? null,
        unitSellingRateInr: setting?.sellingRateInr ?? null,
        linePurchaseCostInr: 0,
        lineSellingTotalInr: 0,
        isConfigured: false,
        unitMismatch: false,
        expectedUnit: setting?.unit ?? null,
        status: 'unconfigured',
      };
    }

    if (!areUnitsCompatible(mat.unit, setting.unit)) {
      unitMismatchCount += 1;
      return {
        catalogueItemId: mat.catalogueItemId ?? null,
        itemName: mat.itemName,
        category: mat.category,
        qty: mat.qty,
        unit: mat.unit,
        unitPurchaseCostInr: setting.purchaseCostInr,
        unitSellingRateInr: setting.sellingRateInr,
        linePurchaseCostInr: 0,
        lineSellingTotalInr: 0,
        isConfigured: false,
        unitMismatch: true,
        expectedUnit: setting.unit,
        status: 'unit_mismatch',
      };
    }

    const lineCost = Math.round((setting.purchaseCostInr ?? 0) * mat.qty);
    const lineSell = Math.round(setting.sellingRateInr * mat.qty);
    materialCostInr += lineCost;
    materialSellingInr += lineSell;

    return {
      catalogueItemId: mat.catalogueItemId ?? null,
      itemName: mat.itemName,
      category: mat.category,
      qty: mat.qty,
      unit: mat.unit,
      unitPurchaseCostInr: setting.purchaseCostInr,
      unitSellingRateInr: setting.sellingRateInr,
      linePurchaseCostInr: lineCost,
      lineSellingTotalInr: lineSell,
      isConfigured: true,
      unitMismatch: false,
      expectedUnit: setting.unit,
      status: 'ok',
    };
  });

  return {
    lines,
    materialCostInr,
    materialSellingInr,
    unconfiguredRateCount,
    unitMismatchCount,
  };
}

export function calculateNetOrderTotal(params: {
  materialCostInr: number;
  stitchingChargeInr: number;
  fittingChargeInr: number;
  additionalChargesInr: number;
  discountInr: number;
}): number {
  const gross =
    params.materialCostInr +
    params.stitchingChargeInr +
    params.fittingChargeInr +
    params.additionalChargesInr;
  return Math.max(0, Math.round(gross - params.discountInr));
}

export function allocateMonthlySalariesToOrders(params: {
  method: SalaryAllocationMethod;
  totalMonthlyPayrollInr: number;
  orders: Array<{ id: number; totalOrderValueInr: number }>;
}): Map<number, number> {
  const result = new Map<number, number>();
  if (params.orders.length === 0 || params.totalMonthlyPayrollInr <= 0 || params.method === 'none') {
    for (const o of params.orders) result.set(o.id, 0);
    return result;
  }

  if (params.method === 'equal_per_order') {
    const perOrder = Math.round(params.totalMonthlyPayrollInr / params.orders.length);
    for (const o of params.orders) result.set(o.id, perOrder);
    return result;
  }

  const totalRevenue = params.orders.reduce((acc, o) => acc + Math.max(0, o.totalOrderValueInr), 0);
  if (totalRevenue <= 0) {
    const perOrder = Math.round(params.totalMonthlyPayrollInr / params.orders.length);
    for (const o of params.orders) result.set(o.id, perOrder);
    return result;
  }

  for (const o of params.orders) {
    const share = Math.max(0, o.totalOrderValueInr) / totalRevenue;
    result.set(o.id, Math.round(params.totalMonthlyPayrollInr * share));
  }
  return result;
}
