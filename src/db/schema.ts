import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Employees & Role Access Control
export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(), // Firebase Auth UID, attached on first Google Sign-In
  employeeCode: text('employee_code').notNull().unique(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  phone: text('phone'),
  designation: text('designation').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  salaryMonthly: integer('salary_monthly').notNull().default(0), // Stored in INR
  avatarUrl: text('avatar_url'),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: serial('id').primaryKey(),
    designation: text('designation').notNull(),
    moduleKey: text('module_key').notNull(),
    canView: boolean('can_view').notNull().default(false),
    canCreate: boolean('can_create').notNull().default(false),
    canEdit: boolean('can_edit').notNull().default(false),
    canDelete: boolean('can_delete').notNull().default(false),
    canOverride: boolean('can_override').notNull().default(false),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('role_module_idx').on(table.designation, table.moduleKey)]
);

// 2. Customers, Homes & Orders
export const idCounters = pgTable('id_counters', {
  counterKey: text('counter_key').primaryKey(),
  nextValue: integer('next_value').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  customerCode: text('customer_code').unique(), // Permanent NC-CUST-0001; nullable only for additive migration
  name: text('name').notNull(),
  primaryPhone: text('primary_phone').notNull(),
  altPhone: text('alt_phone'),
  address: text('address').notNull(),
  flatDetails: text('flat_details'),
  photoUrl: text('photo_url'),
  gpsLat: doublePrecision('gps_lat'),
  gpsLng: doublePrecision('gps_lng'),
  mapsUrl: text('maps_url'),
  notes: text('notes'),
  phoneNeedsCorrection: boolean('phone_needs_correction').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  mergedIntoId: integer('merged_into_id'),
  createdById: integer('created_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customerHomes = pgTable('customer_homes', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  tag: text('tag').notNull().default('Home 1'),
  address: text('address').notNull(),
  landmark: text('landmark'),
  flatDetails: text('flat_details'),
  gpsLat: doublePrecision('gps_lat'),
  gpsLng: doublePrecision('gps_lng'),
  mapsUrl: text('maps_url'),
  photoUrl: text('photo_url'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdById: integer('created_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  orderNumber: text('order_number').notNull().unique(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  homeId: integer('home_id').references(() => customerHomes.id),
  homeTagSnapshot: text('home_tag_snapshot'),
  homeAddressSnapshot: text('home_address_snapshot'),
  homeLandmarkSnapshot: text('home_landmark_snapshot'),
  homeFlatDetailsSnapshot: text('home_flat_details_snapshot'),
  homeGpsLatSnapshot: doublePrecision('home_gps_lat_snapshot'),
  homeGpsLngSnapshot: doublePrecision('home_gps_lng_snapshot'),
  homeMapsUrlSnapshot: text('home_maps_url_snapshot'),
  enquiryDate: text('enquiry_date').notNull(),
  siteVisitDate: text('site_visit_date'),
  requirementDate: text('requirement_date'),
  status: text('status').notNull().default('new_enquiry'),
  pendingActivity: text('pending_activity').notNull().default('Schedule site visit'),
  assignedToId: integer('assigned_to_id').references(() => employees.id),
  measurementUnit: text('measurement_unit').notNull().default('inches'),
  commonCurtainType: text('common_curtain_type'),
  commonMountType: text('common_mount_type').notNull().default('window'),
  materialCostInr: integer('material_cost_inr').notNull().default(0),
  stitchingChargeInr: integer('stitching_charge_inr').notNull().default(0),
  fittingChargeInr: integer('fitting_charge_inr').notNull().default(0),
  additionalChargesInr: integer('additional_charges_inr').notNull().default(0),
  discountInr: integer('discount_inr').notNull().default(0),
  advanceTotalInr: integer('advance_total_inr').notNull().default(0),
  totalPaidInr: integer('total_paid_inr').notNull().default(0),
  totalOrderValueInr: integer('total_order_value_inr').notNull().default(0),
  calcSnapshotJson: jsonb('calc_snapshot_json'),
  clientMutationId: text('client_mutation_id').unique(),
  createdById: integer('created_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. Customer-Specific Sticky Notepad
export const stickyNotes = pgTable('sticky_notes', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  orderId: integer('order_id').references(() => orders.id),
  authorId: integer('author_id')
    .references(() => employees.id)
    .notNull(),
  entryDate: text('entry_date').notNull(),
  noteText: text('note_text').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 4. Central To-Do List & Follow-Up Reminders
export const tasks = pgTable('tasks', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description'),
  taskType: text('task_type').notNull().default('todo'), // 'todo' | 'follow_up'
  priority: text('priority').notNull().default('medium'), // 'low' | 'medium' | 'high' | 'urgent'
  status: text('status').notNull().default('pending'), // 'pending' | 'in_progress' | 'completed'
  dueDate: text('due_date'),
  assignedToId: integer('assigned_to_id').references(() => employees.id),
  createdById: integer('created_by_id')
    .references(() => employees.id)
    .notNull(),
  customerId: integer('customer_id').references(() => customers.id),
  orderId: integer('order_id').references(() => orders.id),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 5. Curtain Measurement & Configurable Calculation Profiles
export const calculationProfiles = pgTable('calculation_profiles', {
  id: serial('id').primaryKey(),
  curtainType: text('curtain_type').notNull().unique(),
  fullnessRatio: doublePrecision('fullness_ratio'),
  fabricWidthInches: doublePrecision('fabric_width_inches'),
  fabricOrientation: text('fabric_orientation').default('vertical'),
  hemAllowanceInches: doublePrecision('hem_allowance_inches'),
  headingAllowanceInches: doublePrecision('heading_allowance_inches'),
  bottomAllowanceInches: doublePrecision('bottom_allowance_inches'),
  patternRepeatInches: doublePrecision('pattern_repeat_inches'),
  clothBufferPct: doublePrecision('cloth_buffer_pct'),
  pipeBufferInches: doublePrecision('pipe_buffer_inches'),
  accessoriesConfigJson: jsonb('accessories_config_json'),
  isConfigured: boolean('is_configured').notNull().default(false),
  isCustom: boolean('is_custom').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  layerCount: integer('layer_count').notNull().default(1),
  frontHeading: text('front_heading'),
  backHeading: text('back_heading'),
  normalizedName: text('normalized_name'),
  formulaNotes: text('formula_notes'),
  defaultImageUrl: text('default_image_url'),
  updatedById: integer('updated_by_id').references(() => employees.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const bracketTypes = pgTable('bracket_types', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description'),
  createdById: integer('created_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const materialCatalogue = pgTable(
  'material_catalogue',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    category: text('category').notNull(),
    unit: text('unit').notNull().default('per_unit'), // 'per_metre' | 'per_unit' | 'per_panel'
    note: text('note'),
    photoUrl: text('photo_url'),
    isActive: boolean('is_active').notNull().default(true),
    createdById: integer('created_by_id').references(() => employees.id),
    updatedById: integer('updated_by_id').references(() => employees.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('catalogue_category_name_idx').on(table.category, table.normalizedName)]
);

export const appSettings = pgTable('app_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  valueJson: jsonb('value_json').notNull(),
  updatedById: integer('updated_by_id').references(() => employees.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const windows = pgTable('windows', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  roomCategory: text('room_category').notNull(),
  windowCode: text('window_code').notNull(),
  curtainType: text('curtain_type').notNull(),
  mountType: text('mount_type').notNull().default('window'), // 'window' | 'wall_curtain' | 'glass_curtain'
  hasCustomDetails: boolean('has_custom_details').notNull().default(false),
  width: doublePrecision('width').notNull().default(0),
  height: doublePrecision('height').notNull().default(0),
  unit: text('unit').notNull().default('inches'),
  pipeExtraInches: doublePrecision('pipe_extra_inches').notNull().default(10),
  pipeCatalogueItemId: integer('pipe_catalogue_item_id').references(() => materialCatalogue.id),
  pipeName: text('pipe_name'),
  bracketType: text('bracket_type'),
  bracketCatalogueItemId: integer('bracket_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  bracketQty: integer('bracket_qty').notNull().default(0),
  beltRequired: boolean('belt_required').notNull().default(false),
  sideHookQty: integer('side_hook_qty').notNull().default(0),
  endCapType: text('end_cap_type'),
  endCapCatalogueItemId: integer('end_cap_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  endCapQty: integer('end_cap_qty').notNull().default(0),
  frontCloth: text('front_cloth'),
  frontClothCatalogueItemId: integer('front_cloth_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  frontClothImageUrl: text('front_cloth_image_url'),
  backCloth: text('back_cloth'),
  backClothCatalogueItemId: integer('back_cloth_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  backClothImageUrl: text('back_cloth_image_url'),
  cloth1: text('cloth_1'),
  cloth1CatalogueItemId: integer('cloth_1_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  cloth1ImageUrl: text('cloth_1_image_url'),
  cloth2: text('cloth_2'),
  cloth2CatalogueItemId: integer('cloth_2_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  cloth2ImageUrl: text('cloth_2_image_url'),
  cloth3: text('cloth_3'),
  cloth3CatalogueItemId: integer('cloth_3_catalogue_item_id').references(
    () => materialCatalogue.id
  ),
  cloth3ImageUrl: text('cloth_3_image_url'),
  otherMaterialsJson: jsonb('other_materials_json'),
  hardwareConfigJson: jsonb('hardware_config_json'),
  photoCount: integer('photo_count').notNull().default(0),
  firstPhotoThumbUrl: text('first_photo_thumb_url'),
  calcResultJson: jsonb('calc_result_json'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const windowPhotos = pgTable('window_photos', {
  id: serial('id').primaryKey(),
  windowId: integer('window_id')
    .references(() => windows.id)
    .notNull(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  photoUrl: text('photo_url').notNull(),
  thumbnailUrl: text('thumbnail_url'),
  caption: text('caption'),
  sortOrder: integer('sort_order').notNull().default(0),
  uploadedById: integer('uploaded_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const ringRunnerPresets = pgTable('ring_runner_presets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  hardwareType: text('hardware_type').notNull(), // 'ring' | 'runner'
  pleatStyle: text('pleat_style').notNull(),
  normalizedPleatStyle: text('normalized_pleat_style').notNull(),
  widthFromIn: doublePrecision('width_from_in').notNull(),
  widthToIn: doublePrecision('width_to_in').notNull(),
  lengthFromIn: doublePrecision('length_from_in'),
  lengthToIn: doublePrecision('length_to_in'),
  inputUnit: text('input_unit').notNull().default('inches'), // 'inches' | 'cm' | 'feet'
  countPerPiece: doublePrecision('count_per_piece').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdById: integer('created_by_id').references(() => employees.id),
  updatedById: integer('updated_by_id').references(() => employees.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Consolidated Material Requirements & Procurement
export const materialRequirements = pgTable('material_requirements', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  windowId: integer('window_id').references(() => windows.id),
  catalogueItemId: integer('catalogue_item_id').references(() => materialCatalogue.id),
  category: text('category').notNull(), // cloth_1 | cloth_2 | cloth_3 | pipe | bracket | ring | runner | end_cap | stopper | canvas | tape | side_hook | belt | other
  itemName: text('item_name').notNull(),
  calculatedQty: doublePrecision('calculated_qty').notNull().default(0),
  adjustedQty: doublePrecision('adjusted_qty'),
  unit: text('unit').notNull().default('units'),
  overrideReason: text('override_reason'),
  updatedById: integer('updated_by_id').references(() => employees.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const procurementItems = pgTable('procurement_items', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  materialReqId: integer('material_req_id')
    .references(() => materialRequirements.id)
    .notNull(),
  availableStock: doublePrecision('available_stock').notNull().default(0),
  purchasedQty: doublePrecision('purchased_qty').notNull().default(0),
  pendingQty: doublePrecision('pending_qty').notNull().default(0),
  supplier: text('supplier'),
  purchaseDate: text('purchase_date'),
  unitCostInr: integer('unit_cost_inr').notNull().default(0),
  status: text('status').notNull().default('Not Ordered'),
  overrideReadyById: integer('override_ready_by_id').references(() => employees.id),
  overrideReason: text('override_reason'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 7. Production (Cutting, Stitching, Packing) & Fitting
export const productionLogs = pgTable('production_logs', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  windowId: integer('window_id').references(() => windows.id),
  stage: text('stage').notNull(), // 'cutting' | 'stitching' | 'packing'
  status: text('status').notNull().default('Pending'), // 'Pending' | 'In Progress' | 'Completed'
  assignedToId: integer('assigned_to_id').references(() => employees.id),
  checklistJson: jsonb('checklist_json'),
  notes: text('notes'),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const fittingRecords = pgTable('fitting_records', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  windowId: integer('window_id').references(() => windows.id),
  scheduledDate: text('scheduled_date'),
  status: text('status').notNull().default('Pending'), // 'Pending' | 'Scheduled' | 'In Progress' | 'Completed'
  carriedChecklistJson: jsonb('carried_checklist_json'),
  installedById: integer('installed_by_id').references(() => employees.id),
  notes: text('notes'),
  completedAt: timestamp('completed_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 8. Payments, Pricing Settings, Expenses & Audit Logs
export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .references(() => orders.id)
    .notNull(),
  amountInr: integer('amount_inr').notNull(),
  paymentType: text('payment_type').notNull(), // 'advance' | 'installment' | 'final'
  method: text('method').notNull(), // 'Cash' | 'UPI' | 'Bank Transfer' | 'Card' | 'Cheque'
  paymentDate: text('payment_date').notNull(),
  transactionRef: text('transaction_ref'),
  notes: text('notes'),
  recordedById: integer('recorded_by_id')
    .references(() => employees.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pricingSettings = pgTable('pricing_settings', {
  id: serial('id').primaryKey(),
  catalogueItemId: integer('catalogue_item_id').references(() => materialCatalogue.id),
  category: text('category').notNull(),
  itemKey: text('item_key').notNull().unique(),
  displayName: text('display_name').notNull(),
  unit: text('unit').notNull().default('per_unit'),
  purchaseCostInr: integer('purchase_cost_inr'),
  sellingRateInr: integer('selling_rate_inr'),
  defaultMarginPct: doublePrecision('default_margin_pct'),
  isConfigured: boolean('is_configured').notNull().default(false),
  updatedById: integer('updated_by_id').references(() => employees.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const orderExpenses = pgTable('order_expenses', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id').references(() => orders.id),
  category: text('category').notNull(), // 'material' | 'stitching' | 'fitting' | 'labour' | 'transport' | 'salary_allocation' | 'other'
  description: text('description').notNull(),
  amountInr: integer('amount_inr').notNull(),
  expenseDate: text('expense_date').notNull(),
  recordedById: integer('recorded_by_id')
    .references(() => employees.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  employeeId: integer('employee_id').references(() => employees.id),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  beforeJson: jsonb('before_json'),
  afterJson: jsonb('after_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const customersRelations = relations(customers, ({ many, one }) => ({
  homes: many(customerHomes),
  orders: many(orders),
  notes: many(stickyNotes),
  createdBy: one(employees, {
    fields: [customers.createdById],
    references: [employees.id],
  }),
}));

export const customerHomesRelations = relations(customerHomes, ({ one, many }) => ({
  customer: one(customers, {
    fields: [customerHomes.customerId],
    references: [customers.id],
  }),
  orders: many(orders),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  customer: one(customers, {
    fields: [orders.customerId],
    references: [customers.id],
  }),
  home: one(customerHomes, {
    fields: [orders.homeId],
    references: [customerHomes.id],
  }),
  assignedTo: one(employees, {
    fields: [orders.assignedToId],
    references: [employees.id],
  }),
  windows: many(windows),
  notes: many(stickyNotes),
  payments: many(payments),
  tasks: many(tasks),
}));

export const windowsRelations = relations(windows, ({ one, many }) => ({
  order: one(orders, {
    fields: [windows.orderId],
    references: [orders.id],
  }),
  photos: many(windowPhotos),
}));

export const windowPhotosRelations = relations(windowPhotos, ({ one }) => ({
  window: one(windows, {
    fields: [windowPhotos.windowId],
    references: [windows.id],
  }),
  order: one(orders, {
    fields: [windowPhotos.orderId],
    references: [orders.id],
  }),
}));
