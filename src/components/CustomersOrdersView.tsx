import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Camera,
  ExternalLink,
  MapPin,
  Phone,
  Plus,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';
import { ORDER_STATUSES, type ModuleKey } from '../shared/rbac';
import { StickyNotepad } from './StickyNotepad';

export interface CustomerRecord {
  id: number;
  name: string;
  primaryPhone: string;
  altPhone: string | null;
  address: string;
  flatDetails: string | null;
  photoUrl: string | null;
  gpsLat: number | null;
  gpsLng: number | null;
  mapsUrl: string | null;
}

export interface OrderRecord {
  id: number;
  orderNumber: string;
  customerId: number;
  enquiryDate: string;
  siteVisitDate: string | null;
  requirementDate: string | null;
  status: string;
  pendingActivity: string;
  assignedToId: number | null;
  measurementUnit: string;
  totalOrderValueInr: number;
  totalPaidInr: number;
  advanceTotalInr: number;
  updatedAt: string;
  customerName: string;
  customerPhone: string;
  customerAltPhone: string | null;
  customerAddress: string;
  customerFlatDetails: string | null;
  customerPhotoUrl: string | null;
  customerGpsLat: number | null;
  customerGpsLng: number | null;
  customerMapsUrl: string | null;
  assignedEmployeeName: string | null;
}

interface CustomersOrdersViewProps {
  onOpenMeasurements: (orderId: number) => void;
  onNavigateModule: (moduleKey: ModuleKey) => void;
}

export const CustomersOrdersView: React.FC<CustomersOrdersViewProps> = ({
  onOpenMeasurements,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [employees, setEmployees] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ongoing');
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Selected Order Detail Drawer
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);

  // New Customer / Order Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [customerMode, setCustomerMode] = useState<'new' | 'existing'>('new');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAltPhone, setCustAltPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custFlat, setCustFlat] = useState('');
  const [custPhoto, setCustPhoto] = useState<string | null>(null);
  const [gpsLat, setGpsLat] = useState<number | null>(null);
  const [gpsLng, setGpsLng] = useState<number | null>(null);
  const [mapsUrl, setMapsUrl] = useState('');
  const [enquiryDate, setEnquiryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [siteVisitDate, setSiteVisitDate] = useState('');
  const [requirementDate, setRequirementDate] = useState('');
  const [pendingActivity, setPendingActivity] = useState('Schedule site visit');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const [coRes, empRes] = await Promise.all([
        fetch('/api/customers-orders', { headers }),
        fetch('/api/employees', { headers }).catch(() => null),
      ]);
      const coBody = await coRes.json();
      if (!coRes.ok) throw new Error(coBody.error || 'Failed to load orders.');
      setCustomers(coBody.customers || []);
      setOrders(coBody.orders || []);
      await cacheRecords('customers_orders', coBody);

      if (empRes && empRes.ok) {
        const empBody = await empRes.json();
        setEmployees(empBody.employees || []);
      }
    } catch (err: unknown) {
      const cached = await getCachedRecords<{
        customers: CustomerRecord[];
        orders: OrderRecord[];
      }>('customers_orders');
      if (cached?.data) {
        setCustomers(cached.data.customers || []);
        setOrders(cached.data.orders || []);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load orders.');
      }
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const duplicateCustomerMatch = useMemo(() => {
    const clean = custPhone.trim();
    if (!clean || customerMode !== 'new') return null;
    return customers.find((c) => c.primaryPhone.trim() === clean) || null;
  }, [custPhone, customerMode, customers]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter === 'ongoing' && (o.status === 'completed' || o.status === 'cancelled')) {
        return false;
      }
      if (statusFilter !== 'all' && statusFilter !== 'ongoing' && o.status !== statusFilter) {
        return false;
      }
      if (employeeFilter && String(o.assignedToId) !== employeeFilter) return false;
      if (dateFrom && o.enquiryDate < dateFrom) return false;
      if (dateTo && o.enquiryDate > dateTo) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hit =
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          o.customerAddress.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [dateFrom, dateTo, employeeFilter, orders, search, statusFilter]);

  const handleCaptureLocation = () => {
    if (!navigator.geolocation) {
      setError('Device geolocation is not supported on this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setGpsLat(lat);
        setGpsLng(lng);
        setMapsUrl(`https://www.google.com/maps?q=${lat},${lng}`);
      },
      () => {
        setError('Unable to read GPS location. Please allow location permission.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        setCustPhoto(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      let customerIdToUse = Number(selectedCustomerId);

      if (!navigator.onLine) {
        if (customerMode === 'existing' && customerIdToUse > 0) {
          await enqueueOfflineMutation({
            type: 'create_order',
            label: `New order for customer #${customerIdToUse}`,
            endpoint: '/api/orders',
            method: 'POST',
            payload: {
              customerId: customerIdToUse,
              enquiryDate,
              siteVisitDate: siteVisitDate || null,
              requirementDate: requirementDate || null,
              pendingActivity,
            },
          });
        } else {
          await enqueueOfflineMutation({
            type: 'create_customer',
            label: `Register customer ${custName}`,
            endpoint: '/api/customers',
            method: 'POST',
            payload: {
              name: custName,
              primaryPhone: custPhone,
              altPhone: custAltPhone || null,
              address: custAddress,
              flatDetails: custFlat || null,
              photoUrl: custPhoto,
              gpsLat,
              gpsLng,
              mapsUrl: mapsUrl || null,
            },
          });
        }
        setShowCreateModal(false);
        setError('Saved to offline queue. Connect to the internet to sync and generate order ID.');
        setSaving(false);
        return;
      }

      const headers = await getAuthHeaders();

      if (customerMode === 'new') {
        const cRes = await fetch('/api/customers', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: custName,
            primaryPhone: custPhone,
            altPhone: custAltPhone || null,
            address: custAddress,
            flatDetails: custFlat || null,
            photoUrl: custPhoto,
            gpsLat,
            gpsLng,
            mapsUrl: mapsUrl || null,
          }),
        });
        const cBody = await cRes.json();
        if (!cRes.ok) throw new Error(cBody.error || 'Failed to register customer.');
        customerIdToUse = cBody.customer.id;
      }

      const oRes = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerId: customerIdToUse,
          enquiryDate,
          siteVisitDate: siteVisitDate || null,
          requirementDate: requirementDate || null,
          status: 'new_enquiry',
          pendingActivity,
        }),
      });
      const oBody = await oRes.json();
      if (!oRes.ok) throw new Error(oBody.error || 'Failed to create order.');

      setShowCreateModal(false);
      setCustName('');
      setCustPhone('');
      setCustAltPhone('');
      setCustAddress('');
      setCustFlat('');
      setCustPhoto(null);
      setGpsLat(null);
      setGpsLng(null);
      setMapsUrl('');
      await loadData();

      // Redirect employee directly into the newly created order workflow
      if (canAccess('measurements', 'canEdit')) {
        onOpenMeasurements(oBody.order.id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save customer/order.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateOrderStatus = async (order: OrderRecord, nextStatus: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/orders/${order.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          status: nextStatus,
          expectedUpdatedAt: order.updatedAt,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to update status.');
      await loadData();
      setSelectedOrder((prev) => (prev ? { ...prev, status: nextStatus } : null));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update order status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#1C1917]">
            Customers &amp; Orders
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Manage enquiries, site visits, GPS locations, ongoing orders, and customer sticky notes.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1">
          <button
            type="button"
            onClick={() => setStatusFilter('ongoing')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              statusFilter === 'ongoing' ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
            }`}
          >
            Ongoing
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('completed')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              statusFilter === 'completed' ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
            }`}
          >
            Completed
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              statusFilter === 'all' ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E]'
            }`}
          >
            All History
          </button>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E4DFD5] bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, customer name, phone, address..."
            className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] pl-9 pr-3 py-2 text-sm text-[#1C1917] min-h-[40px]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917] min-h-[40px]"
        >
          <option value="ongoing">Status: Ongoing</option>
          <option value="all">Status: All</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>

        <select
          value={employeeFilter}
          onChange={(e) => setEmployeeFilter(e.target.value)}
          className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm text-[#1C1917] min-h-[40px]"
        >
          <option value="">All Employees</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-2 font-mono text-xs text-[#1C1917] min-h-[40px]"
            aria-label="Enquiry date from"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-2 font-mono text-xs text-[#1C1917] min-h-[40px]"
            aria-label="Enquiry date to"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          {error}
        </div>
      )}

      {/* Orders List */}
      {loading ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
          Loading customer orders...
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center space-y-3">
          <p className="text-base font-medium text-[#1C1917]">No matching orders found</p>
          <p className="text-sm text-[#57534E]">
            Use the + button to register a new customer enquiry and site visit.
          </p>
          {canAccess('customers', 'canCreate') && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857]"
            >
              <UserPlus className="h-4 w-4" />
              <span>Add First Customer &amp; Order</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredOrders.map((order) => (
            <div
              key={order.id}
              onClick={() => setSelectedOrder(order)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setSelectedOrder(order)}
              className="cursor-pointer rounded-xl border border-[#E4DFD5] bg-white p-5 transition-colors hover:border-[#065F46]"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#E4DFD5] pb-3">
                <div>
                  <p className="font-mono text-xs font-semibold text-[#065F46]">
                    {order.orderNumber}
                  </p>
                  <h3 className="mt-0.5 font-display text-base font-semibold text-[#1C1917]">
                    {order.customerName}
                  </h3>
                </div>
                <span className="text-xs font-medium capitalize text-[#1C1917]">
                  {order.status.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="mt-3 space-y-1.5 text-xs text-[#57534E]">
                <p className="flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono text-[#1C1917]">{order.customerPhone}</span>
                  {order.requirementDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Req: {order.requirementDate}</span>
                    </>
                  )}
                </p>
                <p className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="line-clamp-2">{order.customerAddress}</span>
                </p>
                <p className="pt-1 text-[#1C1917]">
                  Pending: <span className="font-medium">{order.pendingActivity}</span>
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Floating Add (+) Button */}
      {(canAccess('customers', 'canCreate') || canAccess('orders', 'canCreate')) && (
        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          aria-label="Add new customer or order"
          className="fixed bottom-20 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#065F46] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#047857] lg:bottom-8 lg:right-8"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {/* Order Detail & Sticky Notepad Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#E4DFD5] pb-4">
              <div>
                <p className="font-mono text-xs font-semibold text-[#065F46]">
                  {selectedOrder.orderNumber}
                </p>
                <h3 className="mt-0.5 font-display text-xl font-bold text-[#1C1917]">
                  {selectedOrder.customerName}
                </h3>
                <p className="mt-1 text-xs text-[#57534E]">
                  {selectedOrder.customerPhone}
                  {selectedOrder.customerAltPhone ? ` · Alt: ${selectedOrder.customerAltPhone}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="rounded-lg p-2 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 sm:grid-cols-2 text-sm">
                <div>
                  <p className="text-xs font-medium text-[#57534E]">Site Address</p>
                  <p className="mt-1 text-[#1C1917]">{selectedOrder.customerAddress}</p>
                  {selectedOrder.customerFlatDetails && (
                    <p className="mt-0.5 text-xs text-[#57534E]">
                      {selectedOrder.customerFlatDetails}
                    </p>
                  )}
                  {selectedOrder.customerMapsUrl &&
                    (selectedOrder.customerMapsUrl.startsWith('https://') ||
                      selectedOrder.customerMapsUrl.startsWith('http://')) && (
                      <a
                        href={selectedOrder.customerMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#065F46] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open in Google Maps</span>
                      </a>
                    )}
                </div>

                <div>
                  <p className="text-xs font-medium text-[#57534E]">Schedule &amp; Status</p>
                  <p className="mt-1 font-mono text-xs text-[#1C1917]">
                    Enquiry: {selectedOrder.enquiryDate}
                  </p>
                  {selectedOrder.siteVisitDate && (
                    <p className="font-mono text-xs text-[#1C1917]">
                      Site Visit: {selectedOrder.siteVisitDate}
                    </p>
                  )}
                  {selectedOrder.requirementDate && (
                    <p className="font-mono text-xs text-[#1C1917]">
                      Required: {selectedOrder.requirementDate}
                    </p>
                  )}
                  <div className="mt-2">
                    <select
                      value={selectedOrder.status}
                      disabled={!canAccess('orders', 'canEdit')}
                      onChange={(e) => void handleUpdateOrderStatus(selectedOrder, e.target.value)}
                      className="w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1C1917]"
                    >
                      {ORDER_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {selectedOrder.customerPhotoUrl && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-[#57534E]">
                    House / Apartment Photograph
                  </p>
                  <img
                    src={selectedOrder.customerPhotoUrl}
                    alt={`${selectedOrder.customerName} residence`}
                    className="max-h-48 w-full rounded-xl border border-[#E4DFD5] object-cover"
                  />
                </div>
              )}

              {canAccess('measurements') && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedOrder.id;
                    setSelectedOrder(null);
                    onOpenMeasurements(id);
                  }}
                  className="flex w-full items-center justify-between rounded-xl bg-[#065F46] px-4 py-3 text-sm font-semibold text-white hover:bg-[#047857]"
                >
                  <span>Open Curtain Measurement Sheet</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}

              <StickyNotepad customerId={selectedOrder.customerId} orderId={selectedOrder.id} />
            </div>
          </div>
        </div>
      )}

      {/* New Customer / Order Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3.5">
              <h3 className="font-display text-lg font-bold text-[#1C1917]">
                New Customer &amp; Order Registration
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex gap-2 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1 w-fit">
              <button
                type="button"
                onClick={() => setCustomerMode('new')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  customerMode === 'new' ? 'bg-white text-[#1C1917]' : 'text-[#57534E]'
                }`}
              >
                New Customer
              </button>
              <button
                type="button"
                onClick={() => setCustomerMode('existing')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  customerMode === 'existing' ? 'bg-white text-[#1C1917]' : 'text-[#57534E]'
                }`}
              >
                Existing Customer ({customers.length})
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateSubmit(e)} className="mt-4 space-y-4">
              {customerMode === 'existing' ? (
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">
                    Select Existing Customer
                  </label>
                  <select
                    required
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="">Choose customer...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} — {c.primaryPhone} ({c.address})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Customer Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Primary Phone *
                      </label>
                      <input
                        type="tel"
                        required
                        value={custPhone}
                        onChange={(e) => setCustPhone(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  {duplicateCustomerMatch && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      <span>
                        Existing customer found with this phone:{' '}
                        <strong>{duplicateCustomerMatch.name}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerMode('existing');
                          setSelectedCustomerId(String(duplicateCustomerMatch.id));
                        }}
                        className="rounded-md bg-amber-900 px-2.5 py-1 text-white"
                      >
                        Use Existing
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Alternate Phone
                      </label>
                      <input
                        type="tel"
                        value={custAltPhone}
                        onChange={(e) => setCustAltPhone(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Flat / Apartment &amp; Rooms
                      </label>
                      <input
                        type="text"
                        value={custFlat}
                        onChange={(e) => setCustFlat(e.target.value)}
                        placeholder="e.g. Flat 4B, 3BHK"
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">
                      Complete Address *
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={custAddress}
                      onChange={(e) => setCustAddress(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-[#1C1917]">
                        GPS &amp; Google Maps Location
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleCaptureLocation}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1C1917] hover:border-[#065F46]"
                        >
                          <MapPin className="h-3.5 w-3.5 text-[#065F46]" />
                          <span>Capture Device GPS</span>
                        </button>
                        {gpsLat !== null && (
                          <span className="self-center font-mono text-[11px] text-[#065F46]">
                            {gpsLat}, {gpsLng}
                          </span>
                        )}
                      </div>
                      <input
                        type="url"
                        value={mapsUrl}
                        onChange={(e) => setMapsUrl(e.target.value)}
                        placeholder="https://maps.google.com/..."
                        className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-xs"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-[#1C1917]">
                        House / Apartment Photo
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1C1917] hover:border-[#065F46]">
                        <Camera className="h-3.5 w-3.5 text-[#065F46]" />
                        <span>{custPhoto ? 'Change Photo' : 'Upload / Capture Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={handlePhotoUpload}
                          className="hidden"
                        />
                      </label>
                      {custPhoto && (
                        <img
                          src={custPhoto}
                          alt="Preview"
                          className="h-16 w-28 rounded-lg border border-[#E4DFD5] object-cover"
                        />
                      )}
                    </div>
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 gap-4 border-t border-[#E4DFD5] pt-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">Enquiry Date *</label>
                  <input
                    type="date"
                    required
                    value={enquiryDate}
                    onChange={(e) => setEnquiryDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">
                    Site Visit Date
                  </label>
                  <input
                    type="date"
                    value={siteVisitDate}
                    onChange={(e) => setSiteVisitDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">
                    Requirement Date
                  </label>
                  <input
                    type="date"
                    value={requirementDate}
                    onChange={(e) => setRequirementDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1C1917]">
                  Next Pending Activity
                </label>
                <input
                  type="text"
                  value={pendingActivity}
                  onChange={(e) => setPendingActivity(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-3 border-t border-[#E4DFD5] pt-4">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#065F46] px-5 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Create Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
