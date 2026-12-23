export const CATALOGUE_CATEGORIES = [
  'Pipe / Rod',
  'Bracket',
  'End Cap',
  'Ring',
  'Runner',
  'Hook',
  'Belt',
  'Cloth',
  'Other',
] as const;

export type CatalogueCategory = (typeof CATALOGUE_CATEGORIES)[number];

export const CATALOGUE_UNITS = [
  { value: 'per_metre', label: 'Per metre', shortLabel: 'm', calcUnit: 'm' },
  { value: 'per_unit', label: 'Per piece', shortLabel: 'pcs', calcUnit: 'pcs' },
  { value: 'per_panel', label: 'Per panel', shortLabel: 'panel', calcUnit: 'panel' },
] as const;

export type CatalogueUnit = (typeof CATALOGUE_UNITS)[number]['value'];

export interface OtherWindowMaterialItem {
  catalogueItemId: number;
  itemName: string;
  category: string;
  qty: number;
  unit: string;
}

export function normalizeCatalogueName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isValidCatalogueCategory(val: unknown): val is CatalogueCategory {
  return typeof val === 'string' && (CATALOGUE_CATEGORIES as readonly string[]).includes(val);
}

export function isValidCatalogueUnit(val: unknown): val is CatalogueUnit {
  return val === 'per_metre' || val === 'per_unit' || val === 'per_panel';
}

export function getDefaultUnitForCategory(category: string): CatalogueUnit {
  return category === 'Pipe / Rod' || category === 'Cloth' ? 'per_metre' : 'per_unit';
}

export function getCatalogueUnitLabel(unit: string): string {
  return CATALOGUE_UNITS.find((u) => u.value === unit)?.label || 'Per piece';
}

export function pricingUnitToCalcUnit(unit: string): string {
  switch (unit) {
    case 'per_metre':
      return 'm';
    case 'per_panel':
      return 'panel';
    case 'per_unit':
    default:
      return 'pcs';
  }
}

function normalizeUnitFamily(unit: string): 'metre' | 'piece' | 'panel' | 'other' {
  const clean = unit.trim().toLowerCase();
  if (clean === 'm' || clean === 'metre' || clean === 'metres' || clean === 'meter' || clean === 'per_metre') {
    return 'metre';
  }
  if (
    clean === 'pcs' ||
    clean === 'pc' ||
    clean === 'piece' ||
    clean === 'pieces' ||
    clean === 'unit' ||
    clean === 'units' ||
    clean === 'per_unit' ||
    clean === 'per_piece'
  ) {
    return 'piece';
  }
  if (clean === 'panel' || clean === 'panels' || clean === 'per_panel') {
    return 'panel';
  }
  return 'other';
}

export function areUnitsCompatible(calculatedUnit: string, rateUnit: string): boolean {
  const a = normalizeUnitFamily(calculatedUnit);
  const b = normalizeUnitFamily(rateUnit);
  if (a === 'other' || b === 'other') {
    return calculatedUnit.trim().toLowerCase() === rateUnit.trim().toLowerCase();
  }
  return a === b;
}

export function mapCatalogueCategoryToPricingCategory(
  category: string
):
  | 'cloth_1'
  | 'pipe'
  | 'bracket'
  | 'ring'
  | 'runner'
  | 'end_cap'
  | 'side_hook'
  | 'belt'
  | 'other' {
  switch (category) {
    case 'Pipe / Rod':
      return 'pipe';
    case 'Bracket':
      return 'bracket';
    case 'End Cap':
      return 'end_cap';
    case 'Ring':
      return 'ring';
    case 'Runner':
      return 'runner';
    case 'Hook':
      return 'side_hook';
    case 'Belt':
      return 'belt';
    case 'Cloth':
      return 'cloth_1';
    case 'Other':
    default:
      return 'other';
  }
}
