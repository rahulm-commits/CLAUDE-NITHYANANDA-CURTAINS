import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  Edit3,
  ExternalLink,
  Home,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  formatPhoneDisplay,
  getPhoneHref,
  getWhatsAppHref,
  sanitizePhoneInput,
  validateAndNormalizePhone,
} from '../shared/phone';
import { PhoneInput } from './PhoneInput';
import { StickyNotepad } from './StickyNotepad';

export interface CustomerHomeRecord {
  id: number;
  customerId: number;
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
  orderCount?: number;
}

export interface CustomerSummaryRecord {
  id: number;
  customerCode: string;
  name: string;
  primaryPhone: string;
  altPhone: string | null;
  address: string;
  flatDetails: string | null;
  notes: string | null;
  photoUrl: string | null;
  gpsLat: number | null;
  gpsLng: number | null;
  mapsUrl: string | null;
  phoneNeedsCorrection: boolean;
  homes: CustomerHomeRecord[];
  homeCount: number;
  totalHomeCount: number;
  orderCount: number;
}

interface CustomerOrderItem {
  id: number;
  orderNumber: string;
  status: string;
  enquiryDate: string;
  requirementDate: string | null;
  homeId: number | null;
  homeTag: string;
  homeAddress: string;
  homeLandmark: string | null;
  windowCount: number;
}

interface CustomerDetailDrawerProps {
  customerId: number;
  onClose: () => void;
  onUpdated: () => Promise<void>;
  onOpenMeasurements: (orderId: number) => void;
  onOpenOrder?: (orderId: number) => void;
  onCreateOrderForCustomer: (customer: CustomerSummaryRecord, homeId?: number) => void;
  onSwitchCustomer?: (customerId: number) => void;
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

export const CustomerDetailDrawer: React.FC<CustomerDetailDrawerProps> = ({
  customerId,
  onClose,
  onUpdated,
  onOpenMeasurements,
  onCreateOrderForCustomer,
  onSwitchCustomer,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const canEditCustomer = canAccess('customers', 'canEdit');
  const canAddHome = canAccess('customers', 'canCreate');
  const canCreateOrder = canAccess('orders', 'canCreate');

  const [customer, setCustomer] = useState<CustomerSummaryRecord | null>(null);
  const [homes, setHomes] = useState<CustomerHomeRecord[]>([]);
  const [orders, setOrders] = useState<CustomerOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Edit customer form
  const [editingCustomer, setEditingCustomer] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAltPhone, setEditAltPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [dupCustomerMatch, setDupCustomerMatch] = useState<{
    id: number;
    customerCode: string;
    name: string;
  } | null>(null);

  // Add/Edit home form
  const [homeFormMode, setHomeFormMode] = useState<'none' | 'add' | 'edit'>('none');
  const [editingHomeId, setEditingHomeId] = useState<number | null>(null);
  const [homeTag, setHomeTag] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [homeLandmark, setHomeLandmark] = useState('');
  const [homeFlat, setHomeFlat] = useState('');
  const [homeMapsUrl, setHomeMapsUrl] = useState('');
  const [homeGpsLat, setHomeGpsLat] = useState<number | null>(null);
  const [homeGpsLng, setHomeGpsLng] = useState<number | null>(null);
  const [homePhoto, setHomePhoto] = useState<string | null>(null);
  const [homeNotes, setHomeNotes] = useState('');
  const [savingHome, setSavingHome] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/customers/${customerId}`, { headers });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load customer.');
      setCustomer(body.customer);
      setHomes(body.homes || []);
      setOrders(body.orders || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load customer.');
    } finally {
      setLoading(false);
    }
  }, [customerId, getAuthHeaders]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const startEditCustomer = () => {
    if (!customer) return;
    setEditName(customer.name);
    setEditPhone(sanitizePhoneInput(customer.primaryPhone));
    setEditAltPhone(customer.altPhone ? sanitizePhoneInput(customer.altPhone) : '');
    setEditNotes(customer.notes || '');
    setDupCustomerMatch(null);
    setError(null);
    setNotice(null);
    setEditingCustomer(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    setError(null);
    setNotice(null);
    setDupCustomerMatch(null);

    const pCheck = validateAndNormalizePhone(editPhone, { required: true });
    if (!pCheck.ok) {
      setError(pCheck.error);
      return;
    }
    const aCheck = validateAndNormalizePhone(editAltPhone, { required: false });
    if (!aCheck.ok) {
      setError(aCheck.error);
      return;
    }

    setSavingCustomer(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/customers/${customer.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: editName.trim(),
          primaryPhone: pCheck.value,
          altPhone: aCheck.value,
          notes: editNotes.trim() || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        if (res.status === 409 && body.duplicateCustomer) {
          setDupCustomerMatch({
            id: body.duplicateCustomer.id,
            customerCode: body.duplicateCustomer.customerCode,
            name: body.duplicateCustomer.name,
          });
        }
        throw new Error(body.error || 'Could not update customer.');
      }
      setEditingCustomer(false);
      setNotice('Customer details updated.');
      await loadDetail();
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update customer.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const startAddHome = () => {
    setHomeFormMode('add');
    setEditingHomeId(null);
    setHomeTag('');
    setHomeAddress('');
    setHomeLandmark('');
    setHomeFlat('');
    setHomeMapsUrl('');
    setHomeGpsLat(null);
    setHomeGpsLng(null);
    setHomePhoto(null);
    setHomeNotes('');
    setError(null);
    setNotice(null);
  };

  const startEditHome = (h: CustomerHomeRecord) => {
    setHomeFormMode('edit');
    setEditingHomeId(h.id);
    setHomeTag(h.tag);
    setHomeAddress(h.address);
    setHomeLandmark(h.landmark || '');
    setHomeFlat(h.flatDetails || '');
    setHomeMapsUrl(h.mapsUrl || '');
    setHomeGpsLat(h.gpsLat ?? null);
    setHomeGpsLng(h.gpsLng ?? null);
    setHomePhoto(h.photoUrl || null);
    setHomeNotes(h.notes || '');
    setError(null);
    setNotice(null);
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setError('Device geolocation is not supported on this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setHomeGpsLat(lat);
        setHomeGpsLng(lng);
        setHomeMapsUrl(`https://www.google.com/maps?q=${lat},${lng}`);
      },
      () => setError('Unable to read GPS location. Please allow location permission.'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) return;
    setError(null);
    setNotice(null);
    if (!homeAddress.trim()) {
      setError('Home address is required.');
      return;
    }

    setSavingHome(true);
    try {
      const headers = await getAuthHeaders();
      const payload = {
        tag: homeTag.trim() || undefined,
        address: homeAddress.trim(),
        landmark: homeLandmark.trim() || null,
        flatDetails: homeFlat.trim() || null,
        gpsLat: homeGpsLat,
        gpsLng: homeGpsLng,
        mapsUrl: homeMapsUrl.trim() || null,
        photoUrl: homePhoto,
        notes: homeNotes.trim() || null,
      };
      const isEdit = homeFormMode === 'edit' && editingHomeId;
      const res = await fetch(
        isEdit ? `/api/homes/${editingHomeId}` : `/api/customers/${customer.id}/homes`,
        {
          method: isEdit ? 'PATCH' : 'POST',
          headers,
          body: JSON.stringify(payload),
        }
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not save home.');
      setHomeFormMode('none');
      setEditingHomeId(null);
      setNotice(
        isEdit
          ? 'Home updated. Ongoing orders show the new address; completed orders keep their completed address.'
          : `Added ${body.home?.tag || 'home'}.`
      );
      await loadDetail();
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save home.');
    } finally {
      setSavingHome(false);
    }
  };

  const handleToggleHomeActive = async (h: CustomerHomeRecord) => {
    setError(null);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/homes/${h.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ isActive: !h.isActive }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not update home status.');
      setNotice(h.isActive ? `Marked "${h.tag}" inactive.` : `Marked "${h.tag}" active.`);
      await loadDetail();
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update home status.');
    }
  };

  const handleDeleteHome = async (h: CustomerHomeRecord) => {
    setError(null);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/homes/${h.id}`, {
        method: 'DELETE',
        headers,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not delete home.');
      setNotice(`Deleted "${h.tag}".`);
      await loadDetail();
      await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not delete home.');
    }
  };

  const callHref = customer ? getPhoneHref(customer.primaryPhone) : null;
  const waHref = customer ? getWhatsAppHref(customer.primaryPhone) : null;
  const altCallHref = customer?.altPhone ? getPhoneHref(customer.altPhone) : null;
  const altWaHref = customer?.altPhone ? getWhatsAppHref(customer.altPhone) : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto bg-white p-5 sm:p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E4DFD5] pb-4">
          <div className="min-w-0">
            {customer && (
              <p className="font-mono text-xs font-semibold text-[#065F46]">
                {customer.customerCode}
              </p>
            )}
            <h3 className="mt-0.5 font-display text-xl font-bold text-[#1C1917] break-words">
              {loading ? 'Loading customer...' : customer?.name || 'Customer'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer details"
            className="rounded-lg p-2 text-[#57534E] hover:bg-[#F2EFE9]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-2">
            <p>{error}</p>
            {dupCustomerMatch && onSwitchCustomer && (
              <button
                type="button"
                onClick={() => onSwitchCustomer(dupCustomerMatch.id)}
                className="rounded-md bg-red-800 px-3 py-1.5 text-xs font-medium text-white"
              >
                Open {dupCustomerMatch.name} ({dupCustomerMatch.customerCode})
              </button>
            )}
          </div>
        )}

        {notice && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
            <Check className="h-4 w-4 shrink-0 text-[#065F46]" />
            <span>{notice}</span>
          </div>
        )}

        {!loading && customer && (
          <div className="mt-5 space-y-6">
            {/* Customer Details Card */}
            <section className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-sm font-semibold text-[#1C1917]">
                  Customer Details
                </h4>
                <div className="flex items-center gap-2">
                  {canCreateOrder && (
                    <button
                      type="button"
                      onClick={() => onCreateOrderForCustomer(customer)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#047857]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>New Order</span>
                    </button>
                  )}
                  {canEditCustomer && !editingCustomer && (
                    <button
                      type="button"
                      onClick={startEditCustomer}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                  )}
                </div>
              </div>

              {editingCustomer ? (
                <form onSubmit={(e) => void handleSaveCustomer(e)} className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-[#57534E]">
                      Customer ID (Permanent)
                    </label>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#1C1917]">
                      {customer.customerCode}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">
                      Customer Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <PhoneInput
                      label="Primary Phone"
                      required
                      value={editPhone}
                      onChange={setEditPhone}
                    />
                    <PhoneInput
                      label="Alternate Phone"
                      value={editAltPhone}
                      onChange={setEditAltPhone}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">Notes</label>
                    <textarea
                      rows={2}
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Customer preferences, timing notes..."
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingCustomer(false)}
                      className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingCustomer}
                      className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                    >
                      {savingCustomer ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-2.5 text-sm">
                  {customer.phoneNeedsCorrection && (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                      <span>Phone needs correction</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-medium text-[#57534E]">Primary Phone</p>
                      <p className="font-mono text-sm font-medium text-[#1C1917]">
                        {formatPhoneDisplay(customer.primaryPhone)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {callHref && (
                        <a
                          href={callHref}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:border-[#065F46]"
                        >
                          <Phone className="h-3.5 w-3.5 text-[#065F46]" />
                          <span>Call</span>
                        </a>
                      )}
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-[#065F46] hover:bg-emerald-100"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {customer.altPhone && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4DFD5]/70 pt-2">
                      <div>
                        <p className="text-[11px] font-medium text-[#57534E]">Alternate Phone</p>
                        <p className="font-mono text-sm text-[#1C1917]">
                          {formatPhoneDisplay(customer.altPhone)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {altCallHref && (
                          <a
                            href={altCallHref}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1 text-xs font-medium text-[#1C1917]"
                          >
                            <Phone className="h-3 w-3 text-[#065F46]" />
                            <span>Call</span>
                          </a>
                        )}
                        {altWaHref && (
                          <a
                            href={altWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-[#065F46]"
                          >
                            <MessageCircle className="h-3 w-3" />
                            <span>WhatsApp</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {customer.notes && (
                    <div className="border-t border-[#E4DFD5]/70 pt-2">
                      <p className="text-[11px] font-medium text-[#57534E]">Notes</p>
                      <p className="mt-0.5 text-xs text-[#1C1917] whitespace-pre-wrap">
                        {customer.notes}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Homes Section */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex items-center gap-1.5 font-display text-sm font-semibold text-[#1C1917]">
                  <Home className="h-4 w-4 text-[#065F46]" />
                  <span>Homes ({homes.length})</span>
                </h4>
                {canAddHome && homeFormMode === 'none' && (
                  <button
                    type="button"
                    onClick={startAddHome}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#065F46] bg-white px-3 py-1.5 text-xs font-medium text-[#065F46] hover:bg-emerald-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Home</span>
                  </button>
                )}
              </div>

              {homeFormMode !== 'none' && (
                <form
                  onSubmit={(e) => void handleSaveHome(e)}
                  className="rounded-xl border border-[#065F46]/40 bg-[#FAF8F4] p-4 space-y-3"
                >
                  <p className="text-xs font-semibold text-[#065F46]">
                    {homeFormMode === 'edit' ? 'Edit Home' : 'Add New Home'}
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Home Tag
                      </label>
                      <input
                        type="text"
                        value={homeTag}
                        onChange={(e) => setHomeTag(e.target.value)}
                        placeholder={`e.g. Parents house, Office (default: Home ${homes.length + 1})`}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Landmark / Area
                      </label>
                      <input
                        type="text"
                        value={homeLandmark}
                        onChange={(e) => setHomeLandmark(e.target.value)}
                        placeholder="e.g. Near Metro Station"
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1C1917]">
                      Address *
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={homeAddress}
                      onChange={(e) => setHomeAddress(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">
                        Flat / Floor / Rooms
                      </label>
                      <input
                        type="text"
                        value={homeFlat}
                        onChange={(e) => setHomeFlat(e.target.value)}
                        placeholder="e.g. Flat 4B, 3BHK"
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1C1917]">Notes</label>
                      <input
                        type="text"
                        value={homeNotes}
                        onChange={(e) => setHomeNotes(e.target.value)}
                        placeholder="Gate code, parking..."
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={handleCaptureGps}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917]"
                      >
                        <MapPin className="h-3.5 w-3.5 text-[#065F46]" />
                        <span>Capture GPS</span>
                      </button>
                      {homeGpsLat !== null && (
                        <p className="font-mono text-[11px] text-[#065F46]">
                          {homeGpsLat}, {homeGpsLng}
                        </p>
                      )}
                      <input
                        type="url"
                        value={homeMapsUrl}
                        onChange={(e) => setHomeMapsUrl(e.target.value)}
                        placeholder="https://maps.google.com/..."
                        className="w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917]">
                        <Camera className="h-3.5 w-3.5 text-[#065F46]" />
                        <span>{homePhoto ? 'Change Photo' : 'Add Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) compressPhoto(f, setHomePhoto);
                          }}
                          className="hidden"
                        />
                      </label>
                      {homePhoto && (
                        <img
                          src={homePhoto}
                          alt="Home preview"
                          className="h-16 w-28 rounded-lg border border-[#E4DFD5] object-cover"
                        />
                      )}
                    </div>
                  </div>

                  {homeFormMode === 'edit' && (
                    <p className="text-[11px] text-[#57534E]">
                      Changing the address updates ongoing orders for this home. Completed orders
                      keep the address they were completed with.
                    </p>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setHomeFormMode('none');
                        setEditingHomeId(null);
                      }}
                      className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingHome}
                      className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                    >
                      {savingHome ? 'Saving...' : homeFormMode === 'edit' ? 'Save Home' : 'Add Home'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {homes.map((h) => {
                  const hasOrders = (h.orderCount ?? 0) > 0;
                  return (
                    <div
                      key={h.id}
                      className={`rounded-xl border p-4 space-y-2 ${
                        h.isActive
                          ? 'border-[#E4DFD5] bg-white'
                          : 'border-[#E4DFD5] bg-[#F2EFE9]/70 opacity-80'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display text-sm font-semibold text-[#1C1917]">
                              {h.tag}
                            </span>
                            {!h.isActive && (
                              <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                                Inactive
                              </span>
                            )}
                            <span className="text-[11px] text-[#57534E]">
                              {h.orderCount ?? 0} order{(h.orderCount ?? 0) === 1 ? '' : 's'}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#1C1917] break-words">{h.address}</p>
                          {(h.landmark || h.flatDetails) && (
                            <p className="mt-0.5 text-[11px] text-[#57534E]">
                              {[h.landmark, h.flatDetails].filter(Boolean).join(' · ')}
                            </p>
                          )}
                          {h.notes && (
                            <p className="mt-0.5 text-[11px] text-[#57534E]">Note: {h.notes}</p>
                          )}
                        </div>
                        {h.photoUrl && (
                          <img
                            src={h.photoUrl}
                            alt={h.tag}
                            className="h-14 w-20 shrink-0 rounded-lg border border-[#E4DFD5] object-cover"
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {h.mapsUrl &&
                          (h.mapsUrl.startsWith('https://') || h.mapsUrl.startsWith('http://')) && (
                            <a
                              href={h.mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-[#065F46] hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Maps</span>
                            </a>
                          )}
                        {canCreateOrder && h.isActive && (
                          <button
                            type="button"
                            onClick={() => onCreateOrderForCustomer(customer, h.id)}
                            className="rounded-md bg-[#065F46] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#047857]"
                          >
                            + Order here
                          </button>
                        )}
                        {canEditCustomer && (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditHome(h)}
                              className="rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleHomeActive(h)}
                              className="rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium text-[#57534E]"
                            >
                              {h.isActive ? 'Mark Inactive' : 'Mark Active'}
                            </button>
                            {!hasOrders && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteHome(h)}
                                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Orders Section */}
            <section className="space-y-3">
              <h4 className="font-display text-sm font-semibold text-[#1C1917]">
                Orders ({orders.length})
              </h4>
              {orders.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-4 text-xs text-[#57534E]">
                  No orders yet for this customer.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {orders.map((o) => (
                    <div
                      key={o.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4DFD5] bg-white p-3.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-[#065F46]">
                            {o.orderNumber}
                          </span>
                          <span className="rounded bg-[#F2EFE9] px-1.5 py-0.5 text-[11px] font-medium text-[#1C1917]">
                            {o.homeTag}
                          </span>
                          <span className="text-[11px] capitalize text-[#57534E]">
                            {o.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#57534E] break-words">{o.homeAddress}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#57534E]">
                          Enquiry: {o.enquiryDate}
                          {o.windowCount > 0 ? ` · ${o.windowCount} windows` : ''}
                        </p>
                      </div>
                      {canAccess('measurements') && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenMeasurements(o.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#065F46] bg-white px-3 py-1.5 text-xs font-medium text-[#065F46] hover:bg-emerald-50"
                        >
                          <span>Measurements</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <StickyNotepad customerId={customer.id} />
          </div>
        )}
      </div>
    </div>
  );
};
