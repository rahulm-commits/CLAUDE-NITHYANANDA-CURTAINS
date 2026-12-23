export const DESIGNATIONS = [
  'Super Admin / Owner',
  'Management',
  'Call and Site Collection',
  'Measurement',
  'Material Procurement',
  'Cutting and Processing',
  'Stitching and Packing',
  'Fitting and Installation',
  'Price Calculation',
] as const;

export type Designation = (typeof DESIGNATIONS)[number];

export const MODULE_KEYS = [
  'dashboard',
  'customers',
  'orders',
  'measurements',
  'calculations',
  'materials',
  'procurement',
  'cutting',
  'stitching_packing',
  'fitting',
  'billing',
  'pricing',
  'profit_finance',
  'tasks',
  'reports',
  'employees',
  'settings',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export interface ModulePermission {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canOverride: boolean;
}

export const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Central Dashboard',
  customers: 'Customers & Site Visits',
  orders: 'Order Management',
  measurements: 'Curtain Measurements',
  calculations: 'Material Calculation Engine',
  materials: 'Material Requirements',
  procurement: 'Material Procurement',
  cutting: 'Cutting & Processing',
  stitching_packing: 'Stitching & Packing',
  fitting: 'Fitting & Installation',
  billing: 'Billing & Payments',
  pricing: 'Price Calculation',
  profit_finance: 'Profit & Financials',
  tasks: 'To-Do & Follow-Ups',
  reports: 'Reports & Exports',
  employees: 'Employee & Access Control',
  settings: 'Calculation & Buffer Settings',
};

export const ORDER_STATUSES = [
  'new_enquiry',
  'site_visit_pending',
  'measurement_pending',
  'procurement_pending',
  'cutting_pending',
  'stitching_pending',
  'packing_pending',
  'fitting_pending',
  'completed',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CURTAIN_TYPES = [
  'Double Curtain (Front Ring, Back Pleated Ring)',
  'Double Curtain (Front Ring, Back Pleated Runner)',
  'Double Curtain (Front Ripple, Back Pleated Runner)',
  'Ripple Curtain',
  'Ring Curtain',
  'Pleated Curtain',
  'Ripple Curtain (Inside the Window)',
  'Ring Curtain (Inside the Window)',
  'Pleated Curtain (Inside the Window)',
] as const;

export type CurtainType = (typeof CURTAIN_TYPES)[number];

export const DEFAULT_ROOM_CATEGORIES = [
  'Centre Hall',
  'Hall',
  'Bedroom',
  'Upstairs',
  'Other Rooms',
  'Doors',
] as const;

const FULL_ACCESS: ModulePermission = {
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
  canOverride: true,
};

const VIEW_ONLY: ModulePermission = {
  canView: true,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canOverride: false,
};

const STANDARD_WORKFLOW: ModulePermission = {
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: false,
  canOverride: false,
};

const NO_ACCESS: ModulePermission = {
  canView: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
  canOverride: false,
};

export type PermissionMap = Record<ModuleKey, ModulePermission>;

function buildMap(overrides: Partial<Record<ModuleKey, ModulePermission>>): PermissionMap {
  const map = {} as PermissionMap;
  for (const key of MODULE_KEYS) {
    map[key] = overrides[key] ? { ...overrides[key]! } : { ...NO_ACCESS };
  }
  return map;
}

export const DEFAULT_ROLE_PERMISSIONS: Record<Designation, PermissionMap> = {
  'Super Admin / Owner': buildMap(
    Object.fromEntries(MODULE_KEYS.map((k) => [k, FULL_ACCESS])) as Record<ModuleKey, ModulePermission>
  ),
  Management: buildMap({
    dashboard: FULL_ACCESS,
    customers: FULL_ACCESS,
    orders: FULL_ACCESS,
    measurements: FULL_ACCESS,
    calculations: FULL_ACCESS,
    materials: FULL_ACCESS,
    procurement: FULL_ACCESS,
    cutting: FULL_ACCESS,
    stitching_packing: FULL_ACCESS,
    fitting: FULL_ACCESS,
    billing: FULL_ACCESS,
    pricing: FULL_ACCESS,
    profit_finance: STANDARD_WORKFLOW,
    tasks: FULL_ACCESS,
    reports: FULL_ACCESS,
    employees: STANDARD_WORKFLOW,
    settings: STANDARD_WORKFLOW,
  }),
  'Call and Site Collection': buildMap({
    dashboard: VIEW_ONLY,
    customers: STANDARD_WORKFLOW,
    orders: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
  Measurement: buildMap({
    dashboard: VIEW_ONLY,
    customers: VIEW_ONLY,
    orders: VIEW_ONLY,
    measurements: STANDARD_WORKFLOW,
    calculations: VIEW_ONLY,
    materials: VIEW_ONLY,
    tasks: STANDARD_WORKFLOW,
  }),
  'Material Procurement': buildMap({
    dashboard: VIEW_ONLY,
    orders: VIEW_ONLY,
    materials: STANDARD_WORKFLOW,
    procurement: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
  'Cutting and Processing': buildMap({
    dashboard: VIEW_ONLY,
    orders: VIEW_ONLY,
    measurements: VIEW_ONLY,
    materials: VIEW_ONLY,
    cutting: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
  'Stitching and Packing': buildMap({
    dashboard: VIEW_ONLY,
    orders: VIEW_ONLY,
    measurements: VIEW_ONLY,
    stitching_packing: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
  'Fitting and Installation': buildMap({
    dashboard: VIEW_ONLY,
    customers: VIEW_ONLY,
    orders: VIEW_ONLY,
    measurements: VIEW_ONLY,
    materials: VIEW_ONLY,
    fitting: STANDARD_WORKFLOW,
    billing: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
  'Price Calculation': buildMap({
    dashboard: VIEW_ONLY,
    customers: VIEW_ONLY,
    orders: VIEW_ONLY,
    measurements: VIEW_ONLY,
    calculations: VIEW_ONLY,
    materials: VIEW_ONLY,
    pricing: STANDARD_WORKFLOW,
    billing: STANDARD_WORKFLOW,
    tasks: STANDARD_WORKFLOW,
  }),
};
