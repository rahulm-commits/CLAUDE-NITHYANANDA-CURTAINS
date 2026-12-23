import { Router } from 'express';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import {
  addWindowPhoto,
  bulkApplyWindowTemplate,
  createBracketType,
  createCustomCurtainType,
  createCustomerHome,
  createCustomerRecord,
  createExpenseRecord,
  createMaterialCatalogueItem,
  createOrderRecord,
  createRingRunnerPreset,
  createStickyNote,
  createTaskRecord,
  deleteCustomerHome,
  deleteWindowMeasurement,
  deleteWindowPhoto,
  duplicateWindowMeasurement,
  estimateOrderPrice,
  generateReportDataset,
  generateRoomWindows,
  getCustomerDetail,
  getDefaultOrderOptions,
  getOrderEstimateDiagnostics,
  getProfitAndFinancialReport,
  globalSearchRecords,
  listBracketTypes,
  listCalculationProfiles,
  listCustomersAndOrders,
  listCustomersWithHomes,
  listFittingQueue,
  listMaterialCatalogue,
  listOrderMaterialsAndProcurement,
  listOrderPayments,
  listOrderWindowsWithCalc,
  listPricingSettings,
  listProductionStageQueue,
  listRingRunnerPresets,
  listStickyNotes,
  listTasks,
  listWindowPhotos,
  overrideMaterialQuantity,
  recordOrderPayment,
  setDefaultOrderOptions,
  setSalaryAllocationMethod,
  syncOrderMaterialsAndSnapshot,
  updateCalculationProfile,
  updateCustomCurtainTypeMeta,
  updateCustomerHome,
  updateCustomerRecord,
  updateMaterialCatalogueItem,
  updateOrderCommonDetails,
  updateOrderPricingBreakdown,
  updateOrderRecord,
  updateProcurementItem,
  updateRingRunnerPreset,
  updateStickyNote,
  updateTaskRecord,
  updateWindowMeasurement,
  updateWindowPhotoCaption,
  upsertFittingRecord,
  upsertPricingSetting,
  upsertProductionLog,
} from '../db/workflow-repositories.ts';
import {
  isValidCatalogueCategory,
  isValidCatalogueUnit,
  type OtherWindowMaterialItem,
} from '../shared/catalogue.ts';
import { parseWindowHardwareConfig } from '../shared/curtain-config.ts';
import { ORDER_STATUSES } from '../shared/rbac.ts';

function isValidImageInput(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (typeof val !== 'string') return false;
  return (
    val.startsWith('data:image/') ||
    val.startsWith('https://') ||
    val.startsWith('http://')
  );
}

function isOwner(req: AuthRequest): boolean {
  return req.employee?.designation === 'Super Admin / Owner';
}

function canViewPricing(req: AuthRequest): boolean {
  return isOwner(req) || Boolean(req.permissions?.pricing?.canView);
}

function canViewBilling(req: AuthRequest): boolean {
  return isOwner(req) || Boolean(req.permissions?.billing?.canView);
}

function canEditPricing(req: AuthRequest): boolean {
  return isOwner(req) || Boolean(req.permissions?.pricing?.canEdit);
}

const RESTRICTED_ORDER_PRICE_FIELDS = [
  'materialCostInr',
  'stitchingChargeInr',
  'fittingChargeInr',
  'additionalChargesInr',
  'discountInr',
  'totalOrderValueInr',
  'purchaseCostInr',
  'sellingRateInr',
  'defaultMarginPct',
] as const;

function sanitizeOrderForRole<T extends Record<string, unknown>>(
  req: AuthRequest,
  order: T
): Partial<T> {
  if (canViewPricing(req) || canViewBilling(req)) return order;
  const copy: Record<string, unknown> = { ...order };
  for (const key of RESTRICTED_ORDER_PRICE_FIELDS) {
    delete copy[key];
  }
  return copy as Partial<T>;
}

function canViewCatalogue(req: AuthRequest): boolean {
  return (
    isOwner(req) ||
    Boolean(
      req.permissions?.materials?.canView ||
        req.permissions?.measurements?.canView ||
        req.permissions?.pricing?.canView
    )
  );
}

function canCreateMaterials(req: AuthRequest): boolean {
  return isOwner(req) || Boolean(req.permissions?.materials?.canCreate);
}

function canEditMaterials(req: AuthRequest): boolean {
  return isOwner(req) || Boolean(req.permissions?.materials?.canEdit);
}

const CATALOGUE_PRICE_KEYS = ['purchaseCostInr', 'sellingRateInr', 'defaultMarginPct'] as const;
const CATALOGUE_META_KEYS = ['name', 'category', 'unit', 'note', 'photoUrl', 'isActive'] as const;

function hasAnyKeyDefined(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.some((k) => Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined);
}

function parseOptionalCatalogueId(val: unknown): { ok: boolean; value?: number | null } {
  if (val === undefined) return { ok: true };
  if (val === null || val === '') return { ok: true, value: null };
  const num = Number(val);
  if (!Number.isInteger(num) || num <= 0) return { ok: false };
  return { ok: true, value: num };
}

function parseOtherMaterialsInput(
  val: unknown
): { ok: boolean; value?: OtherWindowMaterialItem[] } {
  if (val === undefined) return { ok: true };
  if (val === null) return { ok: true, value: [] };
  if (!Array.isArray(val)) return { ok: false };
  const cleaned: OtherWindowMaterialItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') return { ok: false };
    const r = raw as Record<string, unknown>;
    const catId = Number(r.catalogueItemId);
    const qty = Number(r.qty);
    const itemName = typeof r.itemName === 'string' ? r.itemName.trim() : '';
    const category = typeof r.category === 'string' ? r.category.trim() : 'Other';
    const unit = typeof r.unit === 'string' ? r.unit.trim() : 'pcs';
    if (!Number.isInteger(catId) || catId <= 0 || !itemName || !Number.isFinite(qty) || qty <= 0) {
      return { ok: false };
    }
    cleaned.push({ catalogueItemId: catId, itemName, category, qty, unit });
  }
  return { ok: true, value: cleaned };
}

export const erpRouter = Router();

// Global Search
erpRouter.get('/search', requireAuth, async (req: AuthRequest, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ customers: [], orders: [] });
    const results = await globalSearchRecords(q);
    res.json(results);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Search failed.' });
  }
});

// Customers, Homes & Orders
erpRouter.get(
  '/customers-orders',
  requireAuth,
  requirePermission('orders', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const data = await listCustomersAndOrders({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        employeeId: req.query.employeeId ? Number(req.query.employeeId) : undefined,
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      });
      res.json({
        customers: data.customers,
        orders: data.orders.map((o) => sanitizeOrderForRole(req, o as Record<string, unknown>)),
        possibleDuplicates: data.possibleDuplicates,
      });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load orders.' });
    }
  }
);

erpRouter.get(
  '/customers',
  requireAuth,
  requirePermission('customers', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const data = await listCustomersWithHomes(search);
      res.json(data);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load customers.' });
    }
  }
);

erpRouter.get(
  '/customers/:id',
  requireAuth,
  requirePermission('customers', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid customer ID.' });
      const detail = await getCustomerDetail(id);
      if (!detail) return res.status(404).json({ error: 'Customer not found.' });
      res.json({
        customer: detail.customer,
        homes: detail.homes,
        orders: detail.orders.map((o) => sanitizeOrderForRole(req, o as Record<string, unknown>)),
      });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load customer.' });
    }
  }
);

erpRouter.post(
  '/customers',
  requireAuth,
  requirePermission('customers', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const {
        name,
        primaryPhone,
        altPhone,
        address,
        landmark,
        homeTag,
        homeNotes,
        flatDetails,
        notes,
        photoUrl,
        gpsLat,
        gpsLng,
        mapsUrl,
      } = req.body || {};
      if (!name || !primaryPhone || !address) {
        return res.status(400).json({ error: 'Name, primary phone, and address are required.' });
      }
      if (
        mapsUrl &&
        typeof mapsUrl === 'string' &&
        !mapsUrl.startsWith('https://') &&
        !mapsUrl.startsWith('http://')
      ) {
        return res.status(400).json({ error: 'Maps URL must start with https:// or http://.' });
      }
      if (
        photoUrl &&
        typeof photoUrl === 'string' &&
        !photoUrl.startsWith('data:image/') &&
        !photoUrl.startsWith('https://')
      ) {
        return res.status(400).json({ error: 'Invalid photo format.' });
      }

      const customer = await createCustomerRecord(req.employee!, {
        name,
        primaryPhone,
        altPhone,
        address,
        landmark,
        homeTag,
        homeNotes,
        flatDetails,
        notes,
        photoUrl,
        gpsLat: typeof gpsLat === 'number' ? gpsLat : null,
        gpsLng: typeof gpsLng === 'number' ? gpsLng : null,
        mapsUrl,
      });
      res.status(201).json({ customer });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number; extra?: Record<string, unknown> };
      res.status(err.statusCode || 500).json({
        error: err.message || 'Failed to create customer.',
        ...(err.extra || {}),
      });
    }
  }
);

erpRouter.patch(
  '/customers/:id',
  requireAuth,
  requirePermission('customers', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid ID.' });
      const { name, primaryPhone, altPhone, notes, address, flatDetails, photoUrl, gpsLat, gpsLng, mapsUrl } =
        req.body || {};
      const updated = await updateCustomerRecord(req.employee!, id, {
        ...(name !== undefined ? { name } : {}),
        ...(primaryPhone !== undefined ? { primaryPhone } : {}),
        ...(altPhone !== undefined ? { altPhone } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(flatDetails !== undefined ? { flatDetails } : {}),
        ...(photoUrl !== undefined ? { photoUrl } : {}),
        ...(gpsLat !== undefined ? { gpsLat } : {}),
        ...(gpsLng !== undefined ? { gpsLng } : {}),
        ...(mapsUrl !== undefined ? { mapsUrl } : {}),
      });
      res.json({ customer: updated });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number; extra?: Record<string, unknown> };
      res.status(err.statusCode || 500).json({
        error: err.message || 'Failed to update customer.',
        ...(err.extra || {}),
      });
    }
  }
);

erpRouter.post(
  '/customers/:customerId/homes',
  requireAuth,
  requirePermission('customers', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const customerId = Number(req.params.customerId);
      if (!Number.isInteger(customerId) || customerId <= 0) {
        return res.status(400).json({ error: 'Invalid customer ID.' });
      }
      const { tag, address, landmark, flatDetails, gpsLat, gpsLng, mapsUrl, photoUrl, notes } =
        req.body || {};
      if (!address || !String(address).trim()) {
        return res.status(400).json({ error: 'Home address is required.' });
      }
      if (
        mapsUrl &&
        typeof mapsUrl === 'string' &&
        !mapsUrl.startsWith('https://') &&
        !mapsUrl.startsWith('http://')
      ) {
        return res.status(400).json({ error: 'Maps URL must start with https:// or http://.' });
      }
      if (
        photoUrl &&
        typeof photoUrl === 'string' &&
        !photoUrl.startsWith('data:image/') &&
        !photoUrl.startsWith('https://')
      ) {
        return res.status(400).json({ error: 'Invalid photo format.' });
      }

      const home = await createCustomerHome(req.employee!, customerId, {
        tag,
        address,
        landmark,
        flatDetails,
        gpsLat: typeof gpsLat === 'number' ? gpsLat : null,
        gpsLng: typeof gpsLng === 'number' ? gpsLng : null,
        mapsUrl,
        photoUrl,
        notes,
      });
      res.status(201).json({ home });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to add home.' });
    }
  }
);

erpRouter.patch(
  '/homes/:homeId',
  requireAuth,
  requirePermission('customers', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const homeId = Number(req.params.homeId);
      if (!Number.isInteger(homeId) || homeId <= 0) {
        return res.status(400).json({ error: 'Invalid home ID.' });
      }
      const { tag, address, landmark, flatDetails, gpsLat, gpsLng, mapsUrl, photoUrl, notes, isActive } =
        req.body || {};
      if (
        mapsUrl &&
        typeof mapsUrl === 'string' &&
        !mapsUrl.startsWith('https://') &&
        !mapsUrl.startsWith('http://')
      ) {
        return res.status(400).json({ error: 'Maps URL must start with https:// or http://.' });
      }
      if (
        photoUrl &&
        typeof photoUrl === 'string' &&
        !photoUrl.startsWith('data:image/') &&
        !photoUrl.startsWith('https://')
      ) {
        return res.status(400).json({ error: 'Invalid photo format.' });
      }

      const home = await updateCustomerHome(req.employee!, homeId, {
        ...(tag !== undefined ? { tag } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(landmark !== undefined ? { landmark } : {}),
        ...(flatDetails !== undefined ? { flatDetails } : {}),
        ...(gpsLat !== undefined ? { gpsLat } : {}),
        ...(gpsLng !== undefined ? { gpsLng } : {}),
        ...(mapsUrl !== undefined ? { mapsUrl } : {}),
        ...(photoUrl !== undefined ? { photoUrl } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      });
      res.json({ home });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update home.' });
    }
  }
);

erpRouter.delete(
  '/homes/:homeId',
  requireAuth,
  requirePermission('customers', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const homeId = Number(req.params.homeId);
      if (!Number.isInteger(homeId) || homeId <= 0) {
        return res.status(400).json({ error: 'Invalid home ID.' });
      }
      const result = await deleteCustomerHome(req.employee!, homeId);
      res.json(result);
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to delete home.' });
    }
  }
);

erpRouter.post(
  '/orders',
  requireAuth,
  requirePermission('orders', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const {
        customerId,
        homeId,
        enquiryDate,
        siteVisitDate,
        requirementDate,
        status,
        pendingActivity,
        assignedToId,
        measurementUnit,
        clientMutationId,
      } = req.body || {};
      if (!customerId || !enquiryDate) {
        return res.status(400).json({ error: 'Customer and enquiry date are required.' });
      }
      if (status && !ORDER_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid order status.' });
      }
      const order = await createOrderRecord(req.employee!, {
        customerId: Number(customerId),
        homeId: homeId !== undefined && homeId !== null && homeId !== '' ? Number(homeId) : undefined,
        enquiryDate,
        siteVisitDate,
        requirementDate,
        status,
        pendingActivity,
        assignedToId: assignedToId ? Number(assignedToId) : null,
        measurementUnit,
        clientMutationId,
      });
      res.status(201).json({ order: sanitizeOrderForRole(req, order as Record<string, unknown>) });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to create order.' });
    }
  }
);

erpRouter.patch(
  '/orders/:id',
  requireAuth,
  requirePermission('orders', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid order ID.' });
      const canOverride =
        req.employee!.designation === 'Super Admin / Owner' ||
        Boolean(req.permissions?.procurement.canOverride || req.permissions?.orders.canOverride);
      const updated = await updateOrderRecord(req.employee!, id, req.body || {}, canOverride);
      res.json({ order: sanitizeOrderForRole(req, updated as Record<string, unknown>) });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update order.' });
    }
  }
);

// Sticky Notes
erpRouter.get(
  '/customers/:customerId/notes',
  requireAuth,
  requirePermission('customers', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const customerId = Number(req.params.customerId);
      const orderId = req.query.orderId ? Number(req.query.orderId) : undefined;
      const notes = await listStickyNotes(customerId, orderId);
      res.json({ notes });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load notes.' });
    }
  }
);

erpRouter.post(
  '/customers/:customerId/notes',
  requireAuth,
  requirePermission('customers', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const customerId = Number(req.params.customerId);
      const { orderId, entryDate, noteText } = req.body || {};
      if (!noteText || typeof noteText !== 'string' || !noteText.trim()) {
        return res.status(400).json({ error: 'Note text is required.' });
      }
      const note = await createStickyNote(req.employee!, {
        customerId,
        orderId: orderId ? Number(orderId) : null,
        entryDate: entryDate || new Date().toISOString().slice(0, 10),
        noteText,
      });
      res.status(201).json({ note });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save note.' });
    }
  }
);

erpRouter.patch(
  '/notes/:id',
  requireAuth,
  requirePermission('customers', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const { noteText } = req.body || {};
      if (!noteText || typeof noteText !== 'string') {
        return res.status(400).json({ error: 'Note text is required.' });
      }
      const note = await updateStickyNote(req.employee!, id, noteText);
      res.json({ note });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to edit note.' });
    }
  }
);

// Tasks & Follow-Ups
erpRouter.get(
  '/tasks',
  requireAuth,
  requirePermission('tasks', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const rows = await listTasks(req.employee!);
      res.json({ tasks: rows });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load tasks.' });
    }
  }
);

erpRouter.post(
  '/tasks',
  requireAuth,
  requirePermission('tasks', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { title } = req.body || {};
      if (!title || typeof title !== 'string' || !title.trim()) {
        return res.status(400).json({ error: 'Task title is required.' });
      }
      const task = await createTaskRecord(req.employee!, req.body);
      res.status(201).json({ task });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create task.' });
    }
  }
);

erpRouter.patch(
  '/tasks/:id',
  requireAuth,
  requirePermission('tasks', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const task = await updateTaskRecord(id, req.body || {});
      res.json({ task });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update task.' });
    }
  }
);

// Custom Curtain Types, Order Defaults & Ring/Runner Presets
erpRouter.get('/curtain-types', requireAuth, async (_req, res) => {
  try {
    const [profiles, defaults] = await Promise.all([
      listCalculationProfiles(),
      getDefaultOrderOptions(),
    ]);
    const curtainTypes = profiles.map((p) => ({
      id: p.id,
      curtainType: p.curtainType,
      isCustom: Boolean(p.isCustom),
      isActive: p.isActive !== false,
      isConfigured: Boolean(p.isConfigured),
      layerCount: p.layerCount === 2 ? 2 : 1,
      frontHeading: p.frontHeading || 'Other',
      backHeading: p.backHeading || null,
      defaultImageUrl: p.defaultImageUrl || null,
    }));
    res.json({ curtainTypes, defaults });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load curtain types.' });
  }
});

erpRouter.post(
  '/curtain-types',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const { name, layerCount, frontHeading, backHeading, defaultImageUrl } = req.body || {};
      if (defaultImageUrl !== undefined && !isValidImageInput(defaultImageUrl)) {
        return res.status(400).json({ error: 'Invalid curtain type picture format.' });
      }
      const created = await createCustomCurtainType(req.employee!, {
        name: typeof name === 'string' ? name : '',
        layerCount: Number(layerCount) === 2 ? 2 : 1,
        frontHeading: typeof frontHeading === 'string' ? frontHeading : '',
        backHeading: typeof backHeading === 'string' ? backHeading : null,
        defaultImageUrl: defaultImageUrl || null,
      });
      res.status(201).json({
        curtainType: {
          id: created.id,
          curtainType: created.curtainType,
          isCustom: Boolean(created.isCustom),
          isActive: created.isActive !== false,
          isConfigured: Boolean(created.isConfigured),
          layerCount: created.layerCount === 2 ? 2 : 1,
          frontHeading: created.frontHeading || 'Other',
          backHeading: created.backHeading || null,
          defaultImageUrl: created.defaultImageUrl || null,
        },
        profile: created,
      });
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to add curtain type.' });
    }
  }
);

erpRouter.patch(
  '/curtain-types/:id',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid curtain type ID.' });
      }
      const { name, isActive, layerCount, frontHeading, backHeading, defaultImageUrl } = req.body || {};
      if (defaultImageUrl !== undefined && !isValidImageInput(defaultImageUrl)) {
        return res.status(400).json({ error: 'Invalid curtain type picture format.' });
      }
      const updated = await updateCustomCurtainTypeMeta(req.employee!, id, {
        name: typeof name === 'string' ? name : undefined,
        isActive: typeof isActive === 'boolean' ? isActive : undefined,
        layerCount: layerCount !== undefined ? (Number(layerCount) === 2 ? 2 : 1) : undefined,
        frontHeading: typeof frontHeading === 'string' ? frontHeading : undefined,
        backHeading: backHeading !== undefined ? backHeading : undefined,
        defaultImageUrl: defaultImageUrl !== undefined ? defaultImageUrl : undefined,
      });
      res.json({
        curtainType: {
          id: updated.id,
          curtainType: updated.curtainType,
          isCustom: Boolean(updated.isCustom),
          isActive: updated.isActive !== false,
          isConfigured: Boolean(updated.isConfigured),
          layerCount: updated.layerCount === 2 ? 2 : 1,
          frontHeading: updated.frontHeading || 'Other',
          backHeading: updated.backHeading || null,
          defaultImageUrl: updated.defaultImageUrl || null,
        },
        profile: updated,
      });
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update curtain type.' });
    }
  }
);

erpRouter.get('/settings/defaults', requireAuth, async (_req, res) => {
  try {
    const defaults = await getDefaultOrderOptions();
    res.json({ defaults });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load defaults.' });
  }
});

erpRouter.put(
  '/settings/defaults',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const defaults = await setDefaultOrderOptions(req.employee!, req.body || {});
      res.json({ defaults });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save defaults.' });
    }
  }
);

erpRouter.get('/ring-runner-presets', requireAuth, async (req: AuthRequest, res) => {
  const p = req.permissions;
  if (!p?.settings?.canView && !p?.measurements?.canView && !p?.calculations?.canView) {
    return res.status(403).json({ error: 'Access restricted for your designation.' });
  }
  try {
    const result = await listRingRunnerPresets();
    res.json(result);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load presets.' });
  }
});

erpRouter.post(
  '/ring-runner-presets',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const result = await createRingRunnerPreset(req.employee!, {
        name: typeof body.name === 'string' ? body.name : '',
        hardwareType: body.hardwareType === 'runner' ? 'runner' : 'ring',
        pleatStyle: typeof body.pleatStyle === 'string' ? body.pleatStyle : '',
        widthFrom: Number(body.widthFrom),
        widthTo: Number(body.widthTo),
        lengthFrom: body.lengthFrom !== undefined ? body.lengthFrom : null,
        lengthTo: body.lengthTo !== undefined ? body.lengthTo : null,
        inputUnit:
          body.inputUnit === 'cm' || body.inputUnit === 'feet' ? body.inputUnit : 'inches',
        countPerPiece: Number(body.countPerPiece),
      });
      res.status(201).json(result);
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to save preset.' });
    }
  }
);

erpRouter.patch(
  '/ring-runner-presets/:id',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid preset ID.' });
      }
      const result = await updateRingRunnerPreset(req.employee!, id, req.body || {});
      res.json(result);
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update preset.' });
    }
  }
);

// Calculation Profiles & Bracket Types
erpRouter.get('/calculation-profiles', requireAuth, async (_req, res) => {
  try {
    const profiles = await listCalculationProfiles();
    res.json({ profiles });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profiles.' });
  }
});

erpRouter.put(
  '/calculation-profiles/:id',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (
        req.body?.defaultImageUrl !== undefined &&
        !isValidImageInput(req.body.defaultImageUrl)
      ) {
        return res.status(400).json({ error: 'Invalid default curtain image format.' });
      }
      const profile = await updateCalculationProfile(req.employee!, id, req.body || {});
      res.json({ profile });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update profile.' });
    }
  }
);

erpRouter.get('/bracket-types', requireAuth, async (_req, res) => {
  try {
    const types = await listBracketTypes();
    res.json({ bracketTypes: types });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load bracket types.' });
  }
});

erpRouter.post(
  '/bracket-types',
  requireAuth,
  requirePermission('measurements', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { name } = req.body || {};
      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Bracket type name is required.' });
      }
      const created = await createBracketType(req.employee!, name);
      res.status(201).json({ bracketType: created });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save bracket type.' });
    }
  }
);

// Materials Catalogue (Strict server-side price privacy)
erpRouter.get('/catalogue', requireAuth, async (req: AuthRequest, res) => {
  if (!canViewCatalogue(req)) {
    return res.status(403).json({ error: 'Access restricted for your designation.' });
  }
  try {
    const includePrices = canViewPricing(req);
    const items = await listMaterialCatalogue({
      includePrices,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      activeOnly: req.query.activeOnly === 'true' || req.query.activeOnly === '1',
    });
    res.json({ items });
  } catch (error: unknown) {
    res
      .status(500)
      .json({ error: error instanceof Error ? error.message : 'Failed to load materials catalogue.' });
  }
});

erpRouter.post('/catalogue', requireAuth, async (req: AuthRequest, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const hasPriceInput = hasAnyKeyDefined(body, CATALOGUE_PRICE_KEYS);

  if (hasPriceInput && !canEditPricing(req)) {
    return res.status(403).json({ error: 'Access restricted: You cannot set material prices.' });
  }
  if (!canCreateMaterials(req)) {
    return res.status(403).json({ error: 'Access restricted: You cannot add catalogue items.' });
  }

  try {
    if (body.photoUrl !== undefined && !isValidImageInput(body.photoUrl)) {
      return res.status(400).json({ error: 'Invalid photo format.' });
    }
    if (!isValidCatalogueCategory(body.category)) {
      return res.status(400).json({ error: 'Please choose a valid category.' });
    }
    if (body.unit !== undefined && !isValidCatalogueUnit(body.unit)) {
      return res.status(400).json({ error: 'Please choose a valid unit.' });
    }

    const item = await createMaterialCatalogueItem(
      req.employee!,
      {
        name: typeof body.name === 'string' ? body.name : '',
        category: body.category,
        unit: typeof body.unit === 'string' ? body.unit : 'per_unit',
        note: typeof body.note === 'string' ? body.note : null,
        photoUrl: typeof body.photoUrl === 'string' ? body.photoUrl : null,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        purchaseCostInr: body.purchaseCostInr,
        sellingRateInr: body.sellingRateInr,
        defaultMarginPct: body.defaultMarginPct,
      },
      { canSetPrice: canEditPricing(req) }
    );
    res.status(201).json({ item });
  } catch (error: unknown) {
    const err = error as Error & { statusCode?: number };
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to add item.' });
  }
});

erpRouter.patch('/catalogue/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid catalogue item ID.' });
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const hasPriceInput = hasAnyKeyDefined(body, CATALOGUE_PRICE_KEYS);
  const hasMetaInput = hasAnyKeyDefined(body, CATALOGUE_META_KEYS);

  if (hasPriceInput && !canEditPricing(req)) {
    return res.status(403).json({ error: 'Access restricted: You cannot edit material prices.' });
  }
  if (hasMetaInput && !canEditMaterials(req)) {
    return res.status(403).json({ error: 'Access restricted: You cannot edit catalogue items.' });
  }
  if (!hasPriceInput && !hasMetaInput) {
    return res.status(400).json({ error: 'No changes provided.' });
  }

  try {
    if (body.photoUrl !== undefined && !isValidImageInput(body.photoUrl)) {
      return res.status(400).json({ error: 'Invalid photo format.' });
    }
    if (body.category !== undefined && !isValidCatalogueCategory(body.category)) {
      return res.status(400).json({ error: 'Please choose a valid category.' });
    }
    if (body.unit !== undefined && !isValidCatalogueUnit(body.unit)) {
      return res.status(400).json({ error: 'Please choose a valid unit.' });
    }

    const item = await updateMaterialCatalogueItem(
      req.employee!,
      id,
      {
        name: typeof body.name === 'string' ? body.name : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
        unit: typeof body.unit === 'string' ? body.unit : undefined,
        note: body.note !== undefined ? (typeof body.note === 'string' ? body.note : null) : undefined,
        photoUrl:
          body.photoUrl !== undefined
            ? typeof body.photoUrl === 'string'
              ? body.photoUrl
              : null
            : undefined,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
        purchaseCostInr: body.purchaseCostInr,
        sellingRateInr: body.sellingRateInr,
        defaultMarginPct: body.defaultMarginPct,
      },
      {
        canEditMaterial: hasMetaInput && canEditMaterials(req),
        canEditPrice: hasPriceInput && canEditPricing(req),
        includePrices: canViewPricing(req),
      }
    );
    res.json({ item });
  } catch (error: unknown) {
    const err = error as Error & { statusCode?: number };
    res.status(err.statusCode || 500).json({ error: err.message || 'Failed to update item.' });
  }
});

// Windows & Order Measurements
erpRouter.get(
  '/orders/:orderId/windows',
  requireAuth,
  requirePermission('measurements', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const data = await listOrderWindowsWithCalc(orderId);
      res.json(data);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load measurements.' });
    }
  }
);

erpRouter.post(
  '/orders/:orderId/windows/generate',
  requireAuth,
  requirePermission('measurements', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Invalid order ID.' });
      }
      const { rooms, commonDetails } = req.body || {};
      if (!Array.isArray(rooms)) {
        return res.status(400).json({ error: 'Rooms list is required.' });
      }
      let safeCommonDetails:
        | { curtainType: string; mountType: string; unit: string }
        | undefined;
      if (commonDetails && typeof commonDetails === 'object') {
        const { curtainType, mountType, unit } = commonDetails as Record<string, unknown>;
        if (typeof curtainType !== 'string' || !curtainType.trim() || curtainType.trim().length > 120) {
          return res.status(400).json({ error: 'Invalid common curtain type.' });
        }
        const validMounts = ['window', 'wall_curtain', 'glass_curtain'];
        const validUnits = ['inches', 'cm', 'feet'];
        if (typeof mountType !== 'string' || !validMounts.includes(mountType)) {
          return res.status(400).json({ error: 'Invalid common mount type.' });
        }
        if (typeof unit !== 'string' || !validUnits.includes(unit)) {
          return res.status(400).json({ error: 'Invalid common measuring unit.' });
        }
        safeCommonDetails = { curtainType: curtainType.trim(), mountType, unit };
      }
      const created = await generateRoomWindows(req.employee!, orderId, rooms, safeCommonDetails);
      res.status(201).json({ windows: created });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate windows.' });
    }
  }
);

erpRouter.patch(
  '/orders/:orderId/common-details',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        return res.status(400).json({ error: 'Invalid order ID.' });
      }
      const { curtainType, mountType, unit, applyToWindows } = req.body || {};
      if (typeof curtainType !== 'string' || !curtainType.trim() || curtainType.trim().length > 120) {
        return res.status(400).json({ error: 'Please choose a valid curtain type.' });
      }
      const validMounts = ['window', 'wall_curtain', 'glass_curtain'];
      if (typeof mountType !== 'string' || !validMounts.includes(mountType)) {
        return res.status(400).json({ error: 'Please choose a valid mount type.' });
      }
      const validUnits = ['inches', 'cm', 'feet'];
      if (typeof unit !== 'string' || !validUnits.includes(unit)) {
        return res.status(400).json({ error: 'Please choose a valid measuring unit.' });
      }
      const result = await updateOrderCommonDetails(req.employee!, orderId, {
        curtainType: curtainType.trim(),
        mountType,
        unit,
        applyToWindows: applyToWindows !== false,
      });
      res.json(result);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Failed to update common details.';
      const status = message === 'Order not found.' ? 404 : 500;
      res.status(status).json({ error: message });
    }
  }
);

erpRouter.post(
  '/orders/:orderId/recalculate',
  requireAuth,
  requirePermission('settings', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const summary = await syncOrderMaterialsAndSnapshot(orderId, true, true);
      res.json({ summary });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Recalculation failed.' });
    }
  }
);

erpRouter.post(
  '/orders/:orderId/windows/bulk-apply',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const {
        sourceWindowId,
        targetWindowIds,
        copyDimensions,
        copyCloth,
        copyTypeAndMount,
        copyHardware,
      } = req.body || {};
      if (!sourceWindowId || !Array.isArray(targetWindowIds)) {
        return res
          .status(400)
          .json({ error: 'Source window ID and target window IDs are required.' });
      }
      const result = await bulkApplyWindowTemplate(req.employee!, orderId, {
        sourceWindowId: Number(sourceWindowId),
        targetWindowIds: targetWindowIds.map(Number),
        copyDimensions,
        copyCloth,
        copyTypeAndMount,
        copyHardware,
      });
      res.json(result);
    } catch (error: unknown) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Bulk copy failed.' });
    }
  }
);

erpRouter.post(
  '/windows/:id/duplicate',
  requireAuth,
  requirePermission('measurements', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const targetRoomCategory =
        typeof req.body?.targetRoomCategory === 'string'
          ? req.body.targetRoomCategory
          : undefined;
      const duplicated = await duplicateWindowMeasurement(req.employee!, id, targetRoomCategory);
      res.status(201).json({ window: duplicated });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Duplicate failed.' });
    }
  }
);

erpRouter.patch(
  '/windows/:id',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid window ID.' });
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const imageFields = [
        body.frontClothImageUrl,
        body.backClothImageUrl,
        body.cloth1ImageUrl,
        body.cloth2ImageUrl,
        body.cloth3ImageUrl,
      ];
      if (imageFields.some((img) => img !== undefined && !isValidImageInput(img))) {
        return res.status(400).json({ error: 'Invalid cloth image format.' });
      }
      if (body.hasCustomDetails !== undefined && typeof body.hasCustomDetails !== 'boolean') {
        return res.status(400).json({ error: 'Invalid custom details flag.' });
      }

      const catIdKeys = [
        'pipeCatalogueItemId',
        'bracketCatalogueItemId',
        'endCapCatalogueItemId',
        'frontClothCatalogueItemId',
        'backClothCatalogueItemId',
        'cloth1CatalogueItemId',
        'cloth2CatalogueItemId',
        'cloth3CatalogueItemId',
      ] as const;
      const parsedCatIds: Record<string, number | null | undefined> = {};
      for (const key of catIdKeys) {
        const resId = parseOptionalCatalogueId(body[key]);
        if (!resId.ok) {
          return res.status(400).json({ error: `Invalid ${key}.` });
        }
        if (resId.value !== undefined) parsedCatIds[key] = resId.value;
      }

      const otherMaterialsParsed = parseOtherMaterialsInput(body.otherMaterialsJson);
      if (!otherMaterialsParsed.ok) {
        return res.status(400).json({ error: 'Invalid other materials list.' });
      }

      const safeUpdates: Record<string, unknown> = {
        ...parsedCatIds,
      };
      const passThroughKeys = [
        'roomCategory',
        'windowCode',
        'curtainType',
        'mountType',
        'hasCustomDetails',
        'width',
        'height',
        'unit',
        'pipeExtraInches',
        'pipeName',
        'bracketType',
        'bracketQty',
        'beltRequired',
        'sideHookQty',
        'endCapType',
        'endCapQty',
        'frontCloth',
        'frontClothImageUrl',
        'backCloth',
        'backClothImageUrl',
        'cloth1',
        'cloth1ImageUrl',
        'cloth2',
        'cloth2ImageUrl',
        'cloth3',
        'cloth3ImageUrl',
        'notes',
      ] as const;
      for (const k of passThroughKeys) {
        if (body[k] !== undefined) safeUpdates[k] = body[k];
      }
      if (otherMaterialsParsed.value !== undefined) {
        safeUpdates.otherMaterialsJson = otherMaterialsParsed.value;
      }
      if (body.hardwareConfigJson !== undefined) {
        safeUpdates.hardwareConfigJson = parseWindowHardwareConfig(body.hardwareConfigJson);
      }

      const windowRow = await updateWindowMeasurement(id, safeUpdates);
      res.json({ window: windowRow });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update window.' });
    }
  }
);

erpRouter.delete(
  '/windows/:id',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const result = await deleteWindowMeasurement(req.employee!, id);
      res.json(result);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete window.' });
    }
  }
);

// Window Photos (loaded on demand when a window opens; max 5 per window)
erpRouter.get('/windows/:windowId/photos', requireAuth, async (req: AuthRequest, res) => {
  const p = req.permissions;
  if (
    !p?.measurements?.canView &&
    !p?.calculations?.canView &&
    !p?.cutting?.canView &&
    !p?.stitching_packing?.canView &&
    !p?.fitting?.canView
  ) {
    return res.status(403).json({ error: 'Access restricted for your designation.' });
  }
  try {
    const windowId = Number(req.params.windowId);
    if (!Number.isInteger(windowId) || windowId <= 0) {
      return res.status(400).json({ error: 'Invalid window ID.' });
    }
    const photos = await listWindowPhotos(windowId);
    res.json({ photos });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load window photos.' });
  }
});

erpRouter.post(
  '/windows/:windowId/photos',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const windowId = Number(req.params.windowId);
      if (!Number.isInteger(windowId) || windowId <= 0) {
        return res.status(400).json({ error: 'Invalid window ID.' });
      }
      const { photoUrl, thumbnailUrl, caption } = req.body || {};
      if (!photoUrl || typeof photoUrl !== 'string' || !isValidImageInput(photoUrl)) {
        return res.status(400).json({ error: 'Please provide a valid photo image.' });
      }
      if (thumbnailUrl !== undefined && !isValidImageInput(thumbnailUrl)) {
        return res.status(400).json({ error: 'Invalid thumbnail image format.' });
      }
      const result = await addWindowPhoto(req.employee!, windowId, {
        photoUrl,
        thumbnailUrl: typeof thumbnailUrl === 'string' ? thumbnailUrl : null,
        caption: typeof caption === 'string' ? caption : null,
      });
      res.status(201).json(result);
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to save window photo.' });
    }
  }
);

erpRouter.patch(
  '/window-photos/:photoId',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const photoId = Number(req.params.photoId);
      if (!Number.isInteger(photoId) || photoId <= 0) {
        return res.status(400).json({ error: 'Invalid photo ID.' });
      }
      const caption = typeof req.body?.caption === 'string' ? req.body.caption : null;
      const photo = await updateWindowPhotoCaption(photoId, caption);
      res.json({ photo });
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to update caption.' });
    }
  }
);

erpRouter.delete(
  '/window-photos/:photoId',
  requireAuth,
  requirePermission('measurements', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const photoId = Number(req.params.photoId);
      if (!Number.isInteger(photoId) || photoId <= 0) {
        return res.status(400).json({ error: 'Invalid photo ID.' });
      }
      const result = await deleteWindowPhoto(req.employee!, photoId);
      res.json(result);
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: error instanceof Error ? error.message : 'Failed to remove photo.' });
    }
  }
);

// Materials & Procurement
erpRouter.get(
  '/orders/:orderId/materials',
  requireAuth,
  requirePermission('materials', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const data = await listOrderMaterialsAndProcurement(orderId);
      res.json(data);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load materials.' });
    }
  }
);

erpRouter.patch(
  '/materials/:reqId/override',
  requireAuth,
  requirePermission('materials', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const reqId = Number(req.params.reqId);
      const { adjustedQty, reason } = req.body || {};
      if (typeof adjustedQty !== 'number' || adjustedQty < 0 || !reason?.trim()) {
        return res.status(400).json({ error: 'Valid adjusted quantity and reason are required.' });
      }
      const updated = await overrideMaterialQuantity(req.employee!, reqId, adjustedQty, reason);
      res.json({ material: updated });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to adjust material.' });
    }
  }
);

erpRouter.patch(
  '/procurement/:procId',
  requireAuth,
  requirePermission('procurement', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const procId = Number(req.params.procId);
      const updated = await updateProcurementItem(procId, req.body || {});
      res.json({ procurementItem: updated });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update procurement.' });
    }
  }
);

// Production (Cutting, Stitching, Packing)
erpRouter.get(
  '/production/:stage',
  requireAuth,
  async (req: AuthRequest, res) => {
    const stage = req.params.stage as 'cutting' | 'stitching' | 'packing';
    if (!['cutting', 'stitching', 'packing'].includes(stage)) {
      return res.status(400).json({ error: 'Invalid production stage.' });
    }
    const permKey = stage === 'cutting' ? 'cutting' : 'stitching_packing';
    if (
      req.employee!.designation !== 'Super Admin / Owner' &&
      !req.permissions?.[permKey]?.canView
    ) {
      return res.status(403).json({ error: 'Access restricted for your designation.' });
    }
    try {
      const ordersQueue = await listProductionStageQueue(stage);
      res.json({ orders: ordersQueue });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load queue.' });
    }
  }
);

erpRouter.put('/production', requireAuth, async (req: AuthRequest, res) => {
  const { stage } = req.body || {};
  if (!['cutting', 'stitching', 'packing'].includes(stage)) {
    return res.status(400).json({ error: 'Invalid production stage.' });
  }
  const permKey = stage === 'cutting' ? 'cutting' : 'stitching_packing';
  if (
    req.employee!.designation !== 'Super Admin / Owner' &&
    !req.permissions?.[permKey]?.canEdit
  ) {
    return res.status(403).json({ error: 'Access restricted for your designation.' });
  }
  try {
    const log = await upsertProductionLog(req.body);
    res.json({ log });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update production.' });
  }
});

// Fitting & Installation
erpRouter.get(
  '/fittings',
  requireAuth,
  requirePermission('fitting', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const queue = await listFittingQueue();
      res.json({
        orders: queue.map((o) => sanitizeOrderForRole(req, o as Record<string, unknown>)),
      });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load fittings.' });
    }
  }
);

erpRouter.put(
  '/fittings',
  requireAuth,
  requirePermission('fitting', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const record = await upsertFittingRecord(req.body || {});
      res.json({ fitting: record });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update fitting.' });
    }
  }
);

// Billing & Payments
erpRouter.get(
  '/orders/:orderId/payments',
  requireAuth,
  requirePermission('billing', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const list = await listOrderPayments(orderId);
      res.json({ payments: list });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load payments.' });
    }
  }
);

erpRouter.post(
  '/orders/:orderId/payments',
  requireAuth,
  async (req: AuthRequest, res) => {
    const canBill =
      req.employee!.designation === 'Super Admin / Owner' ||
      Boolean(req.permissions?.billing.canCreate || req.permissions?.measurements.canEdit);
    if (!canBill) {
      return res.status(403).json({ error: 'Access restricted: Cannot record payments.' });
    }
    try {
      const orderId = Number(req.params.orderId);
      const result = await recordOrderPayment(req.employee!, {
        orderId,
        amountInr: Number(req.body?.amountInr),
        paymentType: req.body?.paymentType || 'installment',
        method: req.body?.method || 'Cash',
        paymentDate: req.body?.paymentDate || new Date().toISOString().slice(0, 10),
        transactionRef: req.body?.transactionRef,
        notes: req.body?.notes,
      });
      res.status(201).json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to record payment.';
      res.status(400).json({ error: message });
    }
  }
);

// Pricing & Profit Financials
erpRouter.get(
  '/pricing-settings',
  requireAuth,
  requirePermission('pricing', 'canView'),
  async (_req, res) => {
    try {
      const settings = await listPricingSettings();
      res.json({ settings });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load pricing.' });
    }
  }
);

erpRouter.put(
  '/pricing-settings',
  requireAuth,
  requirePermission('pricing', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      if (typeof body.itemKey !== 'string' || !body.itemKey.trim()) {
        return res.status(400).json({ error: 'Item key is required.' });
      }
      if (typeof body.displayName !== 'string' || !body.displayName.trim()) {
        return res.status(400).json({ error: 'Display name is required.' });
      }
      const catIdRes = parseOptionalCatalogueId(body.catalogueItemId);
      if (!catIdRes.ok) {
        return res.status(400).json({ error: 'Invalid catalogue item ID.' });
      }
      const setting = await upsertPricingSetting(req.employee!, {
        catalogueItemId: catIdRes.value ?? null,
        category: typeof body.category === 'string' ? body.category : 'other',
        itemKey: body.itemKey,
        displayName: body.displayName,
        unit: typeof body.unit === 'string' ? body.unit : 'per_unit',
        purchaseCostInr:
          body.purchaseCostInr === null || body.purchaseCostInr === undefined || body.purchaseCostInr === ''
            ? null
            : Number(body.purchaseCostInr),
        sellingRateInr:
          body.sellingRateInr === null || body.sellingRateInr === undefined || body.sellingRateInr === ''
            ? null
            : Number(body.sellingRateInr),
        defaultMarginPct:
          body.defaultMarginPct === null || body.defaultMarginPct === undefined || body.defaultMarginPct === ''
            ? null
            : Number(body.defaultMarginPct),
        isConfigured: Boolean(body.isConfigured),
      });
      res.json({ setting });
    } catch (error: unknown) {
      const err = error as Error & { statusCode?: number };
      res.status(err.statusCode || 500).json({ error: err.message || 'Failed to save pricing.' });
    }
  }
);

erpRouter.get(
  '/orders/:orderId/pricing-estimate',
  requireAuth,
  requirePermission('pricing', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const [estimate, diagnostics] = await Promise.all([
        estimateOrderPrice(orderId),
        getOrderEstimateDiagnostics(orderId),
      ]);
      res.json({ estimate, diagnostics });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to estimate price.' });
    }
  }
);

erpRouter.put(
  '/orders/:orderId/pricing',
  requireAuth,
  requirePermission('pricing', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params.orderId);
      const order = await updateOrderPricingBreakdown(req.employee!, orderId, {
        materialCostInr: Number(req.body?.materialCostInr || 0),
        stitchingChargeInr: Number(req.body?.stitchingChargeInr || 0),
        fittingChargeInr: Number(req.body?.fittingChargeInr || 0),
        additionalChargesInr: Number(req.body?.additionalChargesInr || 0),
        discountInr: Number(req.body?.discountInr || 0),
      });
      res.json({ order });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update pricing.' });
    }
  }
);

erpRouter.get(
  '/profit-report',
  requireAuth,
  requirePermission('profit_finance', 'canView'),
  async (_req, res) => {
    try {
      const report = await getProfitAndFinancialReport();
      res.json(report);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load profit report.' });
    }
  }
);

erpRouter.post(
  '/expenses',
  requireAuth,
  requirePermission('profit_finance', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { orderId, category, description, amountInr, expenseDate } = req.body || {};
      if (!category || !description || !amountInr) {
        return res.status(400).json({ error: 'Category, description, and amount are required.' });
      }
      const expense = await createExpenseRecord(req.employee!, {
        orderId: orderId ? Number(orderId) : null,
        category,
        description,
        amountInr: Number(amountInr),
        expenseDate: expenseDate || new Date().toISOString().slice(0, 10),
      });
      res.status(201).json({ expense });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to record expense.' });
    }
  }
);

erpRouter.put(
  '/settings/salary-allocation',
  requireAuth,
  requirePermission('profit_finance', 'canEdit'),
  async (req: AuthRequest, res) => {
    try {
      const method = req.body?.method;
      if (!['none', 'equal_per_order', 'revenue_weighted'].includes(method)) {
        return res.status(400).json({ error: 'Invalid salary allocation method.' });
      }
      await setSalaryAllocationMethod(req.employee!, method);
      res.json({ method });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update setting.' });
    }
  }
);

// Reports
erpRouter.get(
  '/reports/:type',
  requireAuth,
  requirePermission('reports', 'canView'),
  async (req: AuthRequest, res) => {
    try {
      const rows = await generateReportDataset(req.params.type);
      res.json({ rows });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate report.' });
    }
  }
);
