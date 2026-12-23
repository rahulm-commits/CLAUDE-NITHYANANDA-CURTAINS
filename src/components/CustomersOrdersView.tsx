import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  ExternalLink,
  Home,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';
import {
  extractPhoneSearchDigits,
  formatPhoneDisplay,
  getPhoneHref,
  getWhatsAppHref,
  sanitizePhoneInput,
  validateAndNormalizePhone,
} from '../shared/phone';
import { ORDER_STATUSES, type ModuleKey } from '../shared/rbac';
import {
  CustomerDetailDrawer,
  type CustomerHomeRecord,
  type CustomerSummaryRecord,
} from './CustomerDetailDrawer';
import { PhoneInput } from './PhoneInput';
import { StickyNotepad } from './StickyNotepad';

export type CustomerRecord = CustomerSummaryRecord;

export interface OrderRecord {
  id: number;
  orderNumber: string;
  customerId: number;
  customerCode: string;
  homeId: number | null;
  homeTag: string;
  homeAddress: string;
  homeLandmark: string | null;
  homeFlatDetails: string | null;
  homeMapsUrl: string | null;
  enquiryDate: string;
  siteVisitDate: string | null;
  requirementDate: string | null;
  status: string;
  pendingActivity: string;
  assignedToId: number | null;
  measurementUnit: string;
  totalOrderValueInr?: number;
  totalPaidInr: number;
  advanceTotalInr: number;
  updatedAt: string;
  customerName: string;
  customerPhone: string;
  customerAltPhone: string | null;
  customerPhoneNeedsCorrection?: boolean;
  customerAddress: string;
  customerFlatDetails: string | null;
  customerPhotoUrl: string | null;
  customerGpsLat: number | null;
  customerGpsLng: number | null;
  customerMapsUrl: string | null;
  assignedEmployeeName: string | null;
}

interface PossibleDuplicateGroup {
  phone: string;
  customers: Array<{
    id: number;
    customerCode: string | null;
    name: string;
    primaryPhone: string;
  }>;
}

interface CustomersOrdersViewProps {
  onOpenMeasurements: (orderId: number) => void;
  onNavigateModule: (moduleKey: ModuleKey) => void;
}

function compressPhoto(file: File, onDone: (dataUrl: string) => void) {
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
      onDone(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}

function customerMatchesQuery(c: CustomerRecord, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const qDigits = extractPhoneSearchDigits(q);
  const pDigits = extractPhoneSearchDigits(c.primaryPhone);
  const aDigits = extractPhoneSearchDigits(c.altPhone || '');
  return (
    (c.customerCode || '').toLowerCase().includes(q) ||
    c.name.toLowerCase().includes(q) ||
    c.primaryPhone.toLowerCase().includes(q) ||
    (c.altPhone || '').toLowerCase().includes(q) ||
    (qDigits.length >= 3 && (pDigits.includes(qDigits) || aDigits.includes(qDigits))) ||
    (c.homes || []).some(
      (h) =>
        h.tag.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        (h.landmark || '').toLowerCase().includes(q)
    )
  );
}

export const CustomersOrdersView: React.FC<CustomersOrdersViewProps> = ({
  onOpenMeasurements,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [activeTab, setActiveTab] = useState<'orders' | 'customers'>('orders');
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [possibleDuplicates, setPossibleDuplicates] = useState<PossibleDuplicateGroup[]>([]);
  const [employees, setEmployees] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ongoing');
  const [employeeFilter, setEmployeeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Drawers
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [selectedCustomerDetailId, setSelectedCustomerDetailId] = useState<number | null>(null);

  // New Customer / Order Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [modalStep, setModalStep] = useState<'find' | 'existing' | 'new'>('find');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalErrorField, setModalErrorField] = useState<
    'custName' | 'custPhone' | 'custAltPhone' | 'custAddress' | 'newHomeAddress' | null
  >(null);
  const modalScrollRef = useRef<HTMLDivElement | null>(null);
  const custNameRef = useRef<HTMLInputElement | null>(null);
  const custPhoneRef = useRef<HTMLInputElement | null>(null);
  const custAltPhoneRef = useRef<HTMLInputElement | null>(null);
  const custAddressRef = useRef<HTMLTextAreaElement | null>(null);
  const newHomeAddressRef = useRef<HTMLTextAreaElement | null>(null);
  const [finderQuery, setFinderQuery] = useState('');
  const [chosenCustomer, setChosenCustomer] = useState<CustomerRecord | null>(null);
  const [selectedHomeId, setSelectedHomeId] = useState<string>('');
  const [addingInlineHome, setAddingInlineHome] = useState(false);

  // Inline new home fields (for existing customer)
  const [newHomeTag, setNewHomeTag] = useState('');
  const [newHomeAddress, setNewHomeAddress] = useState('');
  const [newHomeLandmark, setNewHomeLandmark] = useState('');
  const [newHomeFlat, setNewHomeFlat] = useState('');
  const [newHomeNotes, setNewHomeNotes] = useState('');
  const [newHomeGpsLat, setNewHomeGpsLat] = useState<number | null>(null);
  const [newHomeGpsLng, setNewHomeGpsLng] = useState<number | null>(null);
  const [newHomeMapsUrl, setNewHomeMapsUrl] = useState('');
  const [newHomePhoto, setNewHomePhoto] = useState<string | null>(null);

  // New customer fields
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAltPhone, setCustAltPhone] = useState('');
  const [custNotes, setCustNotes] = useState('');
  const [custHomeTag, setCustHomeTag] = useState('Home 1');
  const [custAddress, setCustAddress] = useState('');
  const [custLandmark, setCustLandmark] = useState('');
  const [custFlat, setCustFlat] = useState('');
  const [custHomeNotes, setCustHomeNotes] = useState('');
  const [custPhoto, setCustPhoto] = useState<string | null>(null);
  const [gpsLat, setGpsLat] = useState<number | null>(null);
  const [gpsLng, setGpsLng] = useState<number | null>(null);
  const [mapsUrl, setMapsUrl] = useState('');
  const [serverDupCustomer, setServerDupCustomer] = useState<CustomerRecord | null>(null);

  // Order fields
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
      setPossibleDuplicates(coBody.possibleDuplicates || []);
      await cacheRecords('customers_orders', coBody);

      if (empRes && empRes.ok) {
        const empBody = await empRes.json();
        setEmployees(empBody.employees || []);
      }
    } catch (err: unknown) {
      const cached = await getCachedRecords<{
        customers: CustomerRecord[];
        orders: OrderRecord[];
        possibleDuplicates?: PossibleDuplicateGroup[];
      }>('customers_orders');
      if (cached?.data) {
        setCustomers(cached.data.customers || []);
        setOrders(cached.data.orders || []);
        setPossibleDuplicates(cached.data.possibleDuplicates || []);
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

  const resetModalForms = () => {
    setModalError(null);
    setFinderQuery('');
    setChosenCustomer(null);
    setSelectedHomeId('');
    setAddingInlineHome(false);
    setNewHomeTag('');
    setNewHomeAddress('');
    setNewHomeLandmark('');
    setNewHomeFlat('');
    setNewHomeNotes('');
    setNewHomeGpsLat(null);
    setNewHomeGpsLng(null);
    setNewHomeMapsUrl('');
    setNewHomePhoto(null);
    setCustName('');
    setCustPhone('');
    setCustAltPhone('');
    setCustNotes('');
    setCustHomeTag('Home 1');
    setCustAddress('');
    setCustLandmark('');
    setCustFlat('');
    setCustHomeNotes('');
    setCustPhoto(null);
    setGpsLat(null);
    setGpsLng(null);
    setMapsUrl('');
    setServerDupCustomer(null);
    setEnquiryDate(new Date().toISOString().slice(0, 10));
    setSiteVisitDate('');
    setRequirementDate('');
    setPendingActivity('Schedule site visit');
  };

  const openNewOrderModal = (preselectedCustomer?: CustomerRecord, preselectedHomeId?: number) => {
    resetModalForms();
    if (preselectedCustomer) {
      setChosenCustomer(preselectedCustomer);
      const activeHomes = (preselectedCustomer.homes || []).filter((h) => h.isActive !== false);
      const defaultId = preselectedHomeId ?? activeHomes[0]?.id;
      setSelectedHomeId(defaultId ? String(defaultId) : '');
      setModalStep('existing');
    } else {
      setModalStep('find');
    }
    setShowCreateModal(true);
  };

  const duplicateCustomerMatch = useMemo(() => {
    if (modalStep !== 'new') return null;
    if (serverDupCustomer) return serverDupCustomer;
    const res = validateAndNormalizePhone(custPhone, { required: true });
    if (!res.ok || !res.value) return null;
    return (
      customers.find((c) => {
        const cRes = validateAndNormalizePhone(c.primaryPhone, { required: true });
        return cRes.ok && cRes.value === res.value;
      }) || null
    );
  }, [custPhone, modalStep, customers, serverDupCustomer]);

  const finderResults = useMemo(() => {
    if (!finderQuery.trim()) return customers.slice(0, 8);
    return customers.filter((c) => customerMatchesQuery(c, finderQuery)).slice(0, 12);
  }, [customers, finderQuery]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearch.trim()) return customers;
    return customers.filter((c) => customerMatchesQuery(c, customerSearch));
  }, [customers, customerSearch]);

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
        const qDigits = extractPhoneSearchDigits(q);
        const pDigits = extractPhoneSearchDigits(o.customerPhone);
        const hit =
          o.orderNumber.toLowerCase().includes(q) ||
          (o.customerCode || '').toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          o.customerPhone.toLowerCase().includes(q) ||
          (qDigits.length >= 3 && pDigits.includes(qDigits)) ||
          (o.homeTag || '').toLowerCase().includes(q) ||
          (o.homeAddress || o.customerAddress).toLowerCase().includes(q) ||
          (o.homeLandmark || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [dateFrom, dateTo, employeeFilter, orders, search, statusFilter]);

  const handleChooseExistingCustomer = (c: CustomerRecord, openAddHome = false) => {
    setChosenCustomer(c);
    setModalError(null);
    setServerDupCustomer(null);
    const activeHomes = (c.homes || []).filter((h) => h.isActive !== false);
    setSelectedHomeId(activeHomes[0]?.id ? String(activeHomes[0].id) : '');
    setAddingInlineHome(openAddHome || activeHomes.length === 0);
    setModalStep('existing');
  };

  const handleStartNewFromFinder = () => {
    const q = finderQuery.trim();
    resetModalForms();
    if (q) {
      const digitsOnly = q.replace(/[\s+\-().]/g, '');
      if (/^\d{6,13}$/.test(digitsOnly)) {
        setCustPhone(sanitizePhoneInput(q));
      } else {
        setCustName(q);
      }
    }
    setModalStep('new');
  };

  const handleCaptureLocation = (target: 'new_customer' | 'inline_home') => {
    if (!navigator.geolocation) {
      setModalError('Device geolocation is not supported on this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const url = `https://www.google.com/maps?q=${lat},${lng}`;
        if (target === 'new_customer') {
          setGpsLat(lat);
          setGpsLng(lng);
          setMapsUrl(url);
        } else {
          setNewHomeGpsLat(lat);
          setNewHomeGpsLng(lng);
          setNewHomeMapsUrl(url);
        }
      },
      () => {
        setModalError('Unable to read GPS location. Please allow location permission.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const focusModalInvalidField = (
    message: string,
    field: 'custName' | 'custPhone' | 'custAltPhone' | 'custAddress' | 'newHomeAddress' | null,
    targetRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  ) => {
    setModalError(message);
    setModalErrorField(field);
    requestAnimationFrame(() => {
      const el = targetRef?.current;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus({ preventScroll: true });
      } else if (modalScrollRef.current) {
        modalScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setModalErrorField(null);
    setServerDupCustomer(null);

    // Client-side validation with explicit scroll & focus before submitting
    if (modalStep === 'new') {
      if (!custName.trim()) {
        focusModalInvalidField('Please enter the customer name.', 'custName', custNameRef);
        return;
      }
      const pCheck = validateAndNormalizePhone(custPhone, { required: true });
      if (!pCheck.ok) {
        focusModalInvalidField(pCheck.error, 'custPhone', custPhoneRef);
        return;
      }
      const aCheck = validateAndNormalizePhone(custAltPhone, { required: false });
      if (!aCheck.ok) {
        focusModalInvalidField(aCheck.error, 'custAltPhone', custAltPhoneRef);
        return;
      }
      if (!custAddress.trim()) {
        focusModalInvalidField('Please enter the complete address.', 'custAddress', custAddressRef);
        return;
      }
    } else if (modalStep === 'existing' && addingInlineHome) {
      if (!newHomeAddress.trim()) {
        focusModalInvalidField(
          'Please enter the new home address.',
          'newHomeAddress',
          newHomeAddressRef
        );
        return;
      }
    }

    setSaving(true);

    try {
      let customerIdToUse = chosenCustomer?.id || 0;
      let homeIdToUse = selectedHomeId ? Number(selectedHomeId) : undefined;

      if (!navigator.onLine) {
        if (modalStep === 'existing' && customerIdToUse > 0) {
          await enqueueOfflineMutation({
            type: 'create_order',
            label: `New order for customer #${customerIdToUse}`,
            endpoint: '/api/orders',
            method: 'POST',
            payload: {
              customerId: customerIdToUse,
              homeId: homeIdToUse,
              enquiryDate,
              siteVisitDate: siteVisitDate || null,
              requirementDate: requirementDate || null,
              pendingActivity,
            },
          });
        } else {
          const pCheck = validateAndNormalizePhone(custPhone, { required: true });
          if (!pCheck.ok) throw new Error(pCheck.error);
          const aCheck = validateAndNormalizePhone(custAltPhone, { required: false });
          if (!aCheck.ok) throw new Error(aCheck.error);
          await enqueueOfflineMutation({
            type: 'create_customer',
            label: `Register customer ${custName}`,
            endpoint: '/api/customers',
            method: 'POST',
            payload: {
              name: custName,
              primaryPhone: pCheck.value,
              altPhone: aCheck.value,
              notes: custNotes || null,
              homeTag: custHomeTag || 'Home 1',
              address: custAddress,
              landmark: custLandmark || null,
              flatDetails: custFlat || null,
              homeNotes: custHomeNotes || null,
              photoUrl: custPhoto,
              gpsLat,
              gpsLng,
              mapsUrl: mapsUrl || null,
            },
          });
        }
        setShowCreateModal(false);
        setError('Saved to offline queue. Connect to the internet to sync and generate order ID.');
        return;
      }

      const headers = await getAuthHeaders();

      if (modalStep === 'new') {
        const pCheck = validateAndNormalizePhone(custPhone, { required: true });
        if (!pCheck.ok) throw new Error(pCheck.error);
        const aCheck = validateAndNormalizePhone(custAltPhone, { required: false });
        if (!aCheck.ok) throw new Error(aCheck.error);

        const cRes = await fetch('/api/customers', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: custName.trim(),
            primaryPhone: pCheck.value,
            altPhone: aCheck.value,
            notes: custNotes.trim() || null,
            homeTag: custHomeTag.trim() || 'Home 1',
            address: custAddress.trim(),
            landmark: custLandmark.trim() || null,
            flatDetails: custFlat.trim() || null,
            homeNotes: custHomeNotes.trim() || null,
            photoUrl: custPhoto,
            gpsLat,
            gpsLng,
            mapsUrl: mapsUrl.trim() || null,
          }),
        });
        const cBody = await cRes.json();
        if (!cRes.ok) {
          if (cRes.status === 409 && cBody.duplicateCustomer) {
            setServerDupCustomer(cBody.duplicateCustomer);
          }
          throw new Error(cBody.error || 'Failed to register customer.');
        }
        customerIdToUse = cBody.customer.id;
        homeIdToUse = cBody.customer.defaultHomeId || cBody.customer.homes?.[0]?.id;
      } else if (modalStep === 'existing' && addingInlineHome) {
        if (!customerIdToUse) throw new Error('Choose a customer first.');
        if (!newHomeAddress.trim()) throw new Error('Enter the new home address.');
        const hRes = await fetch(`/api/customers/${customerIdToUse}/homes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tag: newHomeTag.trim() || undefined,
            address: newHomeAddress.trim(),
            landmark: newHomeLandmark.trim() || null,
            flatDetails: newHomeFlat.trim() || null,
            notes: newHomeNotes.trim() || null,
            gpsLat: newHomeGpsLat,
            gpsLng: newHomeGpsLng,
            mapsUrl: newHomeMapsUrl.trim() || null,
            photoUrl: newHomePhoto,
          }),
        });
        const hBody = await hRes.json();
        if (!hRes.ok) throw new Error(hBody.error || 'Failed to add new home.');
        homeIdToUse = hBody.home.id;
      }

      const oRes = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          customerId: customerIdToUse,
          homeId: homeIdToUse,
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
      resetModalForms();
      await loadData();

      if (canAccess('measurements', 'canEdit')) {
        onOpenMeasurements(oBody.order.id);
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Unable to save customer/order.');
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

  const activeHomesForChosen: CustomerHomeRecord[] = useMemo(() => {
    if (!chosenCustomer) return [];
    return (chosenCustomer.homes || []).filter((h) => h.isActive !== false);
  }, [chosenCustomer]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#1C1917]">
            Customers &amp; Orders
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Manage saved customers, multiple homes, enquiries, site visits, and orders.
          </p>
        </div>

        {/* Clear Top View Switcher: Orders | Customers */}
        <div className="flex items-center gap-1 rounded-lg border border-[#E4DFD5] bg-[#F2EFE9] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors min-h-[38px] ${
              activeTab === 'orders'
                ? 'bg-white text-[#1C1917] shadow-xs'
                : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            Orders ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('customers')}
            className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-semibold transition-colors min-h-[38px] ${
              activeTab === 'customers'
                ? 'bg-white text-[#1C1917] shadow-xs'
                : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Customers ({customers.length})</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          {error}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: ORDERS                                                     */}
      {/* ================================================================= */}
      {activeTab === 'orders' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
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
                  statusFilter === 'completed'
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E]'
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

          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E4DFD5] bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order #, customer ID, name, phone, home..."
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

          {loading ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Loading customer orders...
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center space-y-3">
              <p className="text-base font-medium text-[#1C1917]">No matching orders found</p>
              <p className="text-sm text-[#57534E]">
                Use the + button to register a new customer enquiry or add an order for an existing
                customer.
              </p>
              {(canAccess('customers', 'canCreate') || canAccess('orders', 'canCreate')) && (
                <button
                  type="button"
                  onClick={() => openNewOrderModal()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857]"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Add Customer / Order</span>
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
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#065F46]">
                          {order.orderNumber}
                        </span>
                        <span className="font-mono text-[11px] text-[#57534E]">
                          {order.customerCode}
                        </span>
                      </div>
                      <h3 className="mt-0.5 font-display text-base font-semibold text-[#1C1917] break-words">
                        {order.customerName}
                      </h3>
                    </div>
                    <span className="shrink-0 text-xs font-medium capitalize text-[#1C1917]">
                      {order.status.replace(/_/g, ' ')}
                    </span>
                  </div>

                  <div className="mt-3 space-y-1.5 text-xs text-[#57534E]">
                    <p className="flex flex-wrap items-center gap-2">
                      <Phone className="h-3.5 w-3.5 shrink-0" />
                      <span className="font-mono text-[#1C1917]">
                        {formatPhoneDisplay(order.customerPhone)}
                      </span>
                      {order.customerPhoneNeedsCorrection && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                          Phone needs correction
                        </span>
                      )}
                      {order.requirementDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Req: {order.requirementDate}</span>
                        </>
                      )}
                    </p>
                    <p className="flex items-start gap-2">
                      <Home className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#065F46]" />
                      <span className="min-w-0 break-words">
                        <strong className="font-medium text-[#1C1917]">{order.homeTag}</strong> —{' '}
                        {order.homeAddress || order.customerAddress}
                      </span>
                    </p>
                    <p className="pt-1 text-[#1C1917]">
                      Pending: <span className="font-medium">{order.pendingActivity}</span>
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ================================================================= */}
      {/* TAB 2: SAVED CUSTOMERS                                            */}
      {/* ================================================================= */}
      {activeTab === 'customers' && (
        <div className="space-y-4">
          {possibleDuplicates.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                <span>Possible duplicate customers found (same phone, different names)</span>
              </p>
              {possibleDuplicates.map((g) => (
                <p key={g.phone}>
                  <span className="font-mono font-medium">{formatPhoneDisplay(g.phone)}</span>:{' '}
                  {g.customers.map((c) => `${c.name} (${c.customerCode || '#' + c.id})`).join(' · ')}
                </p>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-[#E4DFD5] bg-white p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search customers by name, phone, Customer ID, or home tag..."
                className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] pl-9 pr-3 py-2 text-sm text-[#1C1917] min-h-[42px]"
              />
            </div>
          </div>

          {loading ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Loading customers...
            </div>
          ) : filteredCustomers.length === 0 ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center space-y-3">
              <p className="text-base font-medium text-[#1C1917]">No customers found</p>
              <p className="text-sm text-[#57534E]">
                Saved customers appear once here no matter how many homes or orders they have.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredCustomers.map((c) => {
                const callHref = getPhoneHref(c.primaryPhone);
                const waHref = getWhatsAppHref(c.primaryPhone);
                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedCustomerDetailId(c.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && setSelectedCustomerDetailId(c.id)}
                    className="cursor-pointer rounded-xl border border-[#E4DFD5] bg-white p-4 transition-colors hover:border-[#065F46] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-[#065F46]">
                          {c.customerCode}
                        </p>
                        <h3 className="mt-0.5 font-display text-base font-semibold text-[#1C1917] break-words">
                          {c.name}
                        </h3>
                      </div>
                      <span className="shrink-0 rounded-md bg-[#F2EFE9] px-2 py-1 text-[11px] font-medium text-[#1C1917]">
                        {c.homeCount} home{c.homeCount === 1 ? '' : 's'} · {c.orderCount} order
                        {c.orderCount === 1 ? '' : 's'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[#1C1917]">
                          {formatPhoneDisplay(c.primaryPhone)}
                        </span>
                        {c.phoneNeedsCorrection && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                            Phone needs correction
                          </span>
                        )}
                      </div>
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {callHref && (
                          <a
                            href={callHref}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-1 text-[11px] font-medium text-[#1C1917]"
                          >
                            <Phone className="h-3 w-3 text-[#065F46]" />
                            <span>Call</span>
                          </a>
                        )}
                        {waHref && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-[#065F46]"
                          >
                            <MessageCircle className="h-3 w-3" />
                            <span>WhatsApp</span>
                          </a>
                        )}
                      </div>
                    </div>

                    {c.homes && c.homes.length > 0 && (
                      <p className="text-[11px] text-[#57534E] break-words">
                        {c.homes.map((h) => h.tag).join(' · ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Floating Add (+) Button */}
      {(canAccess('customers', 'canCreate') || canAccess('orders', 'canCreate')) && (
        <button
          type="button"
          onClick={() => openNewOrderModal()}
          aria-label="Add new customer or order"
          className="fixed bottom-20 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#065F46] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#047857] lg:bottom-8 lg:right-8"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {/* Customer Detail Drawer */}
      {selectedCustomerDetailId !== null && (
        <CustomerDetailDrawer
          customerId={selectedCustomerDetailId}
          onClose={() => setSelectedCustomerDetailId(null)}
          onUpdated={loadData}
          onOpenMeasurements={onOpenMeasurements}
          onSwitchCustomer={(id) => setSelectedCustomerDetailId(id)}
          onCreateOrderForCustomer={(cust, homeId) => {
            setSelectedCustomerDetailId(null);
            openNewOrderModal(cust, homeId);
          }}
        />
      )}

      {/* Order Detail & Sticky Notepad Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#E4DFD5] pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#065F46]">
                    {selectedOrder.orderNumber}
                  </span>
                  <span className="font-mono text-[11px] text-[#57534E]">
                    {selectedOrder.customerCode}
                  </span>
                </div>
                <h3 className="mt-0.5 font-display text-xl font-bold text-[#1C1917] break-words">
                  {selectedOrder.customerName}
                </h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                  <span className="font-mono text-[#1C1917]">
                    {formatPhoneDisplay(selectedOrder.customerPhone)}
                  </span>
                  {selectedOrder.customerPhoneNeedsCorrection && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                      Phone needs correction
                    </span>
                  )}
                  {getPhoneHref(selectedOrder.customerPhone) && (
                    <a
                      href={getPhoneHref(selectedOrder.customerPhone)!}
                      className="inline-flex items-center gap-1 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-0.5 text-[11px] text-[#1C1917]"
                    >
                      <Phone className="h-3 w-3 text-[#065F46]" />
                      Call
                    </a>
                  )}
                  {getWhatsAppHref(selectedOrder.customerPhone) && (
                    <a
                      href={getWhatsAppHref(selectedOrder.customerPhone)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-[#065F46]"
                    >
                      <MessageCircle className="h-3 w-3" />
                      WhatsApp
                    </a>
                  )}
                </div>
                {selectedOrder.customerAltPhone && (
                  <p className="mt-1 font-mono text-[11px] text-[#57534E]">
                    Alt: {formatPhoneDisplay(selectedOrder.customerAltPhone)}
                  </p>
                )}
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
              <button
                type="button"
                onClick={() => {
                  const cid = selectedOrder.customerId;
                  setSelectedOrder(null);
                  setSelectedCustomerDetailId(cid);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#065F46] hover:underline"
              >
                <Users className="h-3.5 w-3.5" />
                <span>View customer profile &amp; all homes</span>
              </button>

              <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 sm:grid-cols-2 text-sm">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#57534E]">
                    <Home className="h-3.5 w-3.5 text-[#065F46]" />
                    <span>{selectedOrder.homeTag}</span>
                  </p>
                  <p className="mt-1 text-[#1C1917] break-words">
                    {selectedOrder.homeAddress || selectedOrder.customerAddress}
                  </p>
                  {(selectedOrder.homeLandmark || selectedOrder.homeFlatDetails || selectedOrder.customerFlatDetails) && (
                    <p className="mt-0.5 text-xs text-[#57534E]">
                      {[
                        selectedOrder.homeLandmark,
                        selectedOrder.homeFlatDetails || selectedOrder.customerFlatDetails,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  {(selectedOrder.homeMapsUrl || selectedOrder.customerMapsUrl) &&
                    ((selectedOrder.homeMapsUrl || selectedOrder.customerMapsUrl)!.startsWith('https://') ||
                      (selectedOrder.homeMapsUrl || selectedOrder.customerMapsUrl)!.startsWith('http://')) && (
                      <a
                        href={(selectedOrder.homeMapsUrl || selectedOrder.customerMapsUrl)!}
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

      {/* ================================================================= */}
      {/* NEW CUSTOMER / ORDER MODAL                                        */}
      {/* ================================================================= */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div
            ref={modalScrollRef}
            className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3.5">
              <h3 className="font-display text-lg font-bold text-[#1C1917]">
                {modalStep === 'find'
                  ? 'Find Customer or Add New'
                  : modalStep === 'existing'
                    ? 'New Order for Existing Customer'
                    : 'New Customer & Order'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                {modalError}
              </div>
            )}

            {/* STEP: FIND EXISTING CUSTOMER FIRST */}
            {modalStep === 'find' && (
              <div className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#1C1917]">
                    Search existing customer by name, phone, or Customer ID
                  </label>
                  <div className="relative mt-1.5">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
                    <input
                      type="text"
                      autoFocus
                      value={finderQuery}
                      onChange={(e) => setFinderQuery(e.target.value)}
                      placeholder="Type name, 10-digit phone, or NC-CUST-0001..."
                      className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] pl-9 pr-3 py-2.5 text-sm min-h-[44px]"
                    />
                  </div>
                </div>

                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {finderQuery.trim() === '' && finderResults.length > 0 && (
                    <p className="text-[11px] font-medium text-[#57534E]">
                      Recent customers
                    </p>
                  )}

                  {finderResults.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleChooseExistingCustomer(c)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3 text-left transition-colors hover:border-[#065F46] hover:bg-emerald-50/40"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] font-semibold text-[#065F46]">
                          {c.customerCode}
                        </p>
                        <p className="font-display text-sm font-semibold text-[#1C1917] break-words">
                          {c.name}
                        </p>
                        <p className="font-mono text-xs text-[#57534E]">
                          {formatPhoneDisplay(c.primaryPhone)}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-md bg-white border border-[#E4DFD5] px-2.5 py-1 text-[11px] font-medium text-[#1C1917]">
                        {c.homeCount} home{c.homeCount === 1 ? '' : 's'}
                      </span>
                    </button>
                  ))}

                  {finderResults.length === 0 && (
                    <div className="rounded-xl border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-5 text-center space-y-1.5">
                      {finderQuery.trim() === '' ? (
                        <p className="text-sm text-[#57534E]">
                          Type a name, phone number, or Customer ID to search — or add a new
                          customer below.
                        </p>
                      ) : (
                        <p className="text-sm font-medium text-[#1C1917]">
                          No existing customer matched &ldquo;{finderQuery}&rdquo;
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {canAccess('customers', 'canCreate') && (
                  <div className="flex justify-end border-t border-[#E4DFD5] pt-4">
                    <button
                      type="button"
                      onClick={handleStartNewFromFinder}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857]"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Add new customer</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* STEP: EXISTING CUSTOMER OR NEW CUSTOMER FORM */}
            {modalStep !== 'find' && (
              <form
                noValidate
                onSubmit={(e) => void handleCreateSubmit(e)}
                className="mt-4 space-y-4"
              >
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setServerDupCustomer(null);
                    setModalStep('find');
                  }}
                  className="text-xs font-medium text-[#065F46] hover:underline"
                >
                  &larr; Search another customer
                </button>

                {modalStep === 'existing' && chosenCustomer ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3.5">
                      <p className="font-mono text-[11px] font-semibold text-[#065F46]">
                        {chosenCustomer.customerCode}
                      </p>
                      <p className="font-display text-base font-bold text-[#1C1917]">
                        {chosenCustomer.name}
                      </p>
                      <p className="font-mono text-xs text-[#57534E]">
                        {formatPhoneDisplay(chosenCustomer.primaryPhone)}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-[#1C1917]">
                          Choose Home for This Order *
                        </label>
                        {canAccess('customers', 'canCreate') && (
                          <button
                            type="button"
                            onClick={() => setAddingInlineHome((v) => !v)}
                            className="text-xs font-medium text-[#065F46] hover:underline"
                          >
                            {addingInlineHome ? 'Choose saved home' : '+ Add new home'}
                          </button>
                        )}
                      </div>

                      {!addingInlineHome ? (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {activeHomesForChosen.map((h) => {
                            const selected = String(h.id) === selectedHomeId;
                            return (
                              <button
                                key={h.id}
                                type="button"
                                onClick={() => setSelectedHomeId(String(h.id))}
                                className={`rounded-xl border p-3 text-left transition-colors ${
                                  selected
                                    ? 'border-[#065F46] bg-emerald-50/50 ring-1 ring-[#065F46]'
                                    : 'border-[#E4DFD5] bg-white hover:bg-[#FAF8F4]'
                                }`}
                              >
                                <p className="font-display text-sm font-semibold text-[#1C1917]">
                                  {h.tag}
                                </p>
                                <p className="mt-0.5 text-xs text-[#57534E] break-words">
                                  {h.address}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[#065F46]/40 bg-[#FAF8F4] p-4 space-y-3">
                          <p className="text-xs font-semibold text-[#065F46]">Add New Home</p>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <label className="block text-xs font-medium text-[#1C1917]">
                                Home Tag
                              </label>
                              <input
                                type="text"
                                value={newHomeTag}
                                onChange={(e) => setNewHomeTag(e.target.value)}
                                placeholder={`Home ${(chosenCustomer.homes?.length || 0) + 1} (or Office, Parents house)`}
                                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-[#1C1917]">
                                Landmark / Area
                              </label>
                              <input
                                type="text"
                                value={newHomeLandmark}
                                onChange={(e) => setNewHomeLandmark(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#1C1917]">
                              Address *
                            </label>
                            <textarea
                              ref={newHomeAddressRef}
                              rows={2}
                              required
                              value={newHomeAddress}
                              onChange={(e) => {
                                setNewHomeAddress(e.target.value);
                                if (modalErrorField === 'newHomeAddress') setModalErrorField(null);
                              }}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                            />
                            {modalError && modalErrorField === 'newHomeAddress' && (
                              <p className="mt-1 text-[11px] font-medium text-red-700">
                                {modalError}
                              </p>
                            )}
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <input
                              type="text"
                              value={newHomeFlat}
                              onChange={(e) => setNewHomeFlat(e.target.value)}
                              placeholder="Flat / Floor / Rooms"
                              className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                            />
                            <input
                              type="text"
                              value={newHomeNotes}
                              onChange={(e) => setNewHomeNotes(e.target.value)}
                              placeholder="Home notes"
                              className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                            />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleCaptureLocation('inline_home')}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium"
                            >
                              <MapPin className="h-3.5 w-3.5 text-[#065F46]" />
                              <span>Capture GPS</span>
                            </button>
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium">
                              <Camera className="h-3.5 w-3.5 text-[#065F46]" />
                              <span>{newHomePhoto ? 'Change Photo' : 'Add Photo'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) compressPhoto(f, setNewHomePhoto);
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-[#1C1917]">
                          Customer Name *
                        </label>
                        <input
                          ref={custNameRef}
                          type="text"
                          required
                          value={custName}
                          onChange={(e) => {
                            setCustName(e.target.value);
                            if (modalErrorField === 'custName') setModalErrorField(null);
                          }}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                        />
                        {modalError && modalErrorField === 'custName' && (
                          <p className="mt-1 text-[11px] font-medium text-red-700">{modalError}</p>
                        )}
                      </div>
                      <div>
                        <PhoneInput
                          inputRef={custPhoneRef}
                          label="Primary Phone"
                          required
                          value={custPhone}
                          onChange={(d) => {
                            setServerDupCustomer(null);
                            setCustPhone(d);
                            if (modalErrorField === 'custPhone') setModalErrorField(null);
                          }}
                        />
                        {modalError && modalErrorField === 'custPhone' && (
                          <p className="mt-1 text-[11px] font-medium text-red-700">{modalError}</p>
                        )}
                      </div>
                    </div>

                    {duplicateCustomerMatch && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2.5">
                        <p>
                          A customer already uses this phone number:{' '}
                          <strong>{duplicateCustomerMatch.name}</strong> (
                          <span className="font-mono">{duplicateCustomerMatch.customerCode}</span>)
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleChooseExistingCustomer(duplicateCustomerMatch, false)}
                            className="rounded-lg bg-amber-900 px-3 py-1.5 font-medium text-white"
                          >
                            Use this customer
                          </button>
                          <button
                            type="button"
                            onClick={() => handleChooseExistingCustomer(duplicateCustomerMatch, true)}
                            className="rounded-lg border border-amber-900/40 bg-white px-3 py-1.5 font-medium text-amber-950"
                          >
                            Add another home
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <PhoneInput
                          inputRef={custAltPhoneRef}
                          label="Alternate Phone"
                          value={custAltPhone}
                          onChange={(d) => {
                            setCustAltPhone(d);
                            if (modalErrorField === 'custAltPhone') setModalErrorField(null);
                          }}
                        />
                        {modalError && modalErrorField === 'custAltPhone' && (
                          <p className="mt-1 text-[11px] font-medium text-red-700">{modalError}</p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#1C1917]">
                          Customer Notes
                        </label>
                        <input
                          type="text"
                          value={custNotes}
                          onChange={(e) => setCustNotes(e.target.value)}
                          placeholder="Optional notes"
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                        />
                      </div>
                    </div>

                    <div className="border-t border-[#E4DFD5] pt-3 space-y-3">
                      <p className="text-xs font-semibold text-[#065F46]">First Home Details</p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-[#1C1917]">
                            Home Tag
                          </label>
                          <input
                            type="text"
                            value={custHomeTag}
                            onChange={(e) => setCustHomeTag(e.target.value)}
                            placeholder="Home 1"
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#1C1917]">
                            Landmark / Area
                          </label>
                          <input
                            type="text"
                            value={custLandmark}
                            onChange={(e) => setCustLandmark(e.target.value)}
                            placeholder="e.g. Near Temple / Junction"
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#1C1917]">
                          Complete Address *
                        </label>
                        <textarea
                          ref={custAddressRef}
                          rows={2}
                          required
                          value={custAddress}
                          onChange={(e) => {
                            setCustAddress(e.target.value);
                            if (modalErrorField === 'custAddress') setModalErrorField(null);
                          }}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                        />
                        {modalError && modalErrorField === 'custAddress' && (
                          <p className="mt-1 text-[11px] font-medium text-red-700">{modalError}</p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-[#1C1917]">
                            Flat / Apartment &amp; Rooms
                          </label>
                          <input
                            type="text"
                            value={custFlat}
                            onChange={(e) => setCustFlat(e.target.value)}
                            placeholder="e.g. Flat 4B, 3BHK"
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#1C1917]">
                            Home Notes
                          </label>
                          <input
                            type="text"
                            value={custHomeNotes}
                            onChange={(e) => setCustHomeNotes(e.target.value)}
                            placeholder="Gate / parking info"
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <label className="block text-xs font-medium text-[#1C1917]">
                            GPS &amp; Google Maps Location
                          </label>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => handleCaptureLocation('new_customer')}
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
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) compressPhoto(f, setCustPhoto);
                              }}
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
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 border-t border-[#E4DFD5] pt-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">
                      Enquiry Date *
                    </label>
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
                    disabled={saving || (modalStep === 'new' && Boolean(duplicateCustomerMatch))}
                    className="rounded-lg bg-[#065F46] px-5 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save & Create Order'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
