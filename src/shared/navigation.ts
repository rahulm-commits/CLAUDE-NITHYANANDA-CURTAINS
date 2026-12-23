import type { ModuleKey, ModulePermission } from './rbac';

export type AppViewKey = ModuleKey | 'materials_catalogue';

export function canViewAppModule(
  viewKey: AppViewKey,
  canAccess: (moduleKey: ModuleKey, action?: keyof ModulePermission) => boolean
): boolean {
  if (viewKey === 'materials_catalogue') {
    return (
      canAccess('materials', 'canView') ||
      canAccess('measurements', 'canView') ||
      canAccess('pricing', 'canView')
    );
  }
  return canAccess(viewKey, 'canView');
}

export interface NavModuleItem {
  key: ModuleKey;
  label: string;
  shortLabel: string;
  group: 'Core' | 'Sales & Measurement' | 'Production & Fitting' | 'Finance & Reports' | 'Administration';
  stage: number;
  summary: string;
  plannedDeliverables: string[];
}

export const NAV_MODULES: NavModuleItem[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    group: 'Core',
    stage: 1,
    summary: 'Role-adaptive operational overview, order pipeline counts, quick actions, and pending reminders.',
    plannedDeliverables: ['Live PostgreSQL KPI counts', 'Role-scoped financial cards', 'Quick department navigation'],
  },
  {
    key: 'tasks',
    label: 'To-Do & Follow-Ups',
    shortLabel: 'Tasks',
    group: 'Core',
    stage: 2,
    summary: 'Central department task assignments, priority tracking, overdue alerts, and customer call follow-up reminders.',
    plannedDeliverables: ['Task creation & assignment', 'Customer call follow-up reminders', 'Overdue status indicators'],
  },
  {
    key: 'customers',
    label: 'Customers & Visits',
    shortLabel: 'Customers',
    group: 'Sales & Measurement',
    stage: 2,
    summary: 'Customer directory with GPS coordinates, Google Maps links, house photos, and customer sticky notepads.',
    plannedDeliverables: ['Floating + registration form', 'Device GPS capture & Maps link', 'Persistent customer sticky notepad'],
  },
  {
    key: 'orders',
    label: 'Order Management',
    shortLabel: 'Orders',
    group: 'Sales & Measurement',
    stage: 2,
    summary: 'Ongoing and historical curtain orders with automatic NC-YYYY-XXXX numbering and multi-filter search.',
    plannedDeliverables: ['Auto order numbering', 'Search by order, phone, name', 'Multi-order per customer'],
  },
  {
    key: 'measurements',
    label: 'Measurements',
    shortLabel: 'Measure',
    group: 'Sales & Measurement',
    stage: 3,
    summary: 'Room and window card generator supporting all 9 curtain types, accessories, cloth selections, and order advances.',
    plannedDeliverables: ['Room & window auto-card generator', 'Interactive SVG window diagrams', '9 curtain types & accessory inputs'],
  },
  {
    key: 'calculations',
    label: 'Calculation Engine',
    shortLabel: 'Calc',
    group: 'Sales & Measurement',
    stage: 3,
    summary: 'Per-window, per-room, and per-order cloth and rod calculation engine driven by management-approved profiles.',
    plannedDeliverables: ['Separate per-curtain-type formulas', 'Snapshot preservation on orders', 'Zero hardcoded business rates'],
  },
  {
    key: 'materials',
    label: 'Material Requirements',
    shortLabel: 'Materials',
    group: 'Production & Fitting',
    stage: 4,
    summary: 'Consolidated Cloth 1/2/3, pipes/rods, brackets, rings, runners, end caps, stoppers, canvas, tape, and hooks.',
    plannedDeliverables: ['Window & order totals', 'Authorized quantity adjustments', 'Audit trail on overrides'],
  },
  {
    key: 'procurement',
    label: 'Procurement',
    shortLabel: 'Procure',
    group: 'Production & Fitting',
    stage: 4,
    summary: 'Stock vs. purchase tracking, supplier logs, status gates, and production readiness enforcement.',
    plannedDeliverables: ['Stock & pending qty tracking', 'Supplier & purchase dates', 'Production readiness gate'],
  },
  {
    key: 'cutting',
    label: 'Cutting & Processing',
    shortLabel: 'Cutting',
    group: 'Production & Fitting',
    stage: 4,
    summary: 'Workshop cutting queue with window-level cloth, pipe, and instruction sheets.',
    plannedDeliverables: ['Window-wise cutting status', 'Material cut checklist', 'Cutting notes'],
  },
  {
    key: 'stitching_packing',
    label: 'Stitching & Packing',
    shortLabel: 'Stitch',
    group: 'Production & Fitting',
    stage: 4,
    summary: 'Separate stitching and packing production queues with employee assignments and packing checklists.',
    plannedDeliverables: ['Stitching stage queue', 'Packing checklist verification', 'Production completion dates'],
  },
  {
    key: 'fitting',
    label: 'Fitting & Installation',
    shortLabel: 'Fitting',
    group: 'Production & Fitting',
    stage: 5,
    summary: 'Site installation schedule, Google Maps navigation, materials-to-carry checklist, and window completion tracking.',
    plannedDeliverables: ['Materials-to-carry tick checklist', 'Window-wise installation status', 'Customer Maps navigation'],
  },
  {
    key: 'billing',
    label: 'Billing & Payments',
    shortLabel: 'Billing',
    group: 'Finance & Reports',
    stage: 5,
    summary: 'Order billing integrated with fitting, double-count-safe payment ledger, and printable/PDF customer bills.',
    plannedDeliverables: ['Advance & balance ledger', 'Payment method & transaction ref', 'Print & PDF customer bill'],
  },
  {
    key: 'pricing',
    label: 'Price Calculation',
    shortLabel: 'Pricing',
    group: 'Finance & Reports',
    stage: 6,
    summary: 'Configurable cloth, pipe, accessory, stitching, fitting, and margin rates with change history.',
    plannedDeliverables: ['Configurable unit & labour rates', 'Automated quote calculation', 'Price change audit trail'],
  },
  {
    key: 'profit_finance',
    label: 'Profit & Financials',
    shortLabel: 'Profit',
    group: 'Finance & Reports',
    stage: 6,
    summary: 'Management-only order-wise and monthly gross/net profitability including salaries and transport expenses.',
    plannedDeliverables: ['Order & monthly net profit', 'Configurable salary allocation', 'Full expense ledger'],
  },
  {
    key: 'reports',
    label: 'Reports & Exports',
    shortLabel: 'Reports',
    group: 'Finance & Reports',
    stage: 6,
    summary: 'Departmental operational and financial reports with Excel and PDF export support.',
    plannedDeliverables: ['Orders, measurements & material reports', 'Payments & outstanding balances', 'Excel & PDF downloads'],
  },
  {
    key: 'employees',
    label: 'Employees & Access',
    shortLabel: 'Team',
    group: 'Administration',
    stage: 1,
    summary: 'Employee directory, 9-role designation management, active/inactive access, salary control, and permission matrix.',
    plannedDeliverables: ['9-role backend RBAC matrix', 'Employee credentials & status', 'Security audit trail'],
  },
  {
    key: 'settings',
    label: 'Calculation Settings',
    shortLabel: 'Settings',
    group: 'Administration',
    stage: 3,
    summary: 'Management configuration for cloth buffers, pipe buffers, curtain fullness, and allowances per curtain type.',
    plannedDeliverables: ['Per-curtain-type calculation rules', 'Material buffer percentages', 'Historical snapshot lock'],
  },
];

export const MODULE_GROUPS: NavModuleItem['group'][] = [
  'Core',
  'Sales & Measurement',
  'Production & Fitting',
  'Finance & Reports',
  'Administration',
];
