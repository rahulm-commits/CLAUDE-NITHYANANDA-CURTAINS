import { and, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.ts';
import {
  appSettings,
  bracketTypes,
  calculationProfiles,
  customerHomes,
  customers,
  employees,
  fittingRecords,
  idCounters,
  materialCatalogue,
  materialRequirements,
  orderExpenses,
  orders,
  payments,
  pricingSettings,
  procurementItems,
  productionLogs,
  ringRunnerPresets,
  stickyNotes,
  tasks,
  windowPhotos,
  windows,
} from './schema.ts';
import { ensureDefaultsSeeded, recordAuditLog, type EmployeeRecord } from './repositories.ts';
import {
  calculateOrderMaterials,
  calculateWindowMaterials,
  convertMeasurement,
  round2,
  toInches,
  type CalculationProfileConfig,
} from '../shared/calculation-engine.ts';
import {
  isValidCatalogueCategory,
  isValidCatalogueUnit,
  mapCatalogueCategoryToPricingCategory,
  normalizeCatalogueName,
} from '../shared/catalogue.ts';
import {
  BUILT_IN_CURTAIN_TYPE_META,
  findOverlappingPresetPairs,
  isBuiltInCurtainType,
  isValidLayerHeading,
  MAX_WINDOW_PHOTOS,
  normalizeCurtainName,
  normalizePleatStyle,
  parseWindowHardwareConfig,
  type DefaultOrderOptions,
  type HardwareLayerConfig,
  type MeasurementUnitValue,
  type MountTypeValue,
  type RingRunnerPreset,
  type WindowHardwareConfig,
} from '../shared/curtain-config.ts';
import {
  extractPhoneSearchDigits,
  normalizeNameForMatch,
  validateAndNormalizePhone,
} from '../shared/phone.ts';
import { CURTAIN_TYPES } from '../shared/rbac.ts';
import {
  allocateMonthlySalariesToOrders,
  calculateNetOrderTotal,
  computeOrderPricingEstimate,
  type PricingSettingInput,
  type SalaryAllocationMethod,
} from '../shared/pricing-engine.ts';

// ---------------------------------------------------------------------------
// 1. CUSTOMERS, HOMES & ORDERS
// ---------------------------------------------------------------------------
function makeHttpError(message: string, statusCode: number, extra?: Record<string, unknown>): Error {
  const err = new Error(message) as Error & { statusCode?: number; extra?: Record<string, unknown> };
  err.statusCode = statusCode;
  if (extra) err.extra = extra;
  return err;
}

const CUSTOMER_CODE_PREFIX = 'NC-CUST-';
let customerCodeMutex: Promise<unknown> = Promise.resolve();

function parseCustomerCodeNumber(code: string | null | undefined): number {
  if (!code || !code.startsWith(CUSTOMER_CODE_PREFIX)) return 0;
  const num = Number.parseInt(code.slice(CUSTOMER_CODE_PREFIX.length), 10);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

async function generateNextCustomerCode(): Promise<string> {
  const run = async (): Promise<string> => {
    // Ensure counter floor is at least the max existing customerCode numeric suffix
    const existingCodes = await db
      .select({ customerCode: customers.customerCode })
      .from(customers);
    let maxExisting = 0;
    for (const row of existingCodes) {
      const n = parseCustomerCodeNumber(row.customerCode);
      if (n > maxExisting) maxExisting = n;
    }

    if (isSqlConfigured) {
      await db
        .insert(idCounters)
        .values({ counterKey: 'customer', nextValue: maxExisting, updatedAt: new Date() })
        .onConflictDoNothing({ target: idCounters.counterKey });

      const result = await db.execute(sql`
        UPDATE id_counters
        SET next_value = GREATEST(next_value, ${maxExisting}) + 1,
            updated_at = NOW()
        WHERE counter_key = 'customer'
        RETURNING next_value
      `);
      const row = (result.rows?.[0] || {}) as { next_value?: number };
      const nextNum = Number(row.next_value || maxExisting + 1);
      return `${CUSTOMER_CODE_PREFIX}${String(nextNum).padStart(4, '0')}`;
    }

    // Mock DB (single-process, serialized via customerCodeMutex)
    const rows = await db
      .select()
      .from(idCounters)
      .where(eq(idCounters.counterKey, 'customer'))
      .limit(1);
    const currentVal = rows[0] ? Number(rows[0].nextValue || 0) : 0;
    const nextNum = Math.max(currentVal, maxExisting) + 1;
    if (rows[0]) {
      await db
        .update(idCounters)
        .set({ nextValue: nextNum, updatedAt: new Date() })
        .where(eq(idCounters.counterKey, 'customer'));
    } else {
      await db.insert(idCounters).values({
        counterKey: 'customer',
        nextValue: nextNum,
        updatedAt: new Date(),
      });
    }
    return `${CUSTOMER_CODE_PREFIX}${String(nextNum).padStart(4, '0')}`;
  };

  const nextPromise = customerCodeMutex.then(run, run);
  customerCodeMutex = nextPromise.catch(() => {});
  return nextPromise;
}

function getNextDefaultHomeTag(existingHomes: Array<{ tag: string }>): string {
  let maxNum = 0;
  for (const h of existingHomes) {
    const m = /^home\s+(\d+)$/i.exec(h.tag.trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `Home ${Math.max(maxNum, existingHomes.length) + 1}`;
}

async function computePossibleDuplicates() {
  const allCustomers = await db.select().from(customers).orderBy(customers.id);
  const active = allCustomers.filter((c) => c.isActive !== false);
  const groups = new Map<string, typeof active>();
  for (const c of active) {
    const phoneCheck = validateAndNormalizePhone(c.primaryPhone, { required: true });
    if (!phoneCheck.ok || !phoneCheck.value) continue;
    const list = groups.get(phoneCheck.value) || [];
    list.push(c);
    groups.set(phoneCheck.value, list);
  }
  const possibleDuplicates: Array<{
    phone: string;
    customers: Array<{
      id: number;
      customerCode: string | null;
      name: string;
      primaryPhone: string;
    }>;
  }> = [];
  for (const [phone, list] of groups.entries()) {
    if (list.length > 1) {
      possibleDuplicates.push({
        phone,
        customers: list.map((c) => ({
          id: c.id,
          customerCode: c.customerCode,
          name: c.name,
          primaryPhone: c.primaryPhone,
        })),
      });
    }
  }
  return possibleDuplicates;
}

/**
 * Safe, idempotent migration for existing customer rows:
 *  - Normalizes valid phones to +91XXXXXXXXXX; flags invalid ones with phoneNeedsCorrection=true
 *  - Assigns permanent NC-CUST-XXXX customerCode if missing
 *  - Creates 'Home 1' from existing customer address if missing
 *  - Links orders with null homeId to the customer's first home & populates snapshots
 *  - Auto-merges ONLY active duplicates with the SAME valid phone AND SAME normalized name
 */
export async function ensureCustomersMigrated(): Promise<void> {
  const allCustomers = await db.select().from(customers).orderBy(customers.id);
  const activeCustomers = allCustomers.filter((c) => c.isActive !== false);
  if (activeCustomers.length === 0) return;

  const allHomes = await db.select().from(customerHomes).orderBy(customerHomes.id);
  const homesByCust = new Map<number, typeof allHomes>();
  for (const h of allHomes) {
    const list = homesByCust.get(h.customerId) || [];
    list.push(h);
    homesByCust.set(h.customerId, list);
  }

  // 1. Normalize phones, assign customerCode, ensure Home 1
  for (const c of activeCustomers) {
    const pRes = validateAndNormalizePhone(c.primaryPhone, { required: true });
    const aRes = validateAndNormalizePhone(c.altPhone, { required: false });
    const nextPrimary = pRes.ok && pRes.value ? pRes.value : c.primaryPhone;
    const nextAlt = aRes.ok ? aRes.value : c.altPhone;
    const nextNeedsCorrection = !pRes.ok || Boolean(c.altPhone?.trim() && !aRes.ok);

    let nextCode = c.customerCode || null;
    if (!nextCode) {
      nextCode = await generateNextCustomerCode();
    }

    if (
      nextCode !== c.customerCode ||
      nextPrimary !== c.primaryPhone ||
      nextAlt !== c.altPhone ||
      nextNeedsCorrection !== Boolean(c.phoneNeedsCorrection)
    ) {
      await db
        .update(customers)
        .set({
          customerCode: nextCode,
          primaryPhone: nextPrimary,
          altPhone: nextAlt,
          phoneNeedsCorrection: nextNeedsCorrection,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, c.id));
      c.customerCode = nextCode;
      c.primaryPhone = nextPrimary;
      c.altPhone = nextAlt;
      c.phoneNeedsCorrection = nextNeedsCorrection;
    }

    let custHomes = homesByCust.get(c.id) || [];
    if (custHomes.length === 0) {
      const [createdHome] = await db
        .insert(customerHomes)
        .values({
          customerId: c.id,
          tag: 'Home 1',
          address: c.address || '',
          flatDetails: c.flatDetails || null,
          gpsLat: c.gpsLat ?? null,
          gpsLng: c.gpsLng ?? null,
          mapsUrl: c.mapsUrl || null,
          photoUrl: c.photoUrl || null,
          isActive: true,
          createdById: c.createdById ?? null,
        })
        .returning();
      custHomes = [createdHome];
      homesByCust.set(c.id, custHomes);
    }

    // Link any unlinked orders to first home and snapshot address if missing
    const custOrders = await db.select().from(orders).where(eq(orders.customerId, c.id));
    const defaultHome = custHomes[0];
    for (const o of custOrders) {
      if (!o.homeId || !o.homeAddressSnapshot) {
        const homeForOrder =
          (o.homeId ? custHomes.find((h) => h.id === o.homeId) : null) || defaultHome;
        if (homeForOrder) {
          await db
            .update(orders)
            .set({
              homeId: o.homeId || homeForOrder.id,
              homeTagSnapshot: o.homeTagSnapshot || homeForOrder.tag,
              homeAddressSnapshot: o.homeAddressSnapshot || homeForOrder.address,
              homeLandmarkSnapshot: o.homeLandmarkSnapshot ?? homeForOrder.landmark ?? null,
              homeFlatDetailsSnapshot: o.homeFlatDetailsSnapshot ?? homeForOrder.flatDetails ?? null,
              homeGpsLatSnapshot: o.homeGpsLatSnapshot ?? homeForOrder.gpsLat ?? null,
              homeGpsLngSnapshot: o.homeGpsLngSnapshot ?? homeForOrder.gpsLng ?? null,
              homeMapsUrlSnapshot: o.homeMapsUrlSnapshot ?? homeForOrder.mapsUrl ?? null,
            })
            .where(eq(orders.id, o.id));
        }
      }
    }
  }

  // 2. Auto-merge exact duplicates (same VALID normalized phone AND same normalized name)
  const exactGroups = new Map<string, typeof activeCustomers>();
  for (const c of activeCustomers) {
    const pRes = validateAndNormalizePhone(c.primaryPhone, { required: true });
    if (!pRes.ok || !pRes.value) continue;
    const key = `${pRes.value}::${normalizeNameForMatch(c.name)}`;
    const list = exactGroups.get(key) || [];
    list.push(c);
    exactGroups.set(key, list);
  }

  for (const group of exactGroups.values()) {
    if (group.length < 2) continue;
    const [keeper, ...dups] = group; // sorted by id ascending
    const keeperHomes = [...(homesByCust.get(keeper.id) || [])];
    for (const dup of dups) {
      const dupHomes = homesByCust.get(dup.id) || [];
      for (const dh of dupHomes) {
        const tagCollides = keeperHomes.some(
          (kh) => kh.tag.trim().toLowerCase() === dh.tag.trim().toLowerCase()
        );
        const nextTag = tagCollides ? getNextDefaultHomeTag(keeperHomes) : dh.tag;
        await db
          .update(customerHomes)
          .set({ customerId: keeper.id, tag: nextTag, updatedAt: new Date() })
          .where(eq(customerHomes.id, dh.id));
        keeperHomes.push({ ...dh, customerId: keeper.id, tag: nextTag });
        if (tagCollides) {
          await db
            .update(orders)
            .set({ homeTagSnapshot: nextTag })
            .where(eq(orders.homeId, dh.id));
        }
      }
      await db.update(orders).set({ customerId: keeper.id }).where(eq(orders.customerId, dup.id));
      await db
        .update(stickyNotes)
        .set({ customerId: keeper.id })
        .where(eq(stickyNotes.customerId, dup.id));
      await db.update(tasks).set({ customerId: keeper.id }).where(eq(tasks.customerId, dup.id));
      await db
        .update(customers)
        .set({ isActive: false, mergedIntoId: keeper.id, updatedAt: new Date() })
        .where(eq(customers.id, dup.id));
      await recordAuditLog({
        employeeId: null,
        entityType: 'customer',
        entityId: String(keeper.id),
        action: 'auto_merge',
        summary: `Auto-merged duplicate customer #${dup.id} (${dup.customerCode || dup.name}) into #${keeper.id} (${keeper.customerCode || keeper.name})`,
        beforeJson: { mergedCustomerId: dup.id, mergedCustomerCode: dup.customerCode },
        afterJson: { keeperCustomerId: keeper.id, keeperCustomerCode: keeper.customerCode },
      });
    }
  }
}

function enrichCustomerRow(
  c: typeof customers.$inferSelect,
  custHomes: Array<typeof customerHomes.$inferSelect>,
  orderCountMap: Map<number, number>,
  homeOrderCountMap: Map<number, number>
) {
  return {
    ...c,
    customerCode: c.customerCode || `${CUSTOMER_CODE_PREFIX}${String(c.id).padStart(4, '0')}`,
    phoneNeedsCorrection: Boolean(c.phoneNeedsCorrection),
    homes: custHomes.map((h) => ({
      ...h,
      orderCount: homeOrderCountMap.get(h.id) || 0,
    })),
    homeCount: custHomes.filter((h) => h.isActive !== false).length,
    totalHomeCount: custHomes.length,
    orderCount: orderCountMap.get(c.id) || 0,
  };
}

function matchesCustomerSearch(
  c: {
    customerCode: string | null;
    name: string;
    primaryPhone: string;
    altPhone: string | null;
    address: string;
  },
  homes: Array<{ tag: string; address: string; landmark: string | null }>,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const qDigits = extractPhoneSearchDigits(q);
  const pDigits = extractPhoneSearchDigits(c.primaryPhone);
  const aDigits = extractPhoneSearchDigits(c.altPhone || '');
  return (
    (c.customerCode || '').toLowerCase().includes(q) ||
    c.name.toLowerCase().includes(q) ||
    c.primaryPhone.toLowerCase().includes(q) ||
    (c.altPhone || '').toLowerCase().includes(q) ||
    c.address.toLowerCase().includes(q) ||
    (qDigits.length >= 3 && (pDigits.includes(qDigits) || aDigits.includes(qDigits))) ||
    homes.some(
      (h) =>
        h.tag.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        (h.landmark || '').toLowerCase().includes(q)
    )
  );
}

export async function listCustomersWithHomes(search?: string) {
  await ensureCustomersMigrated();
  const allCustomers = await db.select().from(customers).orderBy(desc(customers.createdAt));
  const activeCustomers = allCustomers.filter((c) => c.isActive !== false);
  const allHomes = await db.select().from(customerHomes).orderBy(customerHomes.id);
  const allOrders = await db
    .select({ id: orders.id, customerId: orders.customerId, homeId: orders.homeId })
    .from(orders);

  const homesByCust = new Map<number, typeof allHomes>();
  for (const h of allHomes) {
    const list = homesByCust.get(h.customerId) || [];
    list.push(h);
    homesByCust.set(h.customerId, list);
  }
  const orderCountMap = new Map<number, number>();
  const homeOrderCountMap = new Map<number, number>();
  for (const o of allOrders) {
    orderCountMap.set(o.customerId, (orderCountMap.get(o.customerId) || 0) + 1);
    if (o.homeId) {
      homeOrderCountMap.set(o.homeId, (homeOrderCountMap.get(o.homeId) || 0) + 1);
    }
  }

  let enriched = activeCustomers.map((c) =>
    enrichCustomerRow(c, homesByCust.get(c.id) || [], orderCountMap, homeOrderCountMap)
  );

  if (search?.trim()) {
    enriched = enriched.filter((c) => matchesCustomerSearch(c, c.homes, search));
  }

  const possibleDuplicates = await computePossibleDuplicates();
  return { customers: enriched, possibleDuplicates };
}

export async function getCustomerDetail(customerId: number) {
  await ensureCustomersMigrated();
  const [cust] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
  if (!cust || cust.isActive === false) return null;

  const custHomes = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.customerId, customerId))
    .orderBy(customerHomes.id);

  const custOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.customerId, customerId))
    .orderBy(desc(orders.createdAt));

  const windowRows = await db.select({ orderId: windows.orderId }).from(windows);
  const windowCountMap = new Map<number, number>();
  for (const w of windowRows) {
    windowCountMap.set(w.orderId, (windowCountMap.get(w.orderId) || 0) + 1);
  }

  const homeMap = new Map(custHomes.map((h) => [h.id, h]));
  const homeOrderCountMap = new Map<number, number>();
  for (const o of custOrders) {
    if (o.homeId) {
      homeOrderCountMap.set(o.homeId, (homeOrderCountMap.get(o.homeId) || 0) + 1);
    }
  }

  const orderCountMap = new Map<number, number>([[customerId, custOrders.length]]);
  const enrichedCustomer = enrichCustomerRow(cust, custHomes, orderCountMap, homeOrderCountMap);

  const enrichedOrders = custOrders.map((o) => {
    const h = o.homeId ? homeMap.get(o.homeId) : custHomes[0];
    return {
      ...o,
      customerCode: enrichedCustomer.customerCode,
      customerName: cust.name,
      customerPhone: cust.primaryPhone,
      customerAltPhone: cust.altPhone,
      customerPhoneNeedsCorrection: Boolean(cust.phoneNeedsCorrection),
      homeTag: o.homeTagSnapshot || h?.tag || 'Home 1',
      homeAddress: o.homeAddressSnapshot || h?.address || cust.address,
      homeLandmark: o.homeLandmarkSnapshot ?? h?.landmark ?? null,
      homeFlatDetails: o.homeFlatDetailsSnapshot ?? h?.flatDetails ?? cust.flatDetails ?? null,
      homeGpsLat: o.homeGpsLatSnapshot ?? h?.gpsLat ?? cust.gpsLat ?? null,
      homeGpsLng: o.homeGpsLngSnapshot ?? h?.gpsLng ?? cust.gpsLng ?? null,
      homeMapsUrl: o.homeMapsUrlSnapshot ?? h?.mapsUrl ?? cust.mapsUrl ?? null,
      windowCount: windowCountMap.get(o.id) || 0,
    };
  });

  return { customer: enrichedCustomer, homes: enrichedCustomer.homes, orders: enrichedOrders };
}

export async function listCustomersAndOrders(filters?: {
  search?: string;
  status?: string;
  employeeId?: number;
  dateFrom?: string;
  dateTo?: string;
}) {
  try {
    await ensureCustomersMigrated();
    const { customers: customerRows, possibleDuplicates } = await listCustomersWithHomes();
    const allHomes = await db.select().from(customerHomes);
    const homeMap = new Map(allHomes.map((h) => [h.id, h]));

    const orderRows = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        customerId: orders.customerId,
        homeId: orders.homeId,
        homeTagSnapshot: orders.homeTagSnapshot,
        homeAddressSnapshot: orders.homeAddressSnapshot,
        homeLandmarkSnapshot: orders.homeLandmarkSnapshot,
        homeFlatDetailsSnapshot: orders.homeFlatDetailsSnapshot,
        homeGpsLatSnapshot: orders.homeGpsLatSnapshot,
        homeGpsLngSnapshot: orders.homeGpsLngSnapshot,
        homeMapsUrlSnapshot: orders.homeMapsUrlSnapshot,
        enquiryDate: orders.enquiryDate,
        siteVisitDate: orders.siteVisitDate,
        requirementDate: orders.requirementDate,
        status: orders.status,
        pendingActivity: orders.pendingActivity,
        assignedToId: orders.assignedToId,
        measurementUnit: orders.measurementUnit,
        commonCurtainType: orders.commonCurtainType,
        commonMountType: orders.commonMountType,
        materialCostInr: orders.materialCostInr,
        stitchingChargeInr: orders.stitchingChargeInr,
        fittingChargeInr: orders.fittingChargeInr,
        additionalChargesInr: orders.additionalChargesInr,
        discountInr: orders.discountInr,
        advanceTotalInr: orders.advanceTotalInr,
        totalPaidInr: orders.totalPaidInr,
        totalOrderValueInr: orders.totalOrderValueInr,
        calcSnapshotJson: orders.calcSnapshotJson,
        createdAt: orders.createdAt,
        updatedAt: orders.updatedAt,
        customerCode: customers.customerCode,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
        customerAltPhone: customers.altPhone,
        customerNotes: customers.notes,
        customerPhoneNeedsCorrection: customers.phoneNeedsCorrection,
        customerAddress: customers.address,
        customerFlatDetails: customers.flatDetails,
        customerPhotoUrl: customers.photoUrl,
        customerGpsLat: customers.gpsLat,
        customerGpsLng: customers.gpsLng,
        customerMapsUrl: customers.mapsUrl,
        assignedEmployeeName: employees.name,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .leftJoin(employees, eq(orders.assignedToId, employees.id))
      .orderBy(desc(orders.createdAt));

    const windowRows = await db.select({ orderId: windows.orderId }).from(windows);
    const windowCountMap = new Map<number, number>();
    for (const w of windowRows) {
      windowCountMap.set(w.orderId, (windowCountMap.get(w.orderId) || 0) + 1);
    }

    let enrichedOrders = orderRows.map((o) => {
      const h = o.homeId ? homeMap.get(o.homeId) : undefined;
      const homeTag = o.homeTagSnapshot || h?.tag || 'Home 1';
      const homeAddress = o.homeAddressSnapshot || h?.address || o.customerAddress;
      const homeLandmark = o.homeLandmarkSnapshot ?? h?.landmark ?? null;
      const homeFlatDetails = o.homeFlatDetailsSnapshot ?? h?.flatDetails ?? o.customerFlatDetails;
      const homeGpsLat = o.homeGpsLatSnapshot ?? h?.gpsLat ?? o.customerGpsLat;
      const homeGpsLng = o.homeGpsLngSnapshot ?? h?.gpsLng ?? o.customerGpsLng;
      const homeMapsUrl = o.homeMapsUrlSnapshot ?? h?.mapsUrl ?? o.customerMapsUrl;
      const homePhotoUrl = h?.photoUrl || o.customerPhotoUrl;
      return {
        ...o,
        customerCode: o.customerCode || `${CUSTOMER_CODE_PREFIX}${String(o.customerId).padStart(4, '0')}`,
        customerPhoneNeedsCorrection: Boolean(o.customerPhoneNeedsCorrection),
        homeTag,
        homeAddress,
        homeLandmark,
        homeFlatDetails,
        homeGpsLat,
        homeGpsLng,
        homeMapsUrl,
        homePhotoUrl,
        customerAddress: homeAddress,
        customerFlatDetails: homeFlatDetails,
        customerGpsLat: homeGpsLat,
        customerGpsLng: homeGpsLng,
        customerMapsUrl: homeMapsUrl,
        customerPhotoUrl: homePhotoUrl,
        windowCount: windowCountMap.get(o.id) || 0,
      };
    });

    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      const qDigits = extractPhoneSearchDigits(q);
      enrichedOrders = enrichedOrders.filter((o) => {
        const pDigits = extractPhoneSearchDigits(o.customerPhone);
        const aDigits = extractPhoneSearchDigits(o.customerAltPhone || '');
        return (
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerCode.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          (o.customerAltPhone || '').toLowerCase().includes(q) ||
          (qDigits.length >= 3 && (pDigits.includes(qDigits) || aDigits.includes(qDigits))) ||
          o.homeTag.toLowerCase().includes(q) ||
          o.homeAddress.toLowerCase().includes(q) ||
          (o.homeLandmark || '').toLowerCase().includes(q)
        );
      });
    }
    if (filters?.status && filters.status !== 'all') {
      if (filters.status === 'ongoing') {
        enrichedOrders = enrichedOrders.filter(
          (o) => o.status !== 'completed' && o.status !== 'cancelled'
        );
      } else {
        enrichedOrders = enrichedOrders.filter((o) => o.status === filters.status);
      }
    }
    if (filters?.employeeId) {
      enrichedOrders = enrichedOrders.filter((o) => o.assignedToId === filters.employeeId);
    }
    if (filters?.dateFrom) {
      enrichedOrders = enrichedOrders.filter((o) => o.enquiryDate >= filters.dateFrom!);
    }
    if (filters?.dateTo) {
      enrichedOrders = enrichedOrders.filter((o) => o.enquiryDate <= filters.dateTo!);
    }

    return { customers: customerRows, orders: enrichedOrders, possibleDuplicates };
  } catch (error) {
    console.error('Failed listing customers and orders:', error);
    throw new Error('Unable to load customers and orders.', { cause: error });
  }
}

async function findActiveCustomerByNormalizedPhone(
  normalizedPhone: string,
  excludeCustomerId?: number
) {
  const all = await db.select().from(customers).orderBy(customers.id);
  const found = all.find((c) => {
    if (c.isActive === false) return false;
    if (excludeCustomerId && c.id === excludeCustomerId) return false;
    const pRes = validateAndNormalizePhone(c.primaryPhone, { required: true });
    return pRes.ok && pRes.value === normalizedPhone;
  });
  if (!found) return null;
  const homes = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.customerId, found.id))
    .orderBy(customerHomes.id);
  return {
    ...found,
    customerCode: found.customerCode || `${CUSTOMER_CODE_PREFIX}${String(found.id).padStart(4, '0')}`,
    homes,
    homeCount: homes.filter((h) => h.isActive !== false).length,
  };
}

export async function createCustomerRecord(
  actor: EmployeeRecord,
  input: {
    name: string;
    primaryPhone: string;
    altPhone?: string | null;
    address: string;
    landmark?: string | null;
    homeTag?: string | null;
    homeNotes?: string | null;
    flatDetails?: string | null;
    notes?: string | null;
    photoUrl?: string | null;
    gpsLat?: number | null;
    gpsLng?: number | null;
    mapsUrl?: string | null;
  }
) {
  try {
    await ensureCustomersMigrated();

    const phoneRes = validateAndNormalizePhone(input.primaryPhone, { required: true });
    if (!phoneRes.ok || !phoneRes.value) {
      throw makeHttpError(phoneRes.ok ? 'Enter a 10-digit phone number' : phoneRes.error, 400);
    }
    const altRes = validateAndNormalizePhone(input.altPhone, { required: false });
    if (!altRes.ok) {
      throw makeHttpError(altRes.error, 400);
    }

    const existingDup = await findActiveCustomerByNormalizedPhone(phoneRes.value);
    if (existingDup) {
      throw makeHttpError(
        `A customer with this phone number already exists (${existingDup.name}, ${existingDup.customerCode}).`,
        409,
        { duplicateCustomer: existingDup }
      );
    }

    const customerCode = await generateNextCustomerCode();
    const mapsUrl =
      input.mapsUrl?.trim() ||
      (typeof input.gpsLat === 'number' && typeof input.gpsLng === 'number'
        ? `https://www.google.com/maps?q=${input.gpsLat},${input.gpsLng}`
        : null);

    const [created] = await db
      .insert(customers)
      .values({
        customerCode,
        name: input.name.trim(),
        primaryPhone: phoneRes.value,
        altPhone: altRes.value,
        address: input.address.trim(),
        flatDetails: input.flatDetails?.trim() || null,
        notes: input.notes?.trim() || null,
        photoUrl: input.photoUrl || null,
        gpsLat: typeof input.gpsLat === 'number' ? input.gpsLat : null,
        gpsLng: typeof input.gpsLng === 'number' ? input.gpsLng : null,
        mapsUrl,
        phoneNeedsCorrection: false,
        isActive: true,
        createdById: actor.id,
      })
      .returning();

    const [firstHome] = await db
      .insert(customerHomes)
      .values({
        customerId: created.id,
        tag: input.homeTag?.trim() || 'Home 1',
        address: input.address.trim(),
        landmark: input.landmark?.trim() || null,
        flatDetails: input.flatDetails?.trim() || null,
        gpsLat: typeof input.gpsLat === 'number' ? input.gpsLat : null,
        gpsLng: typeof input.gpsLng === 'number' ? input.gpsLng : null,
        mapsUrl,
        photoUrl: input.photoUrl || null,
        notes: input.homeNotes?.trim() || null,
        isActive: true,
        createdById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'customer',
      entityId: String(created.id),
      action: 'create',
      summary: `Registered customer ${created.customerCode} ${created.name} (${created.primaryPhone})`,
      afterJson: {
        customerCode: created.customerCode,
        name: created.name,
        primaryPhone: created.primaryPhone,
        homeTag: firstHome.tag,
      },
    });

    return {
      ...created,
      homes: [{ ...firstHome, orderCount: 0 }],
      homeCount: 1,
      totalHomeCount: 1,
      orderCount: 0,
      defaultHomeId: firstHome.id,
    };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error;
    console.error('Failed creating customer:', error);
    throw new Error('Unable to register customer.', { cause: error });
  }
}

export async function updateCustomerRecord(
  actor: EmployeeRecord,
  customerId: number,
  updates: Partial<{
    name: string;
    primaryPhone: string;
    altPhone: string | null;
    notes: string | null;
    address: string;
    flatDetails: string | null;
    photoUrl: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    mapsUrl: string | null;
  }>
) {
  try {
    await ensureCustomersMigrated();
    const [existing] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    if (!existing || existing.isActive === false) {
      throw makeHttpError('Customer not found.', 404);
    }

    const patch: Partial<typeof customers.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (updates.name !== undefined) {
      const nextName = String(updates.name).trim();
      if (!nextName) throw makeHttpError('Customer name is required.', 400);
      patch.name = nextName;
    }

    let finalPrimary = existing.primaryPhone;
    if (updates.primaryPhone !== undefined) {
      const phoneRes = validateAndNormalizePhone(updates.primaryPhone, { required: true });
      if (!phoneRes.ok || !phoneRes.value) {
        throw makeHttpError(phoneRes.ok ? 'Enter a 10-digit phone number' : phoneRes.error, 400);
      }
      const dup = await findActiveCustomerByNormalizedPhone(phoneRes.value, customerId);
      if (dup) {
        throw makeHttpError(
          `Another customer already uses this phone number (${dup.name}, ${dup.customerCode}).`,
          409,
          { duplicateCustomer: dup }
        );
      }
      patch.primaryPhone = phoneRes.value;
      finalPrimary = phoneRes.value;
    }

    let finalAlt = existing.altPhone;
    if (updates.altPhone !== undefined) {
      const altRes = validateAndNormalizePhone(updates.altPhone, { required: false });
      if (!altRes.ok) {
        throw makeHttpError(altRes.error, 400);
      }
      patch.altPhone = altRes.value;
      finalAlt = altRes.value;
    }

    if (updates.notes !== undefined) {
      patch.notes = updates.notes === null ? null : String(updates.notes).trim() || null;
    }
    if (updates.address !== undefined) {
      const nextAddr = String(updates.address).trim();
      if (nextAddr) patch.address = nextAddr;
    }
    if (updates.flatDetails !== undefined) {
      patch.flatDetails = updates.flatDetails === null ? null : String(updates.flatDetails).trim() || null;
    }
    if (updates.photoUrl !== undefined) {
      patch.photoUrl = updates.photoUrl;
    }
    if (updates.gpsLat !== undefined) patch.gpsLat = updates.gpsLat;
    if (updates.gpsLng !== undefined) patch.gpsLng = updates.gpsLng;
    if (updates.mapsUrl !== undefined) patch.mapsUrl = updates.mapsUrl;

    const pCheck = validateAndNormalizePhone(finalPrimary, { required: true });
    const aCheck = validateAndNormalizePhone(finalAlt, { required: false });
    patch.phoneNeedsCorrection = !pCheck.ok || Boolean(finalAlt && !aCheck.ok);

    // Explicitly never modify customerCode
    const [updated] = await db
      .update(customers)
      .set(patch)
      .where(eq(customers.id, customerId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'customer',
      entityId: String(customerId),
      action: 'update',
      summary: `Updated customer ${updated.customerCode || updated.id} ${updated.name}`,
      beforeJson: {
        name: existing.name,
        primaryPhone: existing.primaryPhone,
        altPhone: existing.altPhone,
        notes: existing.notes,
      },
      afterJson: {
        name: updated.name,
        primaryPhone: updated.primaryPhone,
        altPhone: updated.altPhone,
        notes: updated.notes,
      },
    });

    return updated;
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error;
    console.error('Failed updating customer:', error);
    throw new Error('Unable to update customer details.', { cause: error });
  }
}

export async function createCustomerHome(
  actor: EmployeeRecord,
  customerId: number,
  input: {
    tag?: string | null;
    address: string;
    landmark?: string | null;
    flatDetails?: string | null;
    gpsLat?: number | null;
    gpsLng?: number | null;
    mapsUrl?: string | null;
    photoUrl?: string | null;
    notes?: string | null;
  }
) {
  await ensureCustomersMigrated();
  const [cust] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
  if (!cust || cust.isActive === false) {
    throw makeHttpError('Customer not found.', 404);
  }
  const address = String(input.address || '').trim();
  if (!address) {
    throw makeHttpError('Home address is required.', 400);
  }

  const existingHomes = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.customerId, customerId))
    .orderBy(customerHomes.id);

  const tag = input.tag?.trim() || getNextDefaultHomeTag(existingHomes);
  const mapsUrl =
    input.mapsUrl?.trim() ||
    (typeof input.gpsLat === 'number' && typeof input.gpsLng === 'number'
      ? `https://www.google.com/maps?q=${input.gpsLat},${input.gpsLng}`
      : null);

  const [created] = await db
    .insert(customerHomes)
    .values({
      customerId,
      tag,
      address,
      landmark: input.landmark?.trim() || null,
      flatDetails: input.flatDetails?.trim() || null,
      gpsLat: typeof input.gpsLat === 'number' ? input.gpsLat : null,
      gpsLng: typeof input.gpsLng === 'number' ? input.gpsLng : null,
      mapsUrl,
      photoUrl: input.photoUrl || null,
      notes: input.notes?.trim() || null,
      isActive: true,
      createdById: actor.id,
    })
    .returning();

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'customer_home',
    entityId: String(created.id),
    action: 'create',
    summary: `Added home "${created.tag}" for customer ${cust.customerCode || cust.id} (${cust.name})`,
    afterJson: { customerId, tag: created.tag, address: created.address },
  });

  return { ...created, orderCount: 0 };
}

export async function updateCustomerHome(
  actor: EmployeeRecord,
  homeId: number,
  updates: Partial<{
    tag: string;
    address: string;
    landmark: string | null;
    flatDetails: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    mapsUrl: string | null;
    photoUrl: string | null;
    notes: string | null;
    isActive: boolean;
  }>
) {
  const [existing] = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.id, homeId))
    .limit(1);
  if (!existing) {
    throw makeHttpError('Home not found.', 404);
  }

  const patch: Partial<typeof customerHomes.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (updates.tag !== undefined) {
    const nextTag = String(updates.tag).trim();
    if (!nextTag) throw makeHttpError('Home tag cannot be empty.', 400);
    patch.tag = nextTag;
  }
  if (updates.address !== undefined) {
    const nextAddr = String(updates.address).trim();
    if (!nextAddr) throw makeHttpError('Home address cannot be empty.', 400);
    patch.address = nextAddr;
  }
  if (updates.landmark !== undefined) {
    patch.landmark = updates.landmark === null ? null : String(updates.landmark).trim() || null;
  }
  if (updates.flatDetails !== undefined) {
    patch.flatDetails = updates.flatDetails === null ? null : String(updates.flatDetails).trim() || null;
  }
  if (updates.gpsLat !== undefined) patch.gpsLat = updates.gpsLat;
  if (updates.gpsLng !== undefined) patch.gpsLng = updates.gpsLng;
  if (updates.mapsUrl !== undefined) {
    patch.mapsUrl = updates.mapsUrl === null ? null : String(updates.mapsUrl).trim() || null;
  }
  if (updates.photoUrl !== undefined) patch.photoUrl = updates.photoUrl;
  if (updates.notes !== undefined) {
    patch.notes = updates.notes === null ? null : String(updates.notes).trim() || null;
  }
  if (typeof updates.isActive === 'boolean') {
    patch.isActive = updates.isActive;
  }

  const [updated] = await db
    .update(customerHomes)
    .set(patch)
    .where(eq(customerHomes.id, homeId))
    .returning();

  // Propagate updated tag/address ONLY to ongoing orders linked to this home.
  // Completed and cancelled orders keep the address they were completed with.
  const linkedOrders = await db.select().from(orders).where(eq(orders.homeId, homeId));
  for (const o of linkedOrders) {
    if (o.status !== 'completed' && o.status !== 'cancelled') {
      await db
        .update(orders)
        .set({
          homeTagSnapshot: updated.tag,
          homeAddressSnapshot: updated.address,
          homeLandmarkSnapshot: updated.landmark ?? null,
          homeFlatDetailsSnapshot: updated.flatDetails ?? null,
          homeGpsLatSnapshot: updated.gpsLat ?? null,
          homeGpsLngSnapshot: updated.gpsLng ?? null,
          homeMapsUrlSnapshot: updated.mapsUrl ?? null,
        })
        .where(eq(orders.id, o.id));
    }
  }

  // Keep legacy customers.* address fields aligned with the customer's first home
  const custHomes = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.customerId, existing.customerId))
    .orderBy(customerHomes.id);
  if (custHomes[0]?.id === updated.id) {
    await db
      .update(customers)
      .set({
        address: updated.address,
        flatDetails: updated.flatDetails,
        gpsLat: updated.gpsLat,
        gpsLng: updated.gpsLng,
        mapsUrl: updated.mapsUrl,
        photoUrl: updated.photoUrl,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, existing.customerId));
  }

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'customer_home',
    entityId: String(homeId),
    action: 'update',
    summary: `Updated home "${updated.tag}" (customer #${existing.customerId})`,
    beforeJson: {
      tag: existing.tag,
      address: existing.address,
      landmark: existing.landmark,
      isActive: existing.isActive,
    },
    afterJson: {
      tag: updated.tag,
      address: updated.address,
      landmark: updated.landmark,
      isActive: updated.isActive,
    },
  });

  return { ...updated, orderCount: linkedOrders.length };
}

export async function deleteCustomerHome(actor: EmployeeRecord, homeId: number) {
  const [existing] = await db
    .select()
    .from(customerHomes)
    .where(eq(customerHomes.id, homeId))
    .limit(1);
  if (!existing) {
    throw makeHttpError('Home not found.', 404);
  }
  const linkedOrders = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.homeId, homeId));
  if (linkedOrders.length > 0) {
    throw makeHttpError(
      'This home has orders and cannot be deleted. Mark it inactive instead.',
      409
    );
  }
  await db.delete(customerHomes).where(eq(customerHomes.id, homeId));
  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'customer_home',
    entityId: String(homeId),
    action: 'delete',
    summary: `Deleted unused home "${existing.tag}" (customer #${existing.customerId})`,
    beforeJson: { tag: existing.tag, address: existing.address },
  });
  return { deleted: true };
}

async function generateNextOrderNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const [{ total }] = await db.select({ total: count() }).from(orders);
  let seq = Number(total) + 1;
  while (true) {
    const candidate = `NC-${year}-${String(seq).padStart(4, '0')}`;
    const existing = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderNumber, candidate))
      .limit(1);
    if (existing.length === 0) return candidate;
    seq += 1;
  }
}

export async function createOrderRecord(
  actor: EmployeeRecord,
  input: {
    customerId: number;
    homeId?: number | null;
    enquiryDate: string;
    siteVisitDate?: string | null;
    requirementDate?: string | null;
    status?: string;
    pendingActivity?: string;
    assignedToId?: number | null;
    measurementUnit?: string;
    clientMutationId?: string | null;
  }
) {
  try {
    await ensureCustomersMigrated();
    // Idempotency check for offline sync deduplication
    if (input.clientMutationId) {
      const existing = await db
        .select()
        .from(orders)
        .where(eq(orders.clientMutationId, input.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        return existing[0];
      }
    }

    const [cust] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, input.customerId))
      .limit(1);
    if (!cust || cust.isActive === false) {
      throw makeHttpError('Customer not found.', 404);
    }

    const custHomes = await db
      .select()
      .from(customerHomes)
      .where(eq(customerHomes.customerId, input.customerId))
      .orderBy(customerHomes.id);

    let chosenHome = input.homeId
      ? custHomes.find((h) => h.id === Number(input.homeId))
      : custHomes.find((h) => h.isActive !== false) || custHomes[0];

    if (input.homeId && !chosenHome) {
      throw makeHttpError('Selected home does not belong to this customer.', 400);
    }
    if (chosenHome && chosenHome.isActive === false) {
      throw makeHttpError('This home is inactive. Choose an active home or add a new home.', 400);
    }

    const orderNumber = await generateNextOrderNumber();
    const [created] = await db
      .insert(orders)
      .values({
        orderNumber,
        customerId: input.customerId,
        homeId: chosenHome?.id ?? null,
        homeTagSnapshot: chosenHome?.tag ?? 'Home 1',
        homeAddressSnapshot: chosenHome?.address ?? cust.address,
        homeLandmarkSnapshot: chosenHome?.landmark ?? null,
        homeFlatDetailsSnapshot: chosenHome?.flatDetails ?? cust.flatDetails ?? null,
        homeGpsLatSnapshot: chosenHome?.gpsLat ?? cust.gpsLat ?? null,
        homeGpsLngSnapshot: chosenHome?.gpsLng ?? cust.gpsLng ?? null,
        homeMapsUrlSnapshot: chosenHome?.mapsUrl ?? cust.mapsUrl ?? null,
        enquiryDate: input.enquiryDate,
        siteVisitDate: input.siteVisitDate || null,
        requirementDate: input.requirementDate || null,
        status: input.status || 'new_enquiry',
        pendingActivity: input.pendingActivity || 'Schedule site visit',
        assignedToId: input.assignedToId ?? actor.id,
        measurementUnit: input.measurementUnit || 'inches',
        clientMutationId: input.clientMutationId || null,
        createdById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order',
      entityId: String(created.id),
      action: 'create',
      summary: `Created order ${created.orderNumber} for ${cust.customerCode || cust.name} (${chosenHome?.tag || 'Home 1'})`,
      afterJson: {
        orderNumber: created.orderNumber,
        status: created.status,
        homeId: chosenHome?.id ?? null,
        homeTag: chosenHome?.tag ?? null,
      },
    });

    return {
      ...created,
      customerCode: cust.customerCode,
      homeTag: created.homeTagSnapshot,
      homeAddress: created.homeAddressSnapshot,
    };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode) throw error;
    console.error('Failed creating order:', error);
    throw new Error('Unable to create order.', { cause: error });
  }
}

export async function updateOrderRecord(
  actor: EmployeeRecord,
  orderId: number,
  updates: {
    status?: string;
    pendingActivity?: string;
    siteVisitDate?: string | null;
    requirementDate?: string | null;
    assignedToId?: number | null;
    measurementUnit?: string;
    expectedUpdatedAt?: string;
    overrideProcurementGate?: boolean;
    overrideReason?: string;
  },
  canOverride: boolean
) {
  try {
    const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!existing) throw new Error('Order not found.');

    if (
      updates.expectedUpdatedAt &&
      new Date(existing.updatedAt).getTime() > new Date(updates.expectedUpdatedAt).getTime() + 1000
    ) {
      const conflictErr = new Error(
        `Conflict: Order ${existing.orderNumber} was modified online by another employee.`
      );
      (conflictErr as Error & { statusCode?: number }).statusCode = 409;
      throw conflictErr;
    }

    // Production readiness gate when transitioning to cutting/stitching/packing/fitting
    const productionStatuses = [
      'cutting_pending',
      'stitching_pending',
      'packing_pending',
      'fitting_pending',
    ];
    if (updates.status && productionStatuses.includes(updates.status)) {
      const procRows = await db
        .select()
        .from(procurementItems)
        .where(eq(procurementItems.orderId, orderId));

      const unready = procRows.filter(
        (p) => p.status !== 'Received' && p.status !== 'Completed' && !p.overrideReadyById
      );

      if (unready.length > 0) {
        if (!updates.overrideProcurementGate || !canOverride) {
          const gateErr = new Error(
            `${unready.length} material item(s) are not yet received. Complete procurement or request an authorized override.`
          );
          (gateErr as Error & { statusCode?: number }).statusCode = 400;
          throw gateErr;
        }
        await db
          .update(procurementItems)
          .set({
            overrideReadyById: actor.id,
            overrideReason: updates.overrideReason || 'Authorized production override',
            updatedAt: new Date(),
          })
          .where(eq(procurementItems.orderId, orderId));
      }
    }

    const [updated] = await db
      .update(orders)
      .set({
        status: updates.status ?? existing.status,
        pendingActivity: updates.pendingActivity ?? existing.pendingActivity,
        siteVisitDate:
          updates.siteVisitDate !== undefined ? updates.siteVisitDate : existing.siteVisitDate,
        requirementDate:
          updates.requirementDate !== undefined
            ? updates.requirementDate
            : existing.requirementDate,
        assignedToId:
          updates.assignedToId !== undefined ? updates.assignedToId : existing.assignedToId,
        measurementUnit: updates.measurementUnit ?? existing.measurementUnit,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order',
      entityId: String(orderId),
      action: 'update',
      summary: `Updated order ${updated.orderNumber} (${existing.status} -> ${updated.status})`,
      beforeJson: { status: existing.status },
      afterJson: { status: updated.status },
    });

    return updated;
  } catch (error) {
    if (
      error instanceof Error &&
      ('statusCode' in error || error.message === 'Order not found.')
    ) {
      throw error;
    }
    console.error('Failed updating order:', error);
    throw new Error('Unable to update order.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 2. CUSTOMER STICKY NOTEPAD
// ---------------------------------------------------------------------------
export async function listStickyNotes(customerId: number, orderId?: number) {
  try {
    return await db
      .select({
        id: stickyNotes.id,
        customerId: stickyNotes.customerId,
        orderId: stickyNotes.orderId,
        entryDate: stickyNotes.entryDate,
        noteText: stickyNotes.noteText,
        createdAt: stickyNotes.createdAt,
        updatedAt: stickyNotes.updatedAt,
        authorName: employees.name,
        authorDesignation: employees.designation,
      })
      .from(stickyNotes)
      .leftJoin(employees, eq(stickyNotes.authorId, employees.id))
      .where(
        orderId
          ? and(eq(stickyNotes.customerId, customerId), eq(stickyNotes.orderId, orderId))
          : eq(stickyNotes.customerId, customerId)
      )
      .orderBy(desc(stickyNotes.createdAt));
  } catch (error) {
    console.error('Failed loading sticky notes:', error);
    throw new Error('Unable to load sticky notes.', { cause: error });
  }
}

export async function createStickyNote(
  actor: EmployeeRecord,
  input: { customerId: number; orderId?: number | null; entryDate: string; noteText: string }
) {
  try {
    const [created] = await db
      .insert(stickyNotes)
      .values({
        customerId: input.customerId,
        orderId: input.orderId ?? null,
        authorId: actor.id,
        entryDate: input.entryDate,
        noteText: input.noteText.trim(),
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving sticky note:', error);
    throw new Error('Unable to save sticky note.', { cause: error });
  }
}

export async function updateStickyNote(
  actor: EmployeeRecord,
  noteId: number,
  noteText: string
) {
  try {
    const [updated] = await db
      .update(stickyNotes)
      .set({ noteText: noteText.trim(), updatedAt: new Date() })
      .where(eq(stickyNotes.id, noteId))
      .returning();
    if (!updated) throw new Error('Note not found.');
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'sticky_note',
      entityId: String(noteId),
      action: 'update',
      summary: `Edited sticky note #${noteId}`,
    });
    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Note not found.') throw error;
    console.error('Failed updating sticky note:', error);
    throw new Error('Unable to update sticky note.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 3. CENTRAL TO-DO LIST & FOLLOW-UP REMINDERS
// ---------------------------------------------------------------------------
export async function listTasks(actor: EmployeeRecord) {
  try {
    const isMgmt =
      actor.designation === 'Super Admin / Owner' || actor.designation === 'Management';
    return await db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        taskType: tasks.taskType,
        priority: tasks.priority,
        status: tasks.status,
        dueDate: tasks.dueDate,
        assignedToId: tasks.assignedToId,
        createdById: tasks.createdById,
        customerId: tasks.customerId,
        orderId: tasks.orderId,
        completedAt: tasks.completedAt,
        createdAt: tasks.createdAt,
        assignedToName: employees.name,
        customerName: customers.name,
        orderNumber: orders.orderNumber,
      })
      .from(tasks)
      .leftJoin(employees, eq(tasks.assignedToId, employees.id))
      .leftJoin(customers, eq(tasks.customerId, customers.id))
      .leftJoin(orders, eq(tasks.orderId, orders.id))
      .where(
        isMgmt
          ? sql`true`
          : or(eq(tasks.assignedToId, actor.id), eq(tasks.createdById, actor.id))
      )
      .orderBy(desc(tasks.createdAt));
  } catch (error) {
    console.error('Failed listing tasks:', error);
    throw new Error('Unable to load tasks.', { cause: error });
  }
}

export async function createTaskRecord(
  actor: EmployeeRecord,
  input: {
    title: string;
    description?: string | null;
    taskType?: string;
    priority?: string;
    dueDate?: string | null;
    assignedToId?: number | null;
    customerId?: number | null;
    orderId?: number | null;
  }
) {
  try {
    const [created] = await db
      .insert(tasks)
      .values({
        title: input.title.trim(),
        description: input.description?.trim() || null,
        taskType: input.taskType === 'follow_up' ? 'follow_up' : 'todo',
        priority: input.priority || 'medium',
        status: 'pending',
        dueDate: input.dueDate || null,
        assignedToId: input.assignedToId ?? actor.id,
        createdById: actor.id,
        customerId: input.customerId ?? null,
        orderId: input.orderId ?? null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed creating task:', error);
    throw new Error('Unable to create task.', { cause: error });
  }
}

export async function updateTaskRecord(
  taskId: number,
  updates: {
    status?: string;
    priority?: string;
    dueDate?: string | null;
    assignedToId?: number | null;
    description?: string | null;
  }
) {
  try {
    const [existing] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
    if (!existing) throw new Error('Task not found.');

    const nextStatus = updates.status ?? existing.status;
    const [updated] = await db
      .update(tasks)
      .set({
        status: nextStatus,
        priority: updates.priority ?? existing.priority,
        dueDate: updates.dueDate !== undefined ? updates.dueDate : existing.dueDate,
        assignedToId:
          updates.assignedToId !== undefined ? updates.assignedToId : existing.assignedToId,
        description:
          updates.description !== undefined ? updates.description : existing.description,
        completedAt: nextStatus === 'completed' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Task not found.') throw error;
    console.error('Failed updating task:', error);
    throw new Error('Unable to update task.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 4. MEASUREMENTS, CALCULATION PROFILES, BRACKETS & MATERIAL REQUIREMENTS
// ---------------------------------------------------------------------------
export async function listCalculationProfiles() {
  try {
    await ensureDefaultsSeeded();
    const rows = await db.select().from(calculationProfiles).orderBy(calculationProfiles.id);
    // Backfill built-in metadata safely in-memory (and persist once if missing)
    const enriched = [];
    for (const row of rows) {
      const builtIn = BUILT_IN_CURTAIN_TYPE_META[row.curtainType];
      if (builtIn && (!row.frontHeading || !row.normalizedName)) {
        const [updated] = await db
          .update(calculationProfiles)
          .set({
            isCustom: false,
            isActive: row.isActive !== false,
            layerCount: builtIn.layerCount,
            frontHeading: builtIn.frontHeading,
            backHeading: builtIn.backHeading,
            normalizedName: normalizeCurtainName(row.curtainType),
          })
          .where(eq(calculationProfiles.id, row.id))
          .returning();
        enriched.push(updated || row);
      } else {
        enriched.push(row);
      }
    }
    return enriched;
  } catch (error) {
    console.error('Failed loading calculation profiles:', error);
    throw new Error('Unable to load calculation profiles.', { cause: error });
  }
}

export async function createCustomCurtainType(
  actor: EmployeeRecord,
  input: {
    name: string;
    layerCount: 1 | 2;
    frontHeading: string;
    backHeading?: string | null;
    defaultImageUrl?: string | null;
  }
) {
  const cleanName = input.name.trim().replace(/\s+/g, ' ');
  if (!cleanName) throw makeHttpError('Curtain type name is required.', 400);
  if (!isValidLayerHeading(input.frontHeading)) {
    throw makeHttpError('Choose a valid heading for the curtain layer.', 400);
  }
  const layerCount = input.layerCount === 2 ? 2 : 1;
  let backHeading: string | null = null;
  if (layerCount === 2) {
    if (!input.backHeading || !isValidLayerHeading(input.backHeading)) {
      throw makeHttpError('Choose a valid heading for the back layer.', 400);
    }
    backHeading = input.backHeading;
  }

  await ensureDefaultsSeeded();
  const norm = normalizeCurtainName(cleanName);
  const existing = await db.select().from(calculationProfiles);
  const dup = existing.find((p) => normalizeCurtainName(p.curtainType) === norm);
  if (dup) {
    throw makeHttpError(`A curtain type named "${dup.curtainType}" already exists.`, 409);
  }

  const [created] = await db
    .insert(calculationProfiles)
    .values({
      curtainType: cleanName,
      normalizedName: norm,
      isCustom: true,
      isActive: true,
      layerCount,
      frontHeading: input.frontHeading,
      backHeading,
      fullnessRatio: null,
      fabricWidthInches: null,
      fabricOrientation: 'vertical',
      hemAllowanceInches: null,
      headingAllowanceInches: null,
      bottomAllowanceInches: null,
      patternRepeatInches: null,
      clothBufferPct: null,
      pipeBufferInches: null,
      accessoriesConfigJson: { isDoubleLayer: layerCount === 2 },
      isConfigured: false,
      defaultImageUrl: input.defaultImageUrl || null,
      updatedById: actor.id,
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'curtain_type',
    entityId: String(created.id),
    action: 'create',
    summary: `Added custom curtain type "${created.curtainType}" (${layerCount === 2 ? 'Double' : 'Single'} layer)`,
    afterJson: {
      curtainType: created.curtainType,
      layerCount,
      frontHeading: created.frontHeading,
      backHeading: created.backHeading,
    },
  });

  return created;
}

export async function updateCustomCurtainTypeMeta(
  actor: EmployeeRecord,
  profileId: number,
  input: {
    name?: string;
    isActive?: boolean;
    layerCount?: 1 | 2;
    frontHeading?: string;
    backHeading?: string | null;
    defaultImageUrl?: string | null;
  }
) {
  const [existing] = await db
    .select()
    .from(calculationProfiles)
    .where(eq(calculationProfiles.id, profileId))
    .limit(1);
  if (!existing) throw makeHttpError('Curtain type not found.', 404);

  const builtIn = isBuiltInCurtainType(existing.curtainType);
  if (builtIn && input.name !== undefined && normalizeCurtainName(input.name) !== normalizeCurtainName(existing.curtainType)) {
    throw makeHttpError('Built-in curtain types cannot be renamed.', 400);
  }
  if (builtIn && input.isActive === false) {
    throw makeHttpError('Built-in curtain types cannot be made inactive.', 400);
  }

  let nextName = existing.curtainType;
  let nextNorm = existing.normalizedName || normalizeCurtainName(existing.curtainType);
  if (!builtIn && input.name !== undefined) {
    const clean = input.name.trim().replace(/\s+/g, ' ');
    if (!clean) throw makeHttpError('Curtain type name is required.', 400);
    const norm = normalizeCurtainName(clean);
    const all = await db.select().from(calculationProfiles);
    const dup = all.find((p) => p.id !== profileId && normalizeCurtainName(p.curtainType) === norm);
    if (dup) {
      throw makeHttpError(`A curtain type named "${dup.curtainType}" already exists.`, 409);
    }
    nextName = clean;
    nextNorm = norm;
  }

  const nextLayerCount = builtIn
    ? BUILT_IN_CURTAIN_TYPE_META[existing.curtainType].layerCount
    : input.layerCount === 2
      ? 2
      : input.layerCount === 1
        ? 1
        : existing.layerCount === 2
          ? 2
          : 1;
  const nextFrontHeading = builtIn
    ? BUILT_IN_CURTAIN_TYPE_META[existing.curtainType].frontHeading
    : input.frontHeading && isValidLayerHeading(input.frontHeading)
      ? input.frontHeading
      : existing.frontHeading || 'Other';
  const nextBackHeading =
    nextLayerCount === 2
      ? builtIn
        ? BUILT_IN_CURTAIN_TYPE_META[existing.curtainType].backHeading
        : input.backHeading && isValidLayerHeading(input.backHeading)
          ? input.backHeading
          : existing.backHeading || 'Other'
      : null;

  const prevAcc = (existing.accessoriesConfigJson || {}) as Record<string, unknown>;
  const [updated] = await db
    .update(calculationProfiles)
    .set({
      curtainType: nextName,
      normalizedName: nextNorm,
      isActive: builtIn ? true : input.isActive !== undefined ? Boolean(input.isActive) : existing.isActive,
      layerCount: nextLayerCount,
      frontHeading: nextFrontHeading,
      backHeading: nextBackHeading,
      accessoriesConfigJson: { ...prevAcc, isDoubleLayer: nextLayerCount === 2 },
      defaultImageUrl: input.defaultImageUrl !== undefined ? input.defaultImageUrl : existing.defaultImageUrl,
      updatedById: actor.id,
      updatedAt: new Date(),
    })
    .where(eq(calculationProfiles.id, profileId))
    .returning();

  // Keep windows, orders, and default options synced if renamed
  if (nextName !== existing.curtainType) {
    await db
      .update(windows)
      .set({ curtainType: nextName, updatedAt: new Date() })
      .where(eq(windows.curtainType, existing.curtainType));
    await db
      .update(orders)
      .set({ commonCurtainType: nextName, updatedAt: new Date() })
      .where(eq(orders.commonCurtainType, existing.curtainType));
    const defaults = await getDefaultOrderOptions();
    if (defaults.defaultCurtainType === existing.curtainType) {
      await setDefaultOrderOptions(actor, { ...defaults, defaultCurtainType: nextName });
    }
  }

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'curtain_type',
    entityId: String(profileId),
    action: input.isActive === false ? 'deactivate' : 'update',
    summary: `Updated curtain type "${updated.curtainType}"${input.isActive === false ? ' (made inactive)' : ''}`,
    beforeJson: { curtainType: existing.curtainType, isActive: existing.isActive },
    afterJson: { curtainType: updated.curtainType, isActive: updated.isActive },
  });

  return updated;
}

const DEFAULT_ORDER_OPTIONS_KEY = 'default_order_options';

export async function getDefaultOrderOptions(): Promise<DefaultOrderOptions> {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, DEFAULT_ORDER_OPTIONS_KEY))
    .limit(1);
  const val = (row?.valueJson || {}) as Partial<DefaultOrderOptions>;
  const mount: MountTypeValue =
    val.defaultMountType === 'wall_curtain' || val.defaultMountType === 'glass_curtain'
      ? val.defaultMountType
      : 'window';
  const unit: MeasurementUnitValue =
    val.defaultUnit === 'cm' || val.defaultUnit === 'feet' ? val.defaultUnit : 'inches';
  const curtainType =
    typeof val.defaultCurtainType === 'string' && val.defaultCurtainType.trim()
      ? val.defaultCurtainType.trim()
      : CURTAIN_TYPES[0];
  return {
    defaultCurtainType: curtainType,
    defaultMountType: mount,
    defaultUnit: unit,
  };
}

export async function setDefaultOrderOptions(
  actor: EmployeeRecord,
  input: Partial<DefaultOrderOptions>
): Promise<DefaultOrderOptions> {
  const current = await getDefaultOrderOptions();
  const next: DefaultOrderOptions = {
    defaultCurtainType:
      typeof input.defaultCurtainType === 'string' && input.defaultCurtainType.trim()
        ? input.defaultCurtainType.trim()
        : current.defaultCurtainType,
    defaultMountType:
      input.defaultMountType === 'wall_curtain' ||
      input.defaultMountType === 'glass_curtain' ||
      input.defaultMountType === 'window'
        ? input.defaultMountType
        : current.defaultMountType,
    defaultUnit:
      input.defaultUnit === 'cm' || input.defaultUnit === 'feet' || input.defaultUnit === 'inches'
        ? input.defaultUnit
        : current.defaultUnit,
  };

  const [existing] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, DEFAULT_ORDER_OPTIONS_KEY))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ valueJson: next, updatedById: actor.id, updatedAt: new Date() })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db.insert(appSettings).values({
      settingKey: DEFAULT_ORDER_OPTIONS_KEY,
      valueJson: next,
      updatedById: actor.id,
      updatedAt: new Date(),
    });
  }

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'app_settings',
    entityId: DEFAULT_ORDER_OPTIONS_KEY,
    action: 'update',
    summary: `Updated default order options: ${next.defaultCurtainType}, ${next.defaultMountType}, ${next.defaultUnit}`,
    beforeJson: current,
    afterJson: next,
  });

  return next;
}

function serializePresetRow(row: typeof ringRunnerPresets.$inferSelect): RingRunnerPreset {
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalizedName,
    hardwareType: row.hardwareType === 'runner' ? 'runner' : 'ring',
    pleatStyle: row.pleatStyle,
    normalizedPleatStyle: row.normalizedPleatStyle,
    widthFromIn: Number(row.widthFromIn),
    widthToIn: Number(row.widthToIn),
    lengthFromIn: row.lengthFromIn !== null && row.lengthFromIn !== undefined ? Number(row.lengthFromIn) : null,
    lengthToIn: row.lengthToIn !== null && row.lengthToIn !== undefined ? Number(row.lengthToIn) : null,
    inputUnit: row.inputUnit === 'cm' || row.inputUnit === 'feet' ? row.inputUnit : 'inches',
    countPerPiece: Number(row.countPerPiece),
    isActive: row.isActive !== false,
  };
}

export async function listRingRunnerPresets() {
  const rows = await db.select().from(ringRunnerPresets).orderBy(ringRunnerPresets.id);
  const presets = rows.map(serializePresetRow);
  const overlaps = findOverlappingPresetPairs(presets);
  return { presets, overlaps };
}

export async function createRingRunnerPreset(
  actor: EmployeeRecord,
  input: {
    name: string;
    hardwareType: 'ring' | 'runner';
    pleatStyle: string;
    widthFrom: number;
    widthTo: number;
    lengthFrom?: number | null;
    lengthTo?: number | null;
    inputUnit: MeasurementUnitValue;
    countPerPiece: number;
  }
) {
  const cleanName = input.name.trim().replace(/\s+/g, ' ');
  const cleanStyle = input.pleatStyle.trim().replace(/\s+/g, ' ');
  if (!cleanName) throw makeHttpError('Preset name is required.', 400);
  if (!cleanStyle) throw makeHttpError('Pleat style is required.', 400);
  if (input.hardwareType !== 'ring' && input.hardwareType !== 'runner') {
    throw makeHttpError('Choose Ring or Runner.', 400);
  }
  const unit: MeasurementUnitValue =
    input.inputUnit === 'cm' || input.inputUnit === 'feet' ? input.inputUnit : 'inches';

  const wFrom = Number(input.widthFrom);
  const wTo = Number(input.widthTo);
  if (!Number.isFinite(wFrom) || !Number.isFinite(wTo) || wFrom < 0 || wTo < wFrom) {
    throw makeHttpError('Enter a valid cloth width range (From <= To).', 400);
  }
  const hasLenFrom = input.lengthFrom !== undefined && input.lengthFrom !== null && String(input.lengthFrom) !== '';
  const hasLenTo = input.lengthTo !== undefined && input.lengthTo !== null && String(input.lengthTo) !== '';
  let lFromIn: number | null = null;
  let lToIn: number | null = null;
  if (hasLenFrom || hasLenTo) {
    const lf = hasLenFrom ? Number(input.lengthFrom) : 0;
    const lt = hasLenTo ? Number(input.lengthTo) : lf;
    if (!Number.isFinite(lf) || !Number.isFinite(lt) || lf < 0 || lt < lf) {
      throw makeHttpError('Enter a valid cloth length range (From <= To).', 400);
    }
    lFromIn = round2(toInches(lf, unit));
    lToIn = hasLenTo ? round2(toInches(lt, unit)) : null;
  }

  const countVal = Number(input.countPerPiece);
  if (!Number.isFinite(countVal) || countVal < 0) {
    throw makeHttpError('Count per piece must be 0 or more.', 400);
  }

  const [created] = await db
    .insert(ringRunnerPresets)
    .values({
      name: cleanName,
      normalizedName: normalizePleatStyle(cleanName),
      hardwareType: input.hardwareType,
      pleatStyle: cleanStyle,
      normalizedPleatStyle: normalizePleatStyle(cleanStyle),
      widthFromIn: round2(toInches(wFrom, unit)),
      widthToIn: round2(toInches(wTo, unit)),
      lengthFromIn: lFromIn,
      lengthToIn: lToIn,
      inputUnit: unit,
      countPerPiece: round2(countVal),
      isActive: true,
      createdById: actor.id,
      updatedById: actor.id,
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'ring_runner_preset',
    entityId: String(created.id),
    action: 'create',
    summary: `Added ${created.hardwareType} preset "${created.name}" (${created.pleatStyle}: ${created.countPerPiece}/pc)`,
    afterJson: serializePresetRow(created),
  });

  const { presets, overlaps } = await listRingRunnerPresets();
  return { preset: serializePresetRow(created), overlaps, presets };
}

export async function updateRingRunnerPreset(
  actor: EmployeeRecord,
  presetId: number,
  input: {
    name?: string;
    hardwareType?: 'ring' | 'runner';
    pleatStyle?: string;
    widthFrom?: number;
    widthTo?: number;
    lengthFrom?: number | null;
    lengthTo?: number | null;
    inputUnit?: MeasurementUnitValue;
    countPerPiece?: number;
    isActive?: boolean;
  }
) {
  const [existing] = await db
    .select()
    .from(ringRunnerPresets)
    .where(eq(ringRunnerPresets.id, presetId))
    .limit(1);
  if (!existing) throw makeHttpError('Preset not found.', 404);

  const unit: MeasurementUnitValue =
    input.inputUnit === 'cm' || input.inputUnit === 'feet' || input.inputUnit === 'inches'
      ? input.inputUnit
      : existing.inputUnit === 'cm' || existing.inputUnit === 'feet'
        ? existing.inputUnit
        : 'inches';

  const cleanName = input.name !== undefined ? input.name.trim().replace(/\s+/g, ' ') : existing.name;
  const cleanStyle = input.pleatStyle !== undefined ? input.pleatStyle.trim().replace(/\s+/g, ' ') : existing.pleatStyle;
  if (!cleanName) throw makeHttpError('Preset name is required.', 400);
  if (!cleanStyle) throw makeHttpError('Pleat style is required.', 400);

  let widthFromIn = Number(existing.widthFromIn);
  let widthToIn = Number(existing.widthToIn);
  if (input.widthFrom !== undefined || input.widthTo !== undefined) {
    const wf = input.widthFrom !== undefined ? Number(input.widthFrom) : convertMeasurement(widthFromIn, 'inches', unit);
    const wt = input.widthTo !== undefined ? Number(input.widthTo) : convertMeasurement(widthToIn, 'inches', unit);
    if (!Number.isFinite(wf) || !Number.isFinite(wt) || wf < 0 || wt < wf) {
      throw makeHttpError('Enter a valid cloth width range (From <= To).', 400);
    }
    widthFromIn = round2(toInches(wf, unit));
    widthToIn = round2(toInches(wt, unit));
  }

  let lengthFromIn = existing.lengthFromIn !== null && existing.lengthFromIn !== undefined ? Number(existing.lengthFromIn) : null;
  let lengthToIn = existing.lengthToIn !== null && existing.lengthToIn !== undefined ? Number(existing.lengthToIn) : null;
  if (input.lengthFrom !== undefined || input.lengthTo !== undefined) {
    const clearBoth =
      (input.lengthFrom === null || input.lengthFrom === undefined || String(input.lengthFrom) === '') &&
      (input.lengthTo === null || input.lengthTo === undefined || String(input.lengthTo) === '');
    if (clearBoth) {
      lengthFromIn = null;
      lengthToIn = null;
    } else {
      const lf =
        input.lengthFrom !== undefined && input.lengthFrom !== null && String(input.lengthFrom) !== ''
          ? Number(input.lengthFrom)
          : 0;
      const lt =
        input.lengthTo !== undefined && input.lengthTo !== null && String(input.lengthTo) !== ''
          ? Number(input.lengthTo)
          : null;
      if (!Number.isFinite(lf) || lf < 0 || (lt !== null && (!Number.isFinite(lt) || lt < lf))) {
        throw makeHttpError('Enter a valid cloth length range (From <= To).', 400);
      }
      lengthFromIn = round2(toInches(lf, unit));
      lengthToIn = lt !== null ? round2(toInches(lt, unit)) : null;
    }
  }

  const countPerPiece =
    input.countPerPiece !== undefined ? Number(input.countPerPiece) : Number(existing.countPerPiece);
  if (!Number.isFinite(countPerPiece) || countPerPiece < 0) {
    throw makeHttpError('Count per piece must be 0 or more.', 400);
  }

  const hwType =
    input.hardwareType === 'ring' || input.hardwareType === 'runner'
      ? input.hardwareType
      : existing.hardwareType === 'runner'
        ? 'runner'
        : 'ring';

  // NOTE: Intentionally do NOT modify any saved windows here!
  // Saved windows keep their presetCountSnapshot until Recalculate is pressed or the window is saved again.
  const [updated] = await db
    .update(ringRunnerPresets)
    .set({
      name: cleanName,
      normalizedName: normalizePleatStyle(cleanName),
      hardwareType: hwType,
      pleatStyle: cleanStyle,
      normalizedPleatStyle: normalizePleatStyle(cleanStyle),
      widthFromIn,
      widthToIn,
      lengthFromIn,
      lengthToIn,
      inputUnit: unit,
      countPerPiece: round2(countPerPiece),
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : existing.isActive,
      updatedById: actor.id,
      updatedAt: new Date(),
    })
    .where(eq(ringRunnerPresets.id, presetId))
    .returning();

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'ring_runner_preset',
    entityId: String(presetId),
    action: input.isActive === false ? 'deactivate' : 'update',
    summary: `Updated ${updated.hardwareType} preset "${updated.name}"`,
    beforeJson: serializePresetRow(existing),
    afterJson: serializePresetRow(updated),
  });

  const { presets, overlaps } = await listRingRunnerPresets();
  return { preset: serializePresetRow(updated), overlaps, presets };
}

// ---------------------------------------------------------------------------
// WINDOW PHOTOS (up to 5 per window, loaded on demand)
// ---------------------------------------------------------------------------
async function syncWindowPhotoSummary(windowId: number) {
  const photos = await db
    .select({
      id: windowPhotos.id,
      thumbnailUrl: windowPhotos.thumbnailUrl,
      photoUrl: windowPhotos.photoUrl,
      sortOrder: windowPhotos.sortOrder,
    })
    .from(windowPhotos)
    .where(eq(windowPhotos.windowId, windowId))
    .orderBy(windowPhotos.sortOrder, windowPhotos.id);

  const first = photos[0];
  await db
    .update(windows)
    .set({
      photoCount: photos.length,
      firstPhotoThumbUrl: first ? first.thumbnailUrl || first.photoUrl : null,
      updatedAt: new Date(),
    })
    .where(eq(windows.id, windowId));
  return photos.length;
}

export async function listWindowPhotos(windowId: number) {
  const rows = await db
    .select()
    .from(windowPhotos)
    .where(eq(windowPhotos.windowId, windowId))
    .orderBy(windowPhotos.sortOrder, windowPhotos.id);
  return rows;
}

export async function addWindowPhoto(
  actor: EmployeeRecord,
  windowId: number,
  input: { photoUrl: string; thumbnailUrl?: string | null; caption?: string | null }
) {
  const [win] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
  if (!win) throw makeHttpError('Window not found.', 404);

  const existing = await db
    .select({ id: windowPhotos.id })
    .from(windowPhotos)
    .where(eq(windowPhotos.windowId, windowId));
  if (existing.length >= MAX_WINDOW_PHOTOS) {
    throw makeHttpError(`Maximum ${MAX_WINDOW_PHOTOS} photos allowed per window.`, 400);
  }

  const [created] = await db
    .insert(windowPhotos)
    .values({
      windowId,
      orderId: win.orderId,
      photoUrl: input.photoUrl,
      thumbnailUrl: input.thumbnailUrl || null,
      caption: input.caption?.trim() || null,
      sortOrder: existing.length,
      uploadedById: actor.id,
    })
    .returning();

  const photoCount = await syncWindowPhotoSummary(windowId);
  return {
    photo: created,
    photoCount,
    firstPhotoThumbUrl: created.sortOrder === 0 ? created.thumbnailUrl || created.photoUrl : undefined,
  };
}

export async function updateWindowPhotoCaption(photoId: number, caption: string | null) {
  const [updated] = await db
    .update(windowPhotos)
    .set({ caption: caption?.trim() || null })
    .where(eq(windowPhotos.id, photoId))
    .returning();
  if (!updated) throw makeHttpError('Photo not found.', 404);
  return updated;
}

export async function deleteWindowPhoto(actor: EmployeeRecord, photoId: number) {
  const [existing] = await db
    .select()
    .from(windowPhotos)
    .where(eq(windowPhotos.id, photoId))
    .limit(1);
  if (!existing) throw makeHttpError('Photo not found.', 404);

  await db.delete(windowPhotos).where(eq(windowPhotos.id, photoId));
  const photoCount = await syncWindowPhotoSummary(existing.windowId);
  const [win] = await db
    .select({ firstPhotoThumbUrl: windows.firstPhotoThumbUrl })
    .from(windows)
    .where(eq(windows.id, existing.windowId))
    .limit(1);

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'window_photo',
    entityId: String(photoId),
    action: 'delete',
    summary: `Removed photo from window #${existing.windowId}`,
  });

  return { deleted: true, photoCount, firstPhotoThumbUrl: win?.firstPhotoThumbUrl || null };
}

async function resolveLayerPresetSnapshots(
  rawHw: unknown,
  preserveExistingSnapshotOnMissing = false
): Promise<WindowHardwareConfig | null> {
  const hw = parseWindowHardwareConfig(rawHw);
  if (!hw) return null;
  const presetRows = await db.select().from(ringRunnerPresets);
  const byId = new Map(presetRows.map((p) => [p.id, p]));

  const enrichLayer = (layer?: HardwareLayerConfig | null): HardwareLayerConfig | null => {
    if (!layer) return null;
    if (layer.mode === 'preset' && layer.presetId) {
      const preset = byId.get(layer.presetId);
      if (preset) {
        return {
          ...layer,
          presetName: preset.name,
          presetCountSnapshot: Number(preset.countPerPiece),
        };
      }
      if (!preserveExistingSnapshotOnMissing) {
        return { ...layer, presetCountSnapshot: null };
      }
    }
    return layer;
  };

  return {
    front: enrichLayer(hw.front),
    back: enrichLayer(hw.back),
  };
}

export async function updateCalculationProfile(
  actor: EmployeeRecord,
  profileId: number,
  input: Partial<typeof calculationProfiles.$inferInsert>
) {
  try {
    const [updated] = await db
      .update(calculationProfiles)
      .set({
        fullnessRatio: input.fullnessRatio,
        fabricWidthInches: input.fabricWidthInches,
        fabricOrientation: input.fabricOrientation || 'vertical',
        hemAllowanceInches: input.hemAllowanceInches,
        headingAllowanceInches: input.headingAllowanceInches,
        bottomAllowanceInches: input.bottomAllowanceInches,
        patternRepeatInches: input.patternRepeatInches,
        clothBufferPct: input.clothBufferPct,
        pipeBufferInches: input.pipeBufferInches,
        accessoriesConfigJson: input.accessoriesConfigJson ?? null,
        isConfigured: Boolean(input.isConfigured),
        formulaNotes: input.formulaNotes ?? null,
        defaultImageUrl:
          input.defaultImageUrl !== undefined ? input.defaultImageUrl : undefined,
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(calculationProfiles.id, profileId))
      .returning();

    if (!updated) throw new Error('Calculation profile not found.');

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'calculation_profile',
      entityId: String(profileId),
      action: 'update',
      summary: `Updated calculation rules for ${updated.curtainType}`,
      afterJson: updated,
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Calculation profile not found.') throw error;
    console.error('Failed updating calculation profile:', error);
    throw new Error('Unable to save calculation profile.', { cause: error });
  }
}

async function ensureBracketTypesMigrated() {
  const existingBrackets = await db.select().from(bracketTypes);
  if (existingBrackets.length === 0) return;

  const existingCatBrackets = await db
    .select({
      id: materialCatalogue.id,
      normalizedName: materialCatalogue.normalizedName,
    })
    .from(materialCatalogue)
    .where(eq(materialCatalogue.category, 'Bracket'));

  const seen = new Set(existingCatBrackets.map((c) => c.normalizedName));
  for (const bt of existingBrackets) {
    const norm = normalizeCatalogueName(bt.name);
    if (!norm || seen.has(norm)) continue;
    await db
      .insert(materialCatalogue)
      .values({
        name: bt.name.trim().replace(/\s+/g, ' '),
        normalizedName: norm,
        category: 'Bracket',
        unit: 'per_unit',
        note: bt.description?.trim() || null,
        isActive: true,
        createdById: bt.createdById ?? null,
        updatedById: bt.createdById ?? null,
      })
      .onConflictDoNothing();
    seen.add(norm);
  }
}

export async function listBracketTypes() {
  try {
    await ensureBracketTypesMigrated();
    return await db.select().from(bracketTypes).orderBy(bracketTypes.name);
  } catch (error) {
    console.error('Failed listing bracket types:', error);
    throw new Error('Unable to load bracket types.', { cause: error });
  }
}

export async function createBracketType(actor: EmployeeRecord, name: string) {
  try {
    const clean = name.trim().replace(/\s+/g, ' ');
    const norm = normalizeCatalogueName(clean);
    const [created] = await db
      .insert(bracketTypes)
      .values({ name: clean, createdById: actor.id })
      .onConflictDoNothing({ target: bracketTypes.name })
      .returning();

    const row =
      created ||
      (
        await db
          .select()
          .from(bracketTypes)
          .where(eq(bracketTypes.name, clean))
          .limit(1)
      )[0];

    // Mirror into material_catalogue under Bracket without duplicates
    if (norm) {
      const [existingCat] = await db
        .select({ id: materialCatalogue.id })
        .from(materialCatalogue)
        .where(
          and(
            eq(materialCatalogue.category, 'Bracket'),
            eq(materialCatalogue.normalizedName, norm)
          )
        )
        .limit(1);
      if (!existingCat) {
        await db
          .insert(materialCatalogue)
          .values({
            name: clean,
            normalizedName: norm,
            category: 'Bracket',
            unit: 'per_unit',
            isActive: true,
            createdById: actor.id,
            updatedById: actor.id,
          })
          .onConflictDoNothing();
      }
    }

    return row;
  } catch (error) {
    console.error('Failed creating bracket type:', error);
    throw new Error('Unable to add bracket type.', { cause: error });
  }
}

export interface CatalogueItemResponse {
  id: number;
  name: string;
  category: string;
  unit: string;
  note: string | null;
  photoUrl: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  purchaseCostInr?: number | null;
  sellingRateInr?: number | null;
  defaultMarginPct?: number | null;
}

function formatCatalogueItem(
  row: typeof materialCatalogue.$inferSelect,
  pricing: typeof pricingSettings.$inferSelect | undefined,
  includePrices: boolean
): CatalogueItemResponse {
  const base: CatalogueItemResponse = {
    id: row.id,
    name: row.name,
    category: row.category,
    unit: row.unit,
    note: row.note ?? null,
    photoUrl: row.photoUrl ?? null,
    isActive: Boolean(row.isActive),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (includePrices) {
    base.purchaseCostInr = pricing?.purchaseCostInr ?? null;
    base.sellingRateInr = pricing?.sellingRateInr ?? null;
    base.defaultMarginPct = pricing?.defaultMarginPct ?? null;
  }
  return base;
}

function normalizeOptionalPrice(val: unknown, label: string): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) {
    const err = new Error(`${label} must be a number of 0 or more.`) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  return Math.round(num);
}

function normalizeOptionalMargin(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) {
    const err = new Error('Margin percentage must be a number of 0 or more.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  return num;
}

export async function listMaterialCatalogue(opts: {
  includePrices: boolean;
  category?: string;
  search?: string;
  activeOnly?: boolean;
}): Promise<CatalogueItemResponse[]> {
  try {
    await ensureBracketTypesMigrated();
    const rows = await db
      .select()
      .from(materialCatalogue)
      .orderBy(materialCatalogue.category, materialCatalogue.name);

    const priceByCatId = new Map<number, typeof pricingSettings.$inferSelect>();
    if (opts.includePrices) {
      const priceRows = await db.select().from(pricingSettings);
      for (const p of priceRows) {
        if (typeof p.catalogueItemId === 'number' && p.catalogueItemId > 0) {
          priceByCatId.set(p.catalogueItemId, p);
        }
      }
    }

    const searchNorm = opts.search ? opts.search.trim().toLowerCase() : '';
    const filtered = rows.filter((row) => {
      if (opts.activeOnly && !row.isActive) return false;
      if (opts.category && opts.category !== 'All' && row.category !== opts.category) return false;
      if (searchNorm) {
        const hay = `${row.name} ${row.note || ''} ${row.category}`.toLowerCase();
        if (!hay.includes(searchNorm)) return false;
      }
      return true;
    });

    return filtered.map((row) =>
      formatCatalogueItem(row, priceByCatId.get(row.id), opts.includePrices)
    );
  } catch (error) {
    console.error('Failed listing material catalogue:', error);
    throw new Error('Unable to load materials catalogue.', { cause: error });
  }
}

export async function createMaterialCatalogueItem(
  actor: EmployeeRecord,
  input: {
    name: string;
    category: string;
    unit: string;
    note?: string | null;
    photoUrl?: string | null;
    isActive?: boolean;
    purchaseCostInr?: unknown;
    sellingRateInr?: unknown;
    defaultMarginPct?: unknown;
  },
  opts: { canSetPrice: boolean }
): Promise<CatalogueItemResponse> {
  const cleanName = String(input.name || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) {
    const err = new Error('Item name is required.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  if (!isValidCatalogueCategory(input.category)) {
    const err = new Error('Please choose a valid category.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }
  if (!isValidCatalogueUnit(input.unit)) {
    const err = new Error('Please choose a valid unit.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const normalizedName = normalizeCatalogueName(cleanName);
  const [duplicate] = await db
    .select({ id: materialCatalogue.id })
    .from(materialCatalogue)
    .where(
      and(
        eq(materialCatalogue.category, input.category),
        eq(materialCatalogue.normalizedName, normalizedName)
      )
    )
    .limit(1);
  if (duplicate) {
    const err = new Error(
      `"${cleanName}" already exists in ${input.category}.`
    ) as Error & { statusCode?: number };
    err.statusCode = 409;
    throw err;
  }

  let purchaseCostInr: number | null = null;
  let sellingRateInr: number | null = null;
  let defaultMarginPct: number | null = null;
  const hasPriceInput =
    input.purchaseCostInr !== undefined ||
    input.sellingRateInr !== undefined ||
    input.defaultMarginPct !== undefined;

  if (opts.canSetPrice && hasPriceInput) {
    purchaseCostInr = normalizeOptionalPrice(input.purchaseCostInr, 'Purchase cost');
    sellingRateInr = normalizeOptionalPrice(input.sellingRateInr, 'Selling price');
    defaultMarginPct = normalizeOptionalMargin(input.defaultMarginPct);
  }

  const [created] = await db
    .insert(materialCatalogue)
    .values({
      name: cleanName,
      normalizedName,
      category: input.category,
      unit: input.unit,
      note: input.note?.trim() || null,
      photoUrl: input.photoUrl || null,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
      createdById: actor.id,
      updatedById: actor.id,
    })
    .returning();

  // Keep bracket_types table in sync for legacy consumers
  if (created.category === 'Bracket') {
    await db
      .insert(bracketTypes)
      .values({ name: created.name, description: created.note, createdById: actor.id })
      .onConflictDoNothing({ target: bracketTypes.name });
  }

  let savedPriceRow: typeof pricingSettings.$inferSelect | undefined;
  if (
    opts.canSetPrice &&
    hasPriceInput &&
    (purchaseCostInr !== null || sellingRateInr !== null || defaultMarginPct !== null)
  ) {
    const itemKey = `cat:${created.id}`;
    const [inserted] = await db
      .insert(pricingSettings)
      .values({
        catalogueItemId: created.id,
        category: mapCatalogueCategoryToPricingCategory(created.category),
        itemKey,
        displayName: created.name,
        unit: created.unit,
        purchaseCostInr,
        sellingRateInr,
        defaultMarginPct,
        isConfigured: sellingRateInr !== null || purchaseCostInr !== null,
        updatedById: actor.id,
      })
      .onConflictDoUpdate({
        target: pricingSettings.itemKey,
        set: {
          catalogueItemId: created.id,
          category: mapCatalogueCategoryToPricingCategory(created.category),
          displayName: created.name,
          unit: created.unit,
          purchaseCostInr,
          sellingRateInr,
          defaultMarginPct,
          isConfigured: sellingRateInr !== null || purchaseCostInr !== null,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      })
      .returning();
    savedPriceRow = inserted;
  }

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'material_catalogue',
    entityId: String(created.id),
    action: 'create',
    summary: `Added catalogue item ${created.name} (${created.category})`,
  });

  return formatCatalogueItem(created, savedPriceRow, opts.canSetPrice);
}

export async function updateMaterialCatalogueItem(
  actor: EmployeeRecord,
  id: number,
  updates: {
    name?: string;
    category?: string;
    unit?: string;
    note?: string | null;
    photoUrl?: string | null;
    isActive?: boolean;
    purchaseCostInr?: unknown;
    sellingRateInr?: unknown;
    defaultMarginPct?: unknown;
  },
  opts: { canEditMaterial: boolean; canEditPrice: boolean; includePrices: boolean }
): Promise<CatalogueItemResponse> {
  const [existing] = await db
    .select()
    .from(materialCatalogue)
    .where(eq(materialCatalogue.id, id))
    .limit(1);
  if (!existing) {
    const err = new Error('Catalogue item not found.') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }

  let updatedRow = existing;

  if (opts.canEditMaterial) {
    const nextName =
      updates.name !== undefined ? String(updates.name).trim().replace(/\s+/g, ' ') : existing.name;
    if (!nextName) {
      const err = new Error('Item name is required.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    const nextCategory = updates.category !== undefined ? updates.category : existing.category;
    if (!isValidCatalogueCategory(nextCategory)) {
      const err = new Error('Please choose a valid category.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }
    const nextUnit = updates.unit !== undefined ? updates.unit : existing.unit;
    if (!isValidCatalogueUnit(nextUnit)) {
      const err = new Error('Please choose a valid unit.') as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const nextNorm = normalizeCatalogueName(nextName);
    const [duplicate] = await db
      .select({ id: materialCatalogue.id })
      .from(materialCatalogue)
      .where(
        and(
          eq(materialCatalogue.category, nextCategory),
          eq(materialCatalogue.normalizedName, nextNorm),
          ne(materialCatalogue.id, id)
        )
      )
      .limit(1);
    if (duplicate) {
      const err = new Error(`"${nextName}" already exists in ${nextCategory}.`) as Error & {
        statusCode?: number;
      };
      err.statusCode = 409;
      throw err;
    }

    const [saved] = await db
      .update(materialCatalogue)
      .set({
        name: nextName,
        normalizedName: nextNorm,
        category: nextCategory,
        unit: nextUnit,
        note: updates.note !== undefined ? (updates.note?.trim() || null) : existing.note,
        photoUrl: updates.photoUrl !== undefined ? (updates.photoUrl || null) : existing.photoUrl,
        isActive: updates.isActive !== undefined ? Boolean(updates.isActive) : existing.isActive,
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(materialCatalogue.id, id))
      .returning();
    updatedRow = saved;
  }

  const [existingPrice] = await db
    .select()
    .from(pricingSettings)
    .where(eq(pricingSettings.catalogueItemId, id))
    .limit(1);

  let priceRow: typeof pricingSettings.$inferSelect | undefined = existingPrice;

  const hasPriceUpdate =
    opts.canEditPrice &&
    (updates.purchaseCostInr !== undefined ||
      updates.sellingRateInr !== undefined ||
      updates.defaultMarginPct !== undefined);

  if (hasPriceUpdate) {
    const nextPurchase =
      updates.purchaseCostInr !== undefined
        ? normalizeOptionalPrice(updates.purchaseCostInr, 'Purchase cost')
        : (existingPrice?.purchaseCostInr ?? null);
    const nextSelling =
      updates.sellingRateInr !== undefined
        ? normalizeOptionalPrice(updates.sellingRateInr, 'Selling price')
        : (existingPrice?.sellingRateInr ?? null);
    const nextMargin =
      updates.defaultMarginPct !== undefined
        ? normalizeOptionalMargin(updates.defaultMarginPct)
        : (existingPrice?.defaultMarginPct ?? null);

    const itemKey = existingPrice?.itemKey || `cat:${id}`;
    const [savedPrice] = await db
      .insert(pricingSettings)
      .values({
        catalogueItemId: id,
        category: mapCatalogueCategoryToPricingCategory(updatedRow.category),
        itemKey,
        displayName: updatedRow.name,
        unit: updatedRow.unit,
        purchaseCostInr: nextPurchase,
        sellingRateInr: nextSelling,
        defaultMarginPct: nextMargin,
        isConfigured: nextSelling !== null || nextPurchase !== null,
        updatedById: actor.id,
      })
      .onConflictDoUpdate({
        target: pricingSettings.itemKey,
        set: {
          catalogueItemId: id,
          category: mapCatalogueCategoryToPricingCategory(updatedRow.category),
          displayName: updatedRow.name,
          unit: updatedRow.unit,
          purchaseCostInr: nextPurchase,
          sellingRateInr: nextSelling,
          defaultMarginPct: nextMargin,
          isConfigured: nextSelling !== null || nextPurchase !== null,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      })
      .returning();
    priceRow = savedPrice;
  } else if (
    existingPrice &&
    (updatedRow.name !== existing.name ||
      updatedRow.category !== existing.category ||
      updatedRow.unit !== existing.unit)
  ) {
    // Keep linked pricing row metadata aligned without touching prices
    const [syncedPrice] = await db
      .update(pricingSettings)
      .set({
        category: mapCatalogueCategoryToPricingCategory(updatedRow.category),
        displayName: updatedRow.name,
        unit: updatedRow.unit,
        updatedAt: new Date(),
      })
      .where(eq(pricingSettings.id, existingPrice.id))
      .returning();
    priceRow = syncedPrice;
  }

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'material_catalogue',
    entityId: String(id),
    action: 'update',
    summary: `Updated catalogue item ${updatedRow.name}${updatedRow.isActive ? '' : ' (Inactive)'}`,
  });

  return formatCatalogueItem(updatedRow, priceRow, opts.includePrices);
}

export async function syncOrderMaterialsAndSnapshot(
  orderId: number,
  forceRecalculate = false,
  refreshPresetSnapshots = false
) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw new Error('Order not found.');

  const profiles = await listCalculationProfiles();
  const profileMap = new Map<string, CalculationProfileConfig>();
  for (const p of profiles) {
    profileMap.set(p.curtainType, {
      curtainType: p.curtainType,
      fullnessRatio: p.fullnessRatio,
      fabricWidthInches: p.fabricWidthInches,
      fabricOrientation: p.fabricOrientation,
      hemAllowanceInches: p.hemAllowanceInches,
      headingAllowanceInches: p.headingAllowanceInches,
      bottomAllowanceInches: p.bottomAllowanceInches,
      patternRepeatInches: p.patternRepeatInches,
      clothBufferPct: p.clothBufferPct,
      pipeBufferInches: p.pipeBufferInches,
      accessoriesConfigJson: (p.accessoriesConfigJson || null) as CalculationProfileConfig['accessoriesConfigJson'],
      isConfigured: p.isConfigured,
      isCustom: Boolean(p.isCustom),
      isActive: p.isActive !== false,
      layerCount: p.layerCount || 1,
      frontHeading: p.frontHeading,
      backHeading: p.backHeading,
      formulaNotes: p.formulaNotes,
      defaultImageUrl: p.defaultImageUrl,
    });
  }

  let orderWindows = await db
    .select()
    .from(windows)
    .where(eq(windows.orderId, orderId))
    .orderBy(windows.id);

  // Only refresh preset snapshots when explicitly requested by Recalculate
  if (refreshPresetSnapshots) {
    const refreshed = [];
    for (const win of orderWindows) {
      if (win.hardwareConfigJson) {
        const nextHw = await resolveLayerPresetSnapshots(win.hardwareConfigJson, true);
        await db
          .update(windows)
          .set({ hardwareConfigJson: nextHw, updatedAt: new Date() })
          .where(eq(windows.id, win.id));
        refreshed.push({ ...win, hardwareConfigJson: nextHw });
      } else {
        refreshed.push(win);
      }
    }
    orderWindows = refreshed;
  }

  // Use stored window calcResultJson if preserving snapshot and not recalculating
  const summary = calculateOrderMaterials(orderWindows, profileMap);

  for (const win of orderWindows) {
    if (forceRecalculate || !win.calcResultJson) {
      const calcRes = calculateWindowMaterials(win, profileMap.get(win.curtainType));
      await db
        .update(windows)
        .set({ calcResultJson: calcRes, updatedAt: new Date() })
        .where(eq(windows.id, win.id));
    }
  }

  // Upsert consolidated material_requirements & procurement_items
  const existingReqs = await db
    .select()
    .from(materialRequirements)
    .where(eq(materialRequirements.orderId, orderId));

  // Preserve overrides on matching category+itemName
  const overrideByKey = new Map<string, { adjustedQty: number | null; overrideReason: string | null }>();
  for (const req of existingReqs) {
    overrideByKey.set(`${req.category}::${req.itemName}`, {
      adjustedQty: req.adjustedQty,
      overrideReason: req.overrideReason,
    });
  }

  // Replace unlinked order-level consolidated requirements cleanly
  const existingProc = await db
    .select()
    .from(procurementItems)
    .where(eq(procurementItems.orderId, orderId));
  const procByReqName = new Map<string, typeof existingProc[number]>();
  for (const pr of existingProc) {
    const matchReq = existingReqs.find((r) => r.id === pr.materialReqId);
    if (matchReq) {
      procByReqName.set(`${matchReq.category}::${matchReq.itemName}`, pr);
    }
  }

  const makeReqKey = (r: { catalogueItemId?: number | null; category: string; itemName: string }) =>
    `${r.catalogueItemId ?? ''}::${r.category}::${r.itemName}`;

  // Remove old procurement & material rows only for items no longer present, update existing or insert new
  const activeKeys = new Set(summary.consolidatedMaterials.map((m) => makeReqKey(m)));

  for (const oldReq of existingReqs) {
    const key = makeReqKey(oldReq);
    if (!activeKeys.has(key)) {
      await db.delete(procurementItems).where(eq(procurementItems.materialReqId, oldReq.id));
      await db.delete(materialRequirements).where(eq(materialRequirements.id, oldReq.id));
    }
  }

  for (const item of summary.consolidatedMaterials) {
    const key = makeReqKey(item);
    const prevReq = existingReqs.find((r) => makeReqKey(r) === key);
    if (prevReq) {
      await db
        .update(materialRequirements)
        .set({
          catalogueItemId: item.catalogueItemId ?? null,
          calculatedQty: item.qty,
          unit: item.unit,
          updatedAt: new Date(),
        })
        .where(eq(materialRequirements.id, prevReq.id));
    } else {
      const [insertedReq] = await db
        .insert(materialRequirements)
        .values({
          orderId,
          catalogueItemId: item.catalogueItemId ?? null,
          category: item.category,
          itemName: item.itemName,
          calculatedQty: item.qty,
          unit: item.unit,
        })
        .returning();

      await db.insert(procurementItems).values({
        orderId,
        materialReqId: insertedReq.id,
        availableStock: 0,
        purchasedQty: 0,
        pendingQty: item.qty,
        status: 'Not Ordered',
      });
    }
  }

  await db
    .update(orders)
    .set({
      calcSnapshotJson: summary,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderId));

  return summary;
}

export async function resolveOrderCommonDetails(orderId: number, existingWindows?: Array<{ curtainType: string; mountType: string; unit: string }>) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw new Error('Order not found.');
  const wins =
    existingWindows ??
    (await db.select().from(windows).where(eq(windows.orderId, orderId)).orderBy(windows.id));
  const firstWin = wins[0];
  const defaults = await getDefaultOrderOptions();
  return {
    curtainType: order.commonCurtainType || firstWin?.curtainType || defaults.defaultCurtainType || CURTAIN_TYPES[0],
    mountType: order.commonMountType || firstWin?.mountType || defaults.defaultMountType || 'window',
    unit: order.measurementUnit || firstWin?.unit || defaults.defaultUnit || 'inches',
    isSaved: Boolean(order.commonCurtainType),
  };
}

function adjustPipeExtraForTypeAndMount(
  curtainType: string,
  mountType: string,
  currentPipeExtra: number
): number {
  if (
    mountType === 'wall_curtain' ||
    mountType === 'glass_curtain' ||
    curtainType.includes('Inside the Window')
  ) {
    return 0;
  }
  return currentPipeExtra === 0 ? 10 : Math.max(0, currentPipeExtra);
}

export async function updateOrderCommonDetails(
  actor: EmployeeRecord,
  orderId: number,
  input: {
    curtainType: string;
    mountType: string;
    unit: string;
    applyToWindows?: boolean;
  }
) {
  try {
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new Error('Order not found.');

    const nextCurtainType = input.curtainType;
    const nextMountType =
      input.mountType === 'wall_curtain' || input.mountType === 'glass_curtain'
        ? input.mountType
        : 'window';
    const nextUnit =
      input.unit === 'cm' || input.unit === 'feet' ? input.unit : 'inches';

    const orderWindows = await db
      .select()
      .from(windows)
      .where(eq(windows.orderId, orderId))
      .orderBy(windows.id);

    // If this order was a legacy order with no saved commonCurtainType yet,
    // persist the inferred baseline before applying changes so future diffs are accurate.
    const previousCommon = {
      curtainType: order.commonCurtainType || orderWindows[0]?.curtainType || CURTAIN_TYPES[0],
      mountType: order.commonMountType || orderWindows[0]?.mountType || 'window',
      unit: order.measurementUnit || orderWindows[0]?.unit || 'inches',
    };

    await db
      .update(orders)
      .set({
        commonCurtainType: nextCurtainType,
        commonMountType: nextMountType,
        measurementUnit: nextUnit,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId));

    let updatedCount = 0;
    let convertedCount = 0;

    if (input.applyToWindows !== false) {
      for (const win of orderWindows) {
        // Respect explicit overrides; never overwrite windows marked as Different
        if (win.hasCustomDetails) continue;

        const unitChanged = win.unit !== nextUnit;
        const nextWidth = unitChanged
          ? convertMeasurement(Number(win.width) || 0, win.unit, nextUnit)
          : Number(win.width) || 0;
        const nextHeight = unitChanged
          ? convertMeasurement(Number(win.height) || 0, win.unit, nextUnit)
          : Number(win.height) || 0;

        if (unitChanged && ((Number(win.width) || 0) > 0 || (Number(win.height) || 0) > 0)) {
          convertedCount += 1;
        }

        const typeOrMountChanged =
          win.curtainType !== nextCurtainType || win.mountType !== nextMountType;
        const nextPipeExtra = typeOrMountChanged
          ? adjustPipeExtraForTypeAndMount(
              nextCurtainType,
              nextMountType,
              Number(win.pipeExtraInches) || 0
            )
          : Number(win.pipeExtraInches) || 0;

        await db
          .update(windows)
          .set({
            curtainType: nextCurtainType,
            mountType: nextMountType,
            unit: nextUnit,
            width: nextWidth,
            height: nextHeight,
            pipeExtraInches: nextPipeExtra,
            hasCustomDetails: false,
            updatedAt: new Date(),
          })
          .where(eq(windows.id, win.id));

        updatedCount += 1;
      }
    }

    await syncOrderMaterialsAndSnapshot(orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order',
      entityId: String(orderId),
      action: 'update_common_details',
      summary: `Updated common details for order #${orderId} (${updatedCount} window(s) updated, ${convertedCount} size(s) converted)`,
      beforeJson: previousCommon,
      afterJson: { curtainType: nextCurtainType, mountType: nextMountType, unit: nextUnit },
    });

    return {
      commonDetails: {
        curtainType: nextCurtainType,
        mountType: nextMountType,
        unit: nextUnit,
        isSaved: true,
      },
      updatedCount,
      convertedCount,
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'Order not found.') throw error;
    console.error('Failed updating order common details:', error);
    throw new Error('Unable to update common details.', { cause: error });
  }
}

export async function listOrderWindowsWithCalc(orderId: number) {
  try {
    const orderWindows = await db
      .select()
      .from(windows)
      .where(eq(windows.orderId, orderId))
      .orderBy(windows.id);
    const profiles = await listCalculationProfiles();
    const profileMap = new Map<string, CalculationProfileConfig>();
    for (const p of profiles) {
      profileMap.set(p.curtainType, {
        curtainType: p.curtainType,
        fullnessRatio: p.fullnessRatio,
        fabricWidthInches: p.fabricWidthInches,
        fabricOrientation: p.fabricOrientation,
        hemAllowanceInches: p.hemAllowanceInches,
        headingAllowanceInches: p.headingAllowanceInches,
        bottomAllowanceInches: p.bottomAllowanceInches,
        patternRepeatInches: p.patternRepeatInches,
        clothBufferPct: p.clothBufferPct,
        pipeBufferInches: p.pipeBufferInches,
        accessoriesConfigJson: (p.accessoriesConfigJson || null) as CalculationProfileConfig['accessoriesConfigJson'],
        isConfigured: p.isConfigured,
        isCustom: Boolean(p.isCustom),
        isActive: p.isActive !== false,
        layerCount: p.layerCount || 1,
        frontHeading: p.frontHeading,
        backHeading: p.backHeading,
        formulaNotes: p.formulaNotes,
        defaultImageUrl: p.defaultImageUrl,
      });
    }

    const commonDetails = await resolveOrderCommonDetails(orderId, orderWindows);
    const defaultOrderOptions = await getDefaultOrderOptions();
    const { presets } = await listRingRunnerPresets();
    const summary = calculateOrderMaterials(orderWindows, profileMap);
    const enrichedWindows = orderWindows.map((w) => ({
      ...w,
      hasCustomDetails: Boolean(w.hasCustomDetails),
      photoCount: Number(w.photoCount || 0),
      firstPhotoThumbUrl: w.firstPhotoThumbUrl || null,
      liveCalculation: calculateWindowMaterials(w, profileMap.get(w.curtainType)),
    }));
    const defaultImagesByType = Object.fromEntries(
      profiles.map((p) => [p.curtainType, p.defaultImageUrl || null])
    );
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

    return {
      windows: enrichedWindows,
      summary,
      defaultImagesByType,
      commonDetails,
      defaultOrderOptions,
      curtainTypes,
      presets,
    };
  } catch (error) {
    console.error('Failed loading order windows:', error);
    throw new Error('Unable to load measurements for this order.', { cause: error });
  }
}

export async function generateRoomWindows(
  actor: EmployeeRecord,
  orderId: number,
  rooms: Array<{
    roomCategory: string;
    count: number;
    defaultCurtainType: string;
    unit: string;
    mountType?: string;
    pipeExtraInches?: number;
  }>,
  commonDetails?: {
    curtainType: string;
    mountType: string;
    unit: string;
  }
) {
  try {
    if (commonDetails) {
      const safeMount =
        commonDetails.mountType === 'wall_curtain' || commonDetails.mountType === 'glass_curtain'
          ? commonDetails.mountType
          : 'window';
      const safeUnit =
        commonDetails.unit === 'cm' || commonDetails.unit === 'feet'
          ? commonDetails.unit
          : 'inches';
      await db
        .update(orders)
        .set({
          commonCurtainType: commonDetails.curtainType,
          commonMountType: safeMount,
          measurementUnit: safeUnit,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId));
    }

    const existing = await db.select().from(windows).where(eq(windows.orderId, orderId));
    const roomCountsSoFar = new Map<string, number>();
    for (const w of existing) {
      roomCountsSoFar.set(w.roomCategory, (roomCountsSoFar.get(w.roomCategory) || 0) + 1);
    }

    const inserted: typeof existing = [];

    for (const room of rooms) {
      const cleanRoom = room.roomCategory.trim();
      const targetCount = Math.max(0, Math.min(50, Math.floor(room.count)));
      if (!cleanRoom || targetCount === 0) continue;
      const prefix = cleanRoom
        .split(/\s+/)
        .map((s) => s[0]?.toUpperCase() || 'W')
        .join('');
      const mountType =
        room.mountType === 'wall_curtain' || room.mountType === 'glass_curtain'
          ? room.mountType
          : 'window';
      const defaultExtra =
        typeof room.pipeExtraInches === 'number' && Number.isFinite(room.pipeExtraInches)
          ? Math.max(0, room.pipeExtraInches)
          : mountType === 'window' && !room.defaultCurtainType.includes('Inside the Window')
            ? 10
            : 0;

      for (let i = 1; i <= targetCount; i++) {
        const nextNum = (roomCountsSoFar.get(cleanRoom) || 0) + 1;
        roomCountsSoFar.set(cleanRoom, nextNum);
        const windowCode = `${prefix}-${nextNum}`;
        const [row] = await db
          .insert(windows)
          .values({
            orderId,
            roomCategory: cleanRoom,
            windowCode,
            curtainType: room.defaultCurtainType,
            mountType,
            hasCustomDetails: false,
            width: 0,
            height: 0,
            unit: room.unit || 'inches',
            pipeExtraInches: defaultExtra,
            bracketQty: 2,
            beltRequired: false,
            sideHookQty: 0,
            endCapQty: 2,
          })
          .returning();
        inserted.push(row);
      }
    }

    await syncOrderMaterialsAndSnapshot(orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(orderId),
      action: 'generate_windows',
      summary: `Generated ${inserted.length} window measurement cards for order #${orderId}`,
    });

    return inserted;
  } catch (error) {
    console.error('Failed generating room windows:', error);
    throw new Error('Unable to generate window cards.', { cause: error });
  }
}

export async function updateWindowMeasurement(
  windowId: number,
  updates: Partial<typeof windows.$inferInsert>
) {
  try {
    const [existing] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!existing) throw new Error('Window measurement not found.');

    const [updated] = await db
      .update(windows)
      .set({
        roomCategory: updates.roomCategory ?? existing.roomCategory,
        windowCode: updates.windowCode ?? existing.windowCode,
        curtainType: updates.curtainType ?? existing.curtainType,
        mountType: updates.mountType ?? existing.mountType,
        hasCustomDetails:
          updates.hasCustomDetails !== undefined
            ? Boolean(updates.hasCustomDetails)
            : Boolean(existing.hasCustomDetails),
        width: updates.width !== undefined ? Math.max(0, Number(updates.width) || 0) : existing.width,
        height: updates.height !== undefined ? Math.max(0, Number(updates.height) || 0) : existing.height,
        unit: updates.unit ?? existing.unit,
        pipeExtraInches:
          updates.pipeExtraInches !== undefined
            ? Math.max(0, Number(updates.pipeExtraInches))
            : existing.pipeExtraInches,
        pipeCatalogueItemId:
          updates.pipeCatalogueItemId !== undefined
            ? updates.pipeCatalogueItemId
            : existing.pipeCatalogueItemId,
        pipeName: updates.pipeName !== undefined ? updates.pipeName : existing.pipeName,
        bracketType: updates.bracketType !== undefined ? updates.bracketType : existing.bracketType,
        bracketCatalogueItemId:
          updates.bracketCatalogueItemId !== undefined
            ? updates.bracketCatalogueItemId
            : existing.bracketCatalogueItemId,
        bracketQty:
          updates.bracketQty !== undefined ? Number(updates.bracketQty) : existing.bracketQty,
        beltRequired:
          updates.beltRequired !== undefined ? Boolean(updates.beltRequired) : existing.beltRequired,
        sideHookQty:
          updates.sideHookQty !== undefined ? Number(updates.sideHookQty) : existing.sideHookQty,
        endCapType: updates.endCapType !== undefined ? updates.endCapType : existing.endCapType,
        endCapCatalogueItemId:
          updates.endCapCatalogueItemId !== undefined
            ? updates.endCapCatalogueItemId
            : existing.endCapCatalogueItemId,
        endCapQty:
          updates.endCapQty !== undefined ? Number(updates.endCapQty) : existing.endCapQty,
        frontCloth: updates.frontCloth !== undefined ? updates.frontCloth : existing.frontCloth,
        frontClothCatalogueItemId:
          updates.frontClothCatalogueItemId !== undefined
            ? updates.frontClothCatalogueItemId
            : existing.frontClothCatalogueItemId,
        frontClothImageUrl:
          updates.frontClothImageUrl !== undefined
            ? updates.frontClothImageUrl
            : existing.frontClothImageUrl,
        backCloth: updates.backCloth !== undefined ? updates.backCloth : existing.backCloth,
        backClothCatalogueItemId:
          updates.backClothCatalogueItemId !== undefined
            ? updates.backClothCatalogueItemId
            : existing.backClothCatalogueItemId,
        backClothImageUrl:
          updates.backClothImageUrl !== undefined
            ? updates.backClothImageUrl
            : existing.backClothImageUrl,
        cloth1: updates.cloth1 !== undefined ? updates.cloth1 : existing.cloth1,
        cloth1CatalogueItemId:
          updates.cloth1CatalogueItemId !== undefined
            ? updates.cloth1CatalogueItemId
            : existing.cloth1CatalogueItemId,
        cloth1ImageUrl:
          updates.cloth1ImageUrl !== undefined ? updates.cloth1ImageUrl : existing.cloth1ImageUrl,
        cloth2: updates.cloth2 !== undefined ? updates.cloth2 : existing.cloth2,
        cloth2CatalogueItemId:
          updates.cloth2CatalogueItemId !== undefined
            ? updates.cloth2CatalogueItemId
            : existing.cloth2CatalogueItemId,
        cloth2ImageUrl:
          updates.cloth2ImageUrl !== undefined ? updates.cloth2ImageUrl : existing.cloth2ImageUrl,
        cloth3: updates.cloth3 !== undefined ? updates.cloth3 : existing.cloth3,
        cloth3CatalogueItemId:
          updates.cloth3CatalogueItemId !== undefined
            ? updates.cloth3CatalogueItemId
            : existing.cloth3CatalogueItemId,
        cloth3ImageUrl:
          updates.cloth3ImageUrl !== undefined ? updates.cloth3ImageUrl : existing.cloth3ImageUrl,
        otherMaterialsJson:
          updates.otherMaterialsJson !== undefined
            ? updates.otherMaterialsJson
            : existing.otherMaterialsJson,
        hardwareConfigJson:
          updates.hardwareConfigJson !== undefined
            ? await resolveLayerPresetSnapshots(updates.hardwareConfigJson, false)
            : existing.hardwareConfigJson,
        notes: updates.notes !== undefined ? updates.notes : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(windows.id, windowId))
      .returning();

    await syncOrderMaterialsAndSnapshot(existing.orderId, true, false);
    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Window measurement not found.') throw error;
    console.error('Failed updating window:', error);
    throw new Error('Unable to save window measurement.', { cause: error });
  }
}

export async function duplicateWindowMeasurement(
  actor: EmployeeRecord,
  windowId: number,
  targetRoomCategory?: string
) {
  try {
    const [source] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!source) throw new Error('Source window not found.');

    const roomCategory = targetRoomCategory?.trim() || source.roomCategory;
    const sameOrderWindows = await db
      .select()
      .from(windows)
      .where(eq(windows.orderId, source.orderId));
    const roomCount = sameOrderWindows.filter((w) => w.roomCategory === roomCategory).length;
    const prefix = roomCategory
      .split(/\s+/)
      .map((s) => s[0]?.toUpperCase() || 'W')
      .join('');
    const windowCode = `${prefix}-${roomCount + 1}`;

    const [created] = await db
      .insert(windows)
      .values({
        orderId: source.orderId,
        roomCategory,
        windowCode,
        curtainType: source.curtainType,
        mountType: source.mountType,
        hasCustomDetails: Boolean(source.hasCustomDetails),
        width: source.width,
        height: source.height,
        unit: source.unit,
        pipeExtraInches: source.pipeExtraInches,
        pipeCatalogueItemId: source.pipeCatalogueItemId,
        pipeName: source.pipeName,
        bracketType: source.bracketType,
        bracketCatalogueItemId: source.bracketCatalogueItemId,
        bracketQty: source.bracketQty,
        beltRequired: source.beltRequired,
        sideHookQty: source.sideHookQty,
        endCapType: source.endCapType,
        endCapCatalogueItemId: source.endCapCatalogueItemId,
        endCapQty: source.endCapQty,
        frontCloth: source.frontCloth,
        frontClothCatalogueItemId: source.frontClothCatalogueItemId,
        frontClothImageUrl: source.frontClothImageUrl,
        backCloth: source.backCloth,
        backClothCatalogueItemId: source.backClothCatalogueItemId,
        backClothImageUrl: source.backClothImageUrl,
        cloth1: source.cloth1,
        cloth1CatalogueItemId: source.cloth1CatalogueItemId,
        cloth1ImageUrl: source.cloth1ImageUrl,
        cloth2: source.cloth2,
        cloth2CatalogueItemId: source.cloth2CatalogueItemId,
        cloth2ImageUrl: source.cloth2ImageUrl,
        cloth3: source.cloth3,
        cloth3CatalogueItemId: source.cloth3CatalogueItemId,
        cloth3ImageUrl: source.cloth3ImageUrl,
        otherMaterialsJson: source.otherMaterialsJson,
        hardwareConfigJson: source.hardwareConfigJson,
        // Never copy window photos (photoCount stays 0, firstPhotoThumbUrl stays null)
        photoCount: 0,
        firstPhotoThumbUrl: null,
        notes: source.notes,
      })
      .returning();

    await syncOrderMaterialsAndSnapshot(source.orderId, true, false);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(created.id),
      action: 'duplicate',
      summary: `Duplicated ${source.roomCategory} · ${source.windowCode} as ${created.roomCategory} · ${created.windowCode}`,
    });

    return created;
  } catch (error) {
    if (error instanceof Error && error.message === 'Source window not found.') throw error;
    console.error('Failed duplicating window:', error);
    throw new Error('Unable to duplicate window card.', { cause: error });
  }
}

export async function bulkApplyWindowTemplate(
  actor: EmployeeRecord,
  orderId: number,
  input: {
    sourceWindowId: number;
    targetWindowIds: number[];
    copyDimensions?: boolean;
    copyCloth?: boolean;
    copyTypeAndMount?: boolean;
    copyHardware?: boolean;
  }
) {
  try {
    const [source] = await db
      .select()
      .from(windows)
      .where(and(eq(windows.id, input.sourceWindowId), eq(windows.orderId, orderId)))
      .limit(1);
    if (!source) throw new Error('Source window not found in this order.');

    const cleanTargetIds = input.targetWindowIds.filter(
      (id) => Number.isInteger(id) && id > 0 && id !== source.id
    );
    if (cleanTargetIds.length === 0) {
      throw new Error('Select at least one target window to copy details into.');
    }

    const patch: Partial<typeof windows.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.copyDimensions !== false) {
      patch.width = source.width;
      patch.height = source.height;
      patch.unit = source.unit;
      patch.pipeExtraInches = source.pipeExtraInches;
    }
    if (input.copyTypeAndMount !== false) {
      patch.curtainType = source.curtainType;
      patch.mountType = source.mountType;
    }
    if (input.copyCloth !== false) {
      patch.frontCloth = source.frontCloth;
      patch.frontClothCatalogueItemId = source.frontClothCatalogueItemId;
      patch.frontClothImageUrl = source.frontClothImageUrl;
      patch.backCloth = source.backCloth;
      patch.backClothCatalogueItemId = source.backClothCatalogueItemId;
      patch.backClothImageUrl = source.backClothImageUrl;
      patch.cloth1 = source.cloth1;
      patch.cloth1CatalogueItemId = source.cloth1CatalogueItemId;
      patch.cloth1ImageUrl = source.cloth1ImageUrl;
      patch.cloth2 = source.cloth2;
      patch.cloth2CatalogueItemId = source.cloth2CatalogueItemId;
      patch.cloth2ImageUrl = source.cloth2ImageUrl;
      patch.cloth3 = source.cloth3;
      patch.cloth3CatalogueItemId = source.cloth3CatalogueItemId;
      patch.cloth3ImageUrl = source.cloth3ImageUrl;
    }
    if (input.copyHardware !== false) {
      patch.pipeCatalogueItemId = source.pipeCatalogueItemId;
      patch.pipeName = source.pipeName;
      patch.bracketType = source.bracketType;
      patch.bracketCatalogueItemId = source.bracketCatalogueItemId;
      patch.bracketQty = source.bracketQty;
      patch.beltRequired = source.beltRequired;
      patch.sideHookQty = source.sideHookQty;
      patch.endCapType = source.endCapType;
      patch.endCapCatalogueItemId = source.endCapCatalogueItemId;
      patch.endCapQty = source.endCapQty;
      patch.otherMaterialsJson = source.otherMaterialsJson;
      patch.hardwareConfigJson = source.hardwareConfigJson;
    }

    const commonDetails = await resolveOrderCommonDetails(orderId);
    let updatedCount = 0;
    for (const targetId of cleanTargetIds) {
      const [targetRow] = await db
        .select()
        .from(windows)
        .where(and(eq(windows.id, targetId), eq(windows.orderId, orderId)))
        .limit(1);
      if (!targetRow) continue;

      const nextCurtainType = patch.curtainType ?? targetRow.curtainType;
      const nextMountType = patch.mountType ?? targetRow.mountType;
      const nextUnit = patch.unit ?? targetRow.unit;
      const nextHasCustom =
        nextCurtainType !== commonDetails.curtainType ||
        nextMountType !== commonDetails.mountType ||
        nextUnit !== commonDetails.unit;

      const updatedRows = await db
        .update(windows)
        .set({
          ...patch,
          hasCustomDetails:
            input.copyTypeAndMount !== false || input.copyDimensions !== false
              ? nextHasCustom
              : Boolean(targetRow.hasCustomDetails),
        })
        .where(and(eq(windows.id, targetId), eq(windows.orderId, orderId)))
        .returning();
      updatedCount += updatedRows.length;
    }

    await syncOrderMaterialsAndSnapshot(orderId, true);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(orderId),
      action: 'bulk_copy',
      summary: `Copied specifications from ${source.windowCode} to ${updatedCount} window(s) in order #${orderId}`,
    });

    return { updatedCount };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('not found') || error.message.includes('Select at least one'))
    ) {
      throw error;
    }
    console.error('Failed bulk applying window template:', error);
    throw new Error('Unable to copy specifications across windows.', { cause: error });
  }
}

export async function deleteWindowMeasurement(actor: EmployeeRecord, windowId: number) {
  try {
    const [existing] = await db.select().from(windows).where(eq(windows.id, windowId)).limit(1);
    if (!existing) throw new Error('Window measurement not found.');

    await db.delete(windowPhotos).where(eq(windowPhotos.windowId, windowId));
    await db.delete(productionLogs).where(eq(productionLogs.windowId, windowId));
    await db.delete(fittingRecords).where(eq(fittingRecords.windowId, windowId));
    await db.delete(windows).where(eq(windows.id, windowId));

    await syncOrderMaterialsAndSnapshot(existing.orderId, true, false);
    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'window',
      entityId: String(windowId),
      action: 'delete',
      summary: `Deleted window ${existing.roomCategory} · ${existing.windowCode}`,
    });
    return { deleted: true };
  } catch (error) {
    if (error instanceof Error && error.message === 'Window measurement not found.') throw error;
    console.error('Failed deleting window:', error);
    throw new Error('Unable to delete window card.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 5. MATERIAL REQUIREMENTS & PROCUREMENT
// ---------------------------------------------------------------------------
export async function listOrderMaterialsAndProcurement(orderId: number) {
  try {
    const rows = await db
      .select({
        reqId: materialRequirements.id,
        orderId: materialRequirements.orderId,
        catalogueItemId: materialRequirements.catalogueItemId,
        category: materialRequirements.category,
        itemName: materialRequirements.itemName,
        calculatedQty: materialRequirements.calculatedQty,
        adjustedQty: materialRequirements.adjustedQty,
        unit: materialRequirements.unit,
        overrideReason: materialRequirements.overrideReason,
        procId: procurementItems.id,
        availableStock: procurementItems.availableStock,
        purchasedQty: procurementItems.purchasedQty,
        pendingQty: procurementItems.pendingQty,
        supplier: procurementItems.supplier,
        purchaseDate: procurementItems.purchaseDate,
        unitCostInr: procurementItems.unitCostInr,
        status: procurementItems.status,
        overrideReadyById: procurementItems.overrideReadyById,
      })
      .from(materialRequirements)
      .leftJoin(procurementItems, eq(procurementItems.materialReqId, materialRequirements.id))
      .where(eq(materialRequirements.orderId, orderId))
      .orderBy(materialRequirements.id);

    const allReady =
      rows.length > 0 &&
      rows.every(
        (r) => r.status === 'Received' || r.status === 'Completed' || Boolean(r.overrideReadyById)
      );

    return { items: rows, readyForProduction: allReady };
  } catch (error) {
    console.error('Failed loading procurement items:', error);
    throw new Error('Unable to load material procurement list.', { cause: error });
  }
}

export async function overrideMaterialQuantity(
  actor: EmployeeRecord,
  reqId: number,
  adjustedQty: number,
  reason: string
) {
  try {
    const [existing] = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.id, reqId))
      .limit(1);
    if (!existing) throw new Error('Material requirement not found.');

    const [updated] = await db
      .update(materialRequirements)
      .set({
        adjustedQty,
        overrideReason: reason.trim(),
        updatedById: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(materialRequirements.id, reqId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'material_requirement',
      entityId: String(reqId),
      action: 'override_quantity',
      summary: `Adjusted ${existing.itemName} qty from ${existing.calculatedQty} to ${adjustedQty} (${reason})`,
      beforeJson: { calculatedQty: existing.calculatedQty, adjustedQty: existing.adjustedQty },
      afterJson: { adjustedQty, reason },
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Material requirement not found.') throw error;
    console.error('Failed overriding material qty:', error);
    throw new Error('Unable to adjust material quantity.', { cause: error });
  }
}

export async function updateProcurementItem(
  procId: number,
  input: {
    availableStock?: number;
    purchasedQty?: number;
    supplier?: string | null;
    purchaseDate?: string | null;
    unitCostInr?: number;
    status?: string;
  }
) {
  try {
    const [existing] = await db
      .select()
      .from(procurementItems)
      .where(eq(procurementItems.id, procId))
      .limit(1);
    if (!existing) throw new Error('Procurement item not found.');

    const [req] = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.id, existing.materialReqId))
      .limit(1);

    const requiredQty = req?.adjustedQty ?? req?.calculatedQty ?? 0;
    const stock = input.availableStock ?? existing.availableStock;
    const purchased = input.purchasedQty ?? existing.purchasedQty;
    const pendingQty = Math.max(0, Math.round((requiredQty - stock - purchased) * 100) / 100);

    const [updated] = await db
      .update(procurementItems)
      .set({
        availableStock: stock,
        purchasedQty: purchased,
        pendingQty,
        supplier: input.supplier !== undefined ? input.supplier : existing.supplier,
        purchaseDate:
          input.purchaseDate !== undefined ? input.purchaseDate : existing.purchaseDate,
        unitCostInr:
          input.unitCostInr !== undefined ? Math.max(0, Math.round(input.unitCostInr)) : existing.unitCostInr,
        status: input.status ?? existing.status,
        updatedAt: new Date(),
      })
      .where(eq(procurementItems.id, procId))
      .returning();

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Procurement item not found.') throw error;
    console.error('Failed updating procurement item:', error);
    throw new Error('Unable to update procurement record.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 6. PRODUCTION (CUTTING, STITCHING, PACKING) & FITTING
// ---------------------------------------------------------------------------
export async function listProductionStageQueue(stage: 'cutting' | 'stitching' | 'packing') {
  try {
    const orderRows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        requirementDate: orders.requirementDate,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allWindows = await db.select().from(windows).orderBy(windows.id);
    const logs = await db
      .select({
        id: productionLogs.id,
        orderId: productionLogs.orderId,
        windowId: productionLogs.windowId,
        stage: productionLogs.stage,
        status: productionLogs.status,
        assignedToId: productionLogs.assignedToId,
        checklistJson: productionLogs.checklistJson,
        notes: productionLogs.notes,
        startedAt: productionLogs.startedAt,
        completedAt: productionLogs.completedAt,
        assignedToName: employees.name,
      })
      .from(productionLogs)
      .leftJoin(employees, eq(productionLogs.assignedToId, employees.id))
      .where(eq(productionLogs.stage, stage));

    return orderRows.map((o) => ({
      ...o,
      windows: allWindows.filter((w) => w.orderId === o.orderId),
      logs: logs.filter((l) => l.orderId === o.orderId),
    }));
  } catch (error) {
    console.error('Failed loading production queue:', error);
    throw new Error('Unable to load production workflow.', { cause: error });
  }
}

export async function upsertProductionLog(input: {
  orderId: number;
  windowId?: number | null;
  stage: 'cutting' | 'stitching' | 'packing';
  status: 'Pending' | 'In Progress' | 'Completed';
  assignedToId?: number | null;
  checklistJson?: unknown;
  notes?: string | null;
}) {
  try {
    const condition = input.windowId
      ? and(
          eq(productionLogs.orderId, input.orderId),
          eq(productionLogs.windowId, input.windowId),
          eq(productionLogs.stage, input.stage)
        )
      : and(
          eq(productionLogs.orderId, input.orderId),
          eq(productionLogs.stage, input.stage),
          sql`${productionLogs.windowId} IS NULL`
        );

    const existing = await db.select().from(productionLogs).where(condition).limit(1);

    const now = new Date();
    if (existing.length > 0) {
      const [updated] = await db
        .update(productionLogs)
        .set({
          status: input.status,
          assignedToId:
            input.assignedToId !== undefined ? input.assignedToId : existing[0].assignedToId,
          checklistJson:
            input.checklistJson !== undefined ? input.checklistJson : existing[0].checklistJson,
          notes: input.notes !== undefined ? input.notes : existing[0].notes,
          startedAt:
            input.status === 'In Progress' && !existing[0].startedAt
              ? now
              : existing[0].startedAt,
          completedAt: input.status === 'Completed' ? now : null,
          updatedAt: now,
        })
        .where(eq(productionLogs.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(productionLogs)
      .values({
        orderId: input.orderId,
        windowId: input.windowId ?? null,
        stage: input.stage,
        status: input.status,
        assignedToId: input.assignedToId ?? null,
        checklistJson: input.checklistJson ?? null,
        notes: input.notes ?? null,
        startedAt: input.status !== 'Pending' ? now : null,
        completedAt: input.status === 'Completed' ? now : null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving production log:', error);
    throw new Error('Unable to update production status.', { cause: error });
  }
}

export async function listFittingQueue() {
  try {
    const orderRows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        requirementDate: orders.requirementDate,
        materialCostInr: orders.materialCostInr,
        stitchingChargeInr: orders.stitchingChargeInr,
        fittingChargeInr: orders.fittingChargeInr,
        additionalChargesInr: orders.additionalChargesInr,
        discountInr: orders.discountInr,
        advanceTotalInr: orders.advanceTotalInr,
        totalPaidInr: orders.totalPaidInr,
        totalOrderValueInr: orders.totalOrderValueInr,
        customerCode: customers.customerCode,
        customerName: customers.name,
        customerPhone: customers.primaryPhone,
        homeTagSnapshot: orders.homeTagSnapshot,
        homeAddressSnapshot: orders.homeAddressSnapshot,
        homeFlatDetailsSnapshot: orders.homeFlatDetailsSnapshot,
        homeGpsLatSnapshot: orders.homeGpsLatSnapshot,
        homeGpsLngSnapshot: orders.homeGpsLngSnapshot,
        homeMapsUrlSnapshot: orders.homeMapsUrlSnapshot,
        customerAddress: customers.address,
        customerFlatDetails: customers.flatDetails,
        customerGpsLat: customers.gpsLat,
        customerGpsLng: customers.gpsLng,
        customerMapsUrl: customers.mapsUrl,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allWindows = await db.select().from(windows).orderBy(windows.id);
    const allMaterials = await db.select().from(materialRequirements);
    const allFittings = await db.select().from(fittingRecords);

    return orderRows.map((o) => ({
      ...o,
      homeTag: o.homeTagSnapshot || 'Home 1',
      customerAddress: o.homeAddressSnapshot || o.customerAddress,
      customerFlatDetails: o.homeFlatDetailsSnapshot ?? o.customerFlatDetails,
      customerGpsLat: o.homeGpsLatSnapshot ?? o.customerGpsLat,
      customerGpsLng: o.homeGpsLngSnapshot ?? o.customerGpsLng,
      customerMapsUrl: o.homeMapsUrlSnapshot ?? o.customerMapsUrl,
      windows: allWindows.filter((w) => w.orderId === o.orderId),
      materials: allMaterials.filter((m) => m.orderId === o.orderId),
      fittings: allFittings.filter((f) => f.orderId === o.orderId),
    }));
  } catch (error) {
    console.error('Failed loading fitting queue:', error);
    throw new Error('Unable to load fitting records.', { cause: error });
  }
}

export async function upsertFittingRecord(input: {
  orderId: number;
  windowId?: number | null;
  scheduledDate?: string | null;
  status: 'Pending' | 'Scheduled' | 'In Progress' | 'Completed';
  carriedChecklistJson?: unknown;
  installedById?: number | null;
  notes?: string | null;
}) {
  try {
    const condition = input.windowId
      ? and(eq(fittingRecords.orderId, input.orderId), eq(fittingRecords.windowId, input.windowId))
      : and(eq(fittingRecords.orderId, input.orderId), sql`${fittingRecords.windowId} IS NULL`);

    const existing = await db.select().from(fittingRecords).where(condition).limit(1);
    const now = new Date();

    if (existing.length > 0) {
      const [updated] = await db
        .update(fittingRecords)
        .set({
          scheduledDate:
            input.scheduledDate !== undefined ? input.scheduledDate : existing[0].scheduledDate,
          status: input.status,
          carriedChecklistJson:
            input.carriedChecklistJson !== undefined
              ? input.carriedChecklistJson
              : existing[0].carriedChecklistJson,
          installedById:
            input.installedById !== undefined ? input.installedById : existing[0].installedById,
          notes: input.notes !== undefined ? input.notes : existing[0].notes,
          completedAt: input.status === 'Completed' ? now : null,
          updatedAt: now,
        })
        .where(eq(fittingRecords.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(fittingRecords)
      .values({
        orderId: input.orderId,
        windowId: input.windowId ?? null,
        scheduledDate: input.scheduledDate ?? null,
        status: input.status,
        carriedChecklistJson: input.carriedChecklistJson ?? null,
        installedById: input.installedById ?? null,
        notes: input.notes ?? null,
        completedAt: input.status === 'Completed' ? now : null,
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Failed saving fitting record:', error);
    throw new Error('Unable to update fitting status.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 7. BILLING, PAYMENTS, PRICING SETTINGS, EXPENSES & PROFIT
// ---------------------------------------------------------------------------
export async function listOrderPayments(orderId: number) {
  try {
    const rows = await db
      .select({
        id: payments.id,
        orderId: payments.orderId,
        amountInr: payments.amountInr,
        paymentType: payments.paymentType,
        method: payments.method,
        paymentDate: payments.paymentDate,
        transactionRef: payments.transactionRef,
        notes: payments.notes,
        createdAt: payments.createdAt,
        recordedByName: employees.name,
      })
      .from(payments)
      .leftJoin(employees, eq(payments.recordedById, employees.id))
      .where(eq(payments.orderId, orderId))
      .orderBy(desc(payments.createdAt));

    return rows;
  } catch (error) {
    console.error('Failed listing payments:', error);
    throw new Error('Unable to load payment history.', { cause: error });
  }
}

export async function recordOrderPayment(
  actor: EmployeeRecord,
  input: {
    orderId: number;
    amountInr: number;
    paymentType: 'advance' | 'installment' | 'final';
    method: string;
    paymentDate: string;
    transactionRef?: string | null;
    notes?: string | null;
  }
) {
  try {
    const cleanAmount = Math.round(input.amountInr);
    if (cleanAmount <= 0) throw new Error('Payment amount must be greater than zero.');

    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    if (!order) throw new Error('Order not found.');

    // Duplicate transaction ref check if provided
    if (input.transactionRef?.trim()) {
      const dup = await db
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, input.orderId),
            eq(payments.transactionRef, input.transactionRef.trim())
          )
        )
        .limit(1);
      if (dup.length > 0) {
        throw new Error('A payment with this transaction reference is already recorded for this order.');
      }
    }

    const [created] = await db
      .insert(payments)
      .values({
        orderId: input.orderId,
        amountInr: cleanAmount,
        paymentType: input.paymentType,
        method: input.method,
        paymentDate: input.paymentDate,
        transactionRef: input.transactionRef?.trim() || null,
        notes: input.notes?.trim() || null,
        recordedById: actor.id,
      })
      .returning();

    // Recompute totals directly from payments ledger so advances & payments are never double-counted
    const [agg] = await db
      .select({
        totalPaid: sql<number>`coalesce(sum(${payments.amountInr}), 0)`,
        totalAdvance: sql<number>`coalesce(sum(case when ${payments.paymentType} = 'advance' then ${payments.amountInr} else 0 end), 0)`,
      })
      .from(payments)
      .where(eq(payments.orderId, input.orderId));

    const [updatedOrder] = await db
      .update(orders)
      .set({
        advanceTotalInr: Number(agg?.totalAdvance ?? 0),
        totalPaidInr: Number(agg?.totalPaid ?? 0),
        updatedAt: new Date(),
      })
      .where(eq(orders.id, input.orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'payment',
      entityId: String(created.id),
      action: 'record_payment',
      summary: `Recorded ${input.paymentType} payment of INR ${cleanAmount} via ${input.method} for ${order.orderNumber}`,
    });

    return { payment: created, order: updatedOrder };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('greater than zero') ||
        error.message.includes('already recorded') ||
        error.message === 'Order not found.')
    ) {
      throw error;
    }
    console.error('Failed recording payment:', error);
    throw new Error('Unable to record payment.', { cause: error });
  }
}

export async function listPricingSettings() {
  try {
    return await db.select().from(pricingSettings).orderBy(pricingSettings.category, pricingSettings.id);
  } catch (error) {
    console.error('Failed listing pricing settings:', error);
    throw new Error('Unable to load pricing settings.', { cause: error });
  }
}

export async function upsertPricingSetting(
  actor: EmployeeRecord,
  input: {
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
) {
  try {
    const cleanKey = input.itemKey.trim().toLowerCase();
    const safePurchase = normalizeOptionalPrice(input.purchaseCostInr, 'Purchase cost');
    const safeSelling = normalizeOptionalPrice(input.sellingRateInr, 'Selling price');
    const safeMargin = normalizeOptionalMargin(input.defaultMarginPct);
    const catId =
      typeof input.catalogueItemId === 'number' &&
      Number.isInteger(input.catalogueItemId) &&
      input.catalogueItemId > 0
        ? input.catalogueItemId
        : null;

    const [existing] = await db
      .select()
      .from(pricingSettings)
      .where(eq(pricingSettings.itemKey, cleanKey))
      .limit(1);

    const [saved] = await db
      .insert(pricingSettings)
      .values({
        catalogueItemId: catId ?? existing?.catalogueItemId ?? null,
        category: input.category,
        itemKey: cleanKey,
        displayName: input.displayName.trim(),
        unit: input.unit,
        purchaseCostInr: safePurchase,
        sellingRateInr: safeSelling,
        defaultMarginPct: safeMargin,
        isConfigured: input.isConfigured,
        updatedById: actor.id,
      })
      .onConflictDoUpdate({
        target: pricingSettings.itemKey,
        set: {
          catalogueItemId: catId ?? existing?.catalogueItemId ?? null,
          category: input.category,
          displayName: input.displayName.trim(),
          unit: input.unit,
          purchaseCostInr: safePurchase,
          sellingRateInr: safeSelling,
          defaultMarginPct: safeMargin,
          isConfigured: input.isConfigured,
          updatedById: actor.id,
          updatedAt: new Date(),
        },
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'pricing_setting',
      entityId: String(saved.id),
      action: 'upsert',
      summary: `Updated pricing rule for ${saved.displayName} (Sell: INR ${saved.sellingRateInr ?? 0})`,
    });

    return saved;
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error) throw error;
    console.error('Failed saving pricing setting:', error);
    throw new Error('Unable to save pricing rate.', { cause: error });
  }
}

export async function updateOrderPricingBreakdown(
  actor: EmployeeRecord,
  orderId: number,
  input: {
    materialCostInr: number;
    stitchingChargeInr: number;
    fittingChargeInr: number;
    additionalChargesInr: number;
    discountInr: number;
  }
) {
  try {
    const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!existing) throw new Error('Order not found.');

    const totalOrderValueInr = calculateNetOrderTotal(input);
    const [updated] = await db
      .update(orders)
      .set({
        materialCostInr: Math.max(0, Math.round(input.materialCostInr)),
        stitchingChargeInr: Math.max(0, Math.round(input.stitchingChargeInr)),
        fittingChargeInr: Math.max(0, Math.round(input.fittingChargeInr)),
        additionalChargesInr: Math.max(0, Math.round(input.additionalChargesInr)),
        discountInr: Math.max(0, Math.round(input.discountInr)),
        totalOrderValueInr,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'order_pricing',
      entityId: String(orderId),
      action: 'update_pricing',
      summary: `Updated pricing for ${existing.orderNumber} (Total: INR ${totalOrderValueInr})`,
      beforeJson: { totalOrderValueInr: existing.totalOrderValueInr },
      afterJson: { ...input, totalOrderValueInr },
    });

    return updated;
  } catch (error) {
    if (error instanceof Error && error.message === 'Order not found.') throw error;
    console.error('Failed updating order pricing:', error);
    throw new Error('Unable to save order pricing.', { cause: error });
  }
}

export async function estimateOrderPrice(orderId: number) {
  try {
    const reqs = await db
      .select()
      .from(materialRequirements)
      .where(eq(materialRequirements.orderId, orderId));
    const settings = await listPricingSettings();
    const byKey = new Map<string, PricingSettingInput>();
    const byCatalogueId = new Map<number, PricingSettingInput>();
    for (const s of settings) {
      byKey.set(s.itemKey.toLowerCase(), s);
      if (typeof s.catalogueItemId === 'number' && s.catalogueItemId > 0) {
        byCatalogueId.set(s.catalogueItemId, s);
      }
    }

    return computeOrderPricingEstimate(
      reqs.map((r) => ({
        catalogueItemId: r.catalogueItemId ?? null,
        category: r.category,
        itemName: r.itemName,
        qty: r.adjustedQty ?? r.calculatedQty,
        unit: r.unit,
      })),
      byKey,
      byCatalogueId
    );
  } catch (error) {
    console.error('Failed estimating order price:', error);
    throw new Error('Unable to estimate order pricing.', { cause: error });
  }
}

export async function getOrderEstimateDiagnostics(orderId: number) {
  const orderWindows = await db
    .select({
      id: windows.id,
      curtainType: windows.curtainType,
      width: windows.width,
      height: windows.height,
      calcResultJson: windows.calcResultJson,
    })
    .from(windows)
    .where(eq(windows.orderId, orderId));

  const profiles = await listCalculationProfiles();
  const profileConfiguredMap = new Map<string, boolean>();
  for (const p of profiles) {
    profileConfiguredMap.set(p.curtainType, Boolean(p.isConfigured));
  }

  const measuredWindows = orderWindows.filter((w) => w.width > 0 && w.height > 0);
  const measuredWindowsCount = measuredWindows.length;

  const unconfiguredCurtainTypes = Array.from(
    new Set(
      orderWindows
        .map((w) => w.curtainType)
        .filter((ct) => !profileConfiguredMap.get(ct))
    )
  );

  let uncalculatedWindowCount = 0;
  let configuredButUncalculatedCount = 0;
  for (const w of measuredWindows) {
    const calc = w.calcResultJson as { configured?: boolean } | null;
    const profileReady = Boolean(profileConfiguredMap.get(w.curtainType));
    if (!profileReady) {
      uncalculatedWindowCount += 1;
    } else if (!calc?.configured) {
      uncalculatedWindowCount += 1;
      configuredButUncalculatedCount += 1;
    }
  }

  const needsRecalculate = configuredButUncalculatedCount > 0;

  return {
    windowCount: orderWindows.length,
    measuredWindowsCount,
    uncalculatedWindowCount,
    unconfiguredCurtainTypes,
    needsRecalculate,
    isIncomplete: unconfiguredCurtainTypes.length > 0 || needsRecalculate,
  };
}

export async function createExpenseRecord(
  actor: EmployeeRecord,
  input: {
    orderId?: number | null;
    category: string;
    description: string;
    amountInr: number;
    expenseDate: string;
  }
) {
  try {
    const [created] = await db
      .insert(orderExpenses)
      .values({
        orderId: input.orderId ?? null,
        category: input.category,
        description: input.description.trim(),
        amountInr: Math.max(0, Math.round(input.amountInr)),
        expenseDate: input.expenseDate,
        recordedById: actor.id,
      })
      .returning();

    await recordAuditLog({
      employeeId: actor.id,
      entityType: 'expense',
      entityId: String(created.id),
      action: 'create',
      summary: `Recorded ${created.category} expense of INR ${created.amountInr}: ${created.description}`,
    });

    return created;
  } catch (error) {
    console.error('Failed recording expense:', error);
    throw new Error('Unable to record expense.', { cause: error });
  }
}

export async function getSalaryAllocationMethod(): Promise<SalaryAllocationMethod> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, 'salary_allocation_method'))
    .limit(1);
  const val = (rows[0]?.valueJson as { method?: SalaryAllocationMethod } | undefined)?.method;
  return val || 'equal_per_order';
}

export async function setSalaryAllocationMethod(
  actor: EmployeeRecord,
  method: SalaryAllocationMethod
) {
  await db
    .insert(appSettings)
    .values({
      settingKey: 'salary_allocation_method',
      valueJson: { method },
      updatedById: actor.id,
    })
    .onConflictDoUpdate({
      target: appSettings.settingKey,
      set: {
        valueJson: { method },
        updatedById: actor.id,
        updatedAt: new Date(),
      },
    });

  await recordAuditLog({
    employeeId: actor.id,
    entityType: 'app_settings',
    entityId: 'salary_allocation_method',
    action: 'update',
    summary: `Changed salary allocation method to ${method}`,
  });

  return method;
}

export async function getProfitAndFinancialReport() {
  try {
    const allOrders = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        enquiryDate: orders.enquiryDate,
        status: orders.status,
        totalOrderValueInr: orders.totalOrderValueInr,
        totalPaidInr: orders.totalPaidInr,
        customerName: customers.name,
      })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(ne(orders.status, 'cancelled'))
      .orderBy(desc(orders.createdAt));

    const allProc = await db.select().from(procurementItems);
    const allReqs = await db.select().from(materialRequirements);
    const allExpenses = await db.select().from(orderExpenses).orderBy(desc(orderExpenses.createdAt));
    const activeEmps = await db
      .select({ salaryMonthly: employees.salaryMonthly })
      .from(employees)
      .where(eq(employees.isActive, true));

    const totalMonthlyPayrollInr = activeEmps.reduce((sum, e) => sum + e.salaryMonthly, 0);
    const allocationMethod = await getSalaryAllocationMethod();
    const salaryByOrder = allocateMonthlySalariesToOrders({
      method: allocationMethod,
      totalMonthlyPayrollInr,
      orders: allOrders,
    });

    const reqMap = new Map<number, typeof allReqs[number]>();
    for (const r of allReqs) reqMap.set(r.id, r);

    const orderBreakdown = allOrders.map((o) => {
      const procCost = allProc
        .filter((p) => p.orderId === o.id)
        .reduce((sum, p) => {
          const req = reqMap.get(p.materialReqId);
          const qty = p.purchasedQty > 0 ? p.purchasedQty : (req?.adjustedQty ?? req?.calculatedQty ?? 0);
          return sum + Math.round(qty * p.unitCostInr);
        }, 0);

      const expensesForOrder = allExpenses.filter((e) => e.orderId === o.id);
      const directOtherExpenses = expensesForOrder.reduce((sum, e) => sum + e.amountInr, 0);
      const allocatedSalaryInr = salaryByOrder.get(o.id) ?? 0;

      const grossProfitInr = o.totalOrderValueInr - procCost;
      const netProfitInr = o.totalOrderValueInr - (procCost + directOtherExpenses + allocatedSalaryInr);
      const outstandingInr = Math.max(0, o.totalOrderValueInr - o.totalPaidInr);

      return {
        ...o,
        procurementCostInr: procCost,
        directExpensesInr: directOtherExpenses,
        allocatedSalaryInr,
        grossProfitInr,
        netProfitInr,
        outstandingInr,
      };
    });

    const generalExpenses = allExpenses
      .filter((e) => !e.orderId)
      .reduce((sum, e) => sum + e.amountInr, 0);

    const totalRevenueInr = orderBreakdown.reduce((s, o) => s + o.totalOrderValueInr, 0);
    const totalCollectedInr = orderBreakdown.reduce((s, o) => s + o.totalPaidInr, 0);
    const totalOutstandingInr = orderBreakdown.reduce((s, o) => s + o.outstandingInr, 0);
    const totalProcurementCostInr = orderBreakdown.reduce((s, o) => s + o.procurementCostInr, 0);
    const totalOrderExpensesInr = orderBreakdown.reduce((s, o) => s + o.directExpensesInr, 0);
    const totalExpensesInr =
      totalProcurementCostInr +
      totalOrderExpensesInr +
      generalExpenses +
      (allocationMethod === 'none' ? 0 : totalMonthlyPayrollInr);
    const totalGrossProfitInr = totalRevenueInr - totalProcurementCostInr;
    const totalNetProfitInr = totalRevenueInr - totalExpensesInr;

    return {
      allocationMethod,
      totalMonthlyPayrollInr,
      summary: {
        totalRevenueInr,
        totalCollectedInr,
        totalOutstandingInr,
        totalProcurementCostInr,
        totalOrderExpensesInr,
        generalExpensesInr: generalExpenses,
        totalExpensesInr,
        totalGrossProfitInr,
        totalNetProfitInr,
      },
      orders: orderBreakdown,
      expenses: allExpenses,
    };
  } catch (error) {
    console.error('Failed building profit report:', error);
    throw new Error('Unable to compute profit report.', { cause: error });
  }
}

// ---------------------------------------------------------------------------
// 8. REPORTS & GLOBAL SEARCH
// ---------------------------------------------------------------------------
export async function generateReportDataset(reportType: string) {
  try {
    if (reportType === 'orders' || reportType === 'outstanding') {
      const { orders: orderRows } = await listCustomersAndOrders();
      if (reportType === 'outstanding') {
        return orderRows.filter((o) => o.totalOrderValueInr - o.totalPaidInr > 0);
      }
      return orderRows;
    }
    if (reportType === 'measurements') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          roomCategory: windows.roomCategory,
          windowCode: windows.windowCode,
          curtainType: windows.curtainType,
          width: windows.width,
          height: windows.height,
          unit: windows.unit,
          cloth1: windows.cloth1,
          cloth2: windows.cloth2,
          cloth3: windows.cloth3,
        })
        .from(windows)
        .innerJoin(orders, eq(windows.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id));
    }
    if (reportType === 'materials' || reportType === 'procurement') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          category: materialRequirements.category,
          itemName: materialRequirements.itemName,
          calculatedQty: materialRequirements.calculatedQty,
          adjustedQty: materialRequirements.adjustedQty,
          unit: materialRequirements.unit,
          availableStock: procurementItems.availableStock,
          purchasedQty: procurementItems.purchasedQty,
          pendingQty: procurementItems.pendingQty,
          supplier: procurementItems.supplier,
          status: procurementItems.status,
        })
        .from(materialRequirements)
        .innerJoin(orders, eq(materialRequirements.orderId, orders.id))
        .leftJoin(procurementItems, eq(procurementItems.materialReqId, materialRequirements.id));
    }
    if (reportType === 'production') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          stage: productionLogs.stage,
          status: productionLogs.status,
          notes: productionLogs.notes,
          startedAt: productionLogs.startedAt,
          completedAt: productionLogs.completedAt,
        })
        .from(productionLogs)
        .innerJoin(orders, eq(productionLogs.orderId, orders.id));
    }
    if (reportType === 'fitting') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          scheduledDate: fittingRecords.scheduledDate,
          status: fittingRecords.status,
          notes: fittingRecords.notes,
          completedAt: fittingRecords.completedAt,
        })
        .from(fittingRecords)
        .innerJoin(orders, eq(fittingRecords.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id));
    }
    if (reportType === 'payments') {
      return await db
        .select({
          orderNumber: orders.orderNumber,
          customerName: customers.name,
          amountInr: payments.amountInr,
          paymentType: payments.paymentType,
          method: payments.method,
          paymentDate: payments.paymentDate,
          transactionRef: payments.transactionRef,
        })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .innerJoin(customers, eq(orders.customerId, customers.id))
        .orderBy(desc(payments.createdAt));
    }
    if (reportType === 'expenses') {
      return await db.select().from(orderExpenses).orderBy(desc(orderExpenses.createdAt));
    }
    if (reportType === 'profit') {
      const profit = await getProfitAndFinancialReport();
      return profit.orders;
    }

    return [];
  } catch (error) {
    console.error('Failed generating report dataset:', error);
    throw new Error('Unable to generate report.', { cause: error });
  }
}

export async function globalSearchRecords(query: string) {
  try {
    await ensureCustomersMigrated();
    const { customers: matchedCustomers } = await listCustomersWithHomes(query);
    const { orders: matchedOrders } = await listCustomersAndOrders({ search: query });

    return {
      customers: matchedCustomers.slice(0, 10),
      orders: matchedOrders.slice(0, 10).map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        customerCode: o.customerCode,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        homeTag: o.homeTag,
        homeAddress: o.homeAddress,
      })),
    };
  } catch (error) {
    console.error('Global search failed:', error);
    throw new Error('Search failed.', { cause: error });
  }
}
