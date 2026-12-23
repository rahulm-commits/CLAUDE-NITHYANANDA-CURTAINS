import { Router } from 'express';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import {
  bulkApplyWindowTemplate,
  createBracketType,
  createCustomerRecord,
  createExpenseRecord,
  createOrderRecord,
  createStickyNote,
  createTaskRecord,
  deleteWindowMeasurement,
  duplicateWindowMeasurement,
  estimateOrderPrice,
  generateReportDataset,
  generateRoomWindows,
  getProfitAndFinancialReport,
  globalSearchRecords,
  listBracketTypes,
  listCalculationProfiles,
  listCustomersAndOrders,
  listFittingQueue,
  listOrderMaterialsAndProcurement,
  listOrderPayments,
  listOrderWindowsWithCalc,
  listPricingSettings,
  listProductionStageQueue,
  listStickyNotes,
  listTasks,
  overrideMaterialQuantity,
  recordOrderPayment,
  setSalaryAllocationMethod,
  syncOrderMaterialsAndSnapshot,
  updateCalculationProfile,
  updateCustomerRecord,
  updateOrderPricingBreakdown,
  updateOrderRecord,
  updateProcurementItem,
  updateStickyNote,
  updateTaskRecord,
  updateWindowMeasurement,
  upsertFittingRecord,
  upsertPricingSetting,
  upsertProductionLog,
} from '../db/workflow-repositories.ts';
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

// Customers & Orders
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
      res.json(data);
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load orders.' });
    }
  }
);

erpRouter.post(
  '/customers',
  requireAuth,
  requirePermission('customers', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { name, primaryPhone, altPhone, address, flatDetails, photoUrl, gpsLat, gpsLng, mapsUrl } =
        req.body || {};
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
        flatDetails,
        photoUrl,
        gpsLat: typeof gpsLat === 'number' ? gpsLat : null,
        gpsLng: typeof gpsLng === 'number' ? gpsLng : null,
        mapsUrl,
      });
      res.status(201).json({ customer });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create customer.' });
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
      const updated = await updateCustomerRecord(req.employee!, id, req.body || {});
      res.json({ customer: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update customer.';
      res.status(message === 'Customer not found.' ? 404 : 500).json({ error: message });
    }
  }
);

erpRouter.post(
  '/orders',
  requireAuth,
  requirePermission('orders', 'canCreate'),
  async (req: AuthRequest, res) => {
    try {
      const { customerId, enquiryDate, siteVisitDate, requirementDate, status, pendingActivity, assignedToId, measurementUnit, clientMutationId } =
        req.body || {};
      if (!customerId || !enquiryDate) {
        return res.status(400).json({ error: 'Customer and enquiry date are required.' });
      }
      if (status && !ORDER_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid order status.' });
      }
      const order = await createOrderRecord(req.employee!, {
        customerId: Number(customerId),
        enquiryDate,
        siteVisitDate,
        requirementDate,
        status,
        pendingActivity,
        assignedToId: assignedToId ? Number(assignedToId) : null,
        measurementUnit,
        clientMutationId,
      });
      res.status(201).json({ order });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create order.' });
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
      res.json({ order: updated });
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
      const { rooms } = req.body || {};
      if (!Array.isArray(rooms)) {
        return res.status(400).json({ error: 'Rooms list is required.' });
      }
      const created = await generateRoomWindows(req.employee!, orderId, rooms);
      res.status(201).json({ windows: created });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate windows.' });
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
      const summary = await syncOrderMaterialsAndSnapshot(orderId, true);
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
      const imageFields = [
        req.body?.frontClothImageUrl,
        req.body?.backClothImageUrl,
        req.body?.cloth1ImageUrl,
        req.body?.cloth2ImageUrl,
        req.body?.cloth3ImageUrl,
      ];
      if (imageFields.some((img) => img !== undefined && !isValidImageInput(img))) {
        return res.status(400).json({ error: 'Invalid cloth image format.' });
      }
      const windowRow = await updateWindowMeasurement(id, req.body || {});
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
  async (_req: AuthRequest, res) => {
    try {
      const queue = await listFittingQueue();
      res.json({ orders: queue });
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
      const setting = await upsertPricingSetting(req.employee!, req.body || {});
      res.json({ setting });
    } catch (error: unknown) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to save pricing.' });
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
      const estimate = await estimateOrderPrice(orderId);
      res.json({ estimate });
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
