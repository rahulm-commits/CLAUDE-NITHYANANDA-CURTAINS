import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Edit3,
  EyeOff,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  CATALOGUE_CATEGORIES,
  CATALOGUE_UNITS,
  getCatalogueUnitLabel,
  getDefaultUnitForCategory,
  type CatalogueCategory,
  type CatalogueUnit,
} from '../shared/catalogue';
import { compressImageFile } from '../lib/image-upload';

export interface CatalogueItem {
  id: number;
  name: string;
  category: string;
  unit: string;
  note: string | null;
  photoUrl: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  purchaseCostInr?: number | null;
  sellingRateInr?: number | null;
  defaultMarginPct?: number | null;
}

function formatInr(v: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(v);
}

export const MaterialsCatalogueView: React.FC = () => {
  const { getAuthHeaders, canAccess } = useAuth();
  const canViewPrices = canAccess('pricing', 'canView');
  const canEditPrices = canAccess('pricing', 'canEdit');
  const canCreateMaterial = canAccess('materials', 'canCreate');
  const canEditMaterial = canAccess('materials', 'canEdit');

  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'All' | CatalogueCategory>('All');
  const [showInactive, setShowInactive] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogueItem | null>(null);
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState<CatalogueCategory>('Pipe / Rod');
  const [formUnit, setFormUnit] = useState<CatalogueUnit>(getDefaultUnitForCategory('Pipe / Rod'));
  const [unitTouchedByUser, setUnitTouchedByUser] = useState(false);
  const [formNote, setFormNote] = useState('');
  const [formPhotoUrl, setFormPhotoUrl] = useState<string | null>(null);
  const [formIsActive, setFormIsActive] = useState(true);
  const [formPurchaseCost, setFormPurchaseCost] = useState('');
  const [formSellingRate, setFormSellingRate] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadCatalogue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/catalogue', { headers });
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body?.error || 'Unable to load materials catalogue.');
      }
      setItems(Array.isArray(body.items) ? body.items : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load materials catalogue.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (!showInactive && !item.isActive) return false;
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
      if (q) {
        const hay = `${item.name} ${item.note || ''} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, search, selectedCategory, showInactive]);

  const openAddModal = () => {
    const initialCat: CatalogueCategory = selectedCategory === 'All' ? 'Pipe / Rod' : selectedCategory;
    setEditingItem(null);
    setFormName('');
    setFormCategory(initialCat);
    setFormUnit(getDefaultUnitForCategory(initialCat));
    setUnitTouchedByUser(false);
    setFormNote('');
    setFormPhotoUrl(null);
    setFormIsActive(true);
    setFormPurchaseCost('');
    setFormSellingRate('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: CatalogueItem) => {
    setEditingItem(item);
    setFormName(item.name);
    setFormCategory((item.category as CatalogueCategory) || 'Other');
    setFormUnit((item.unit as CatalogueUnit) || 'per_unit');
    setUnitTouchedByUser(true);
    setFormNote(item.note || '');
    setFormPhotoUrl(item.photoUrl || null);
    setFormIsActive(item.isActive);
    setFormPurchaseCost(
      item.purchaseCostInr !== undefined && item.purchaseCostInr !== null
        ? String(item.purchaseCostInr)
        : ''
    );
    setFormSellingRate(
      item.sellingRateInr !== undefined && item.sellingRateInr !== null
        ? String(item.sellingRateInr)
        : ''
    );
    setFormError(null);
    setModalOpen(true);
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFormError(null);
    try {
      const compressed = await compressImageFile(file, 900, 0.8);
      setFormPhotoUrl(compressed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const canEditMeta = editingItem ? canEditMaterial : canCreateMaterial;
    if (canEditMeta && !formName.trim()) {
      setFormError('Item name is required.');
      return;
    }

    if (canEditPrices) {
      if (formPurchaseCost !== '') {
        const p = Number(formPurchaseCost);
        if (!Number.isFinite(p) || p < 0) {
          setFormError('Purchase cost must be 0 or more.');
          return;
        }
      }
      if (formSellingRate !== '') {
        const s = Number(formSellingRate);
        if (!Number.isFinite(s) || s < 0) {
          setFormError('Selling price must be 0 or more.');
          return;
        }
      }
    }

    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const payload: Record<string, unknown> = {};

      if (canEditMeta) {
        payload.name = formName.trim();
        payload.category = formCategory;
        payload.unit = formUnit;
        payload.note = formNote.trim() || null;
        payload.photoUrl = formPhotoUrl || null;
        payload.isActive = formIsActive;
      }

      if (canEditPrices) {
        payload.purchaseCostInr = formPurchaseCost === '' ? null : Number(formPurchaseCost);
        payload.sellingRateInr = formSellingRate === '' ? null : Number(formSellingRate);
      }

      const res = await fetch(editingItem ? `/api/catalogue/${editingItem.id}` : '/api/catalogue', {
        method: editingItem ? 'PATCH' : 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) {
        setFormError(body?.error || 'Could not save catalogue item.');
        return;
      }

      setModalOpen(false);
      setFeedback(editingItem ? `Updated "${body.item.name}".` : `Added "${body.item.name}".`);
      await loadCatalogue();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save catalogue item.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: CatalogueItem) => {
    if (!canEditMaterial) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/catalogue/${item.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body?.error || 'Unable to update item status.');
        return;
      }
      setFeedback(
        item.isActive
          ? `"${item.name}" marked Inactive. Old orders stay intact.`
          : `"${item.name}" is Active again.`
      );
      await loadCatalogue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update item status.');
    }
  };

  const canOpenEdit = canEditMaterial || canEditPrices;
  const inactiveCount = items.filter((i) => !i.isActive).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">Materials Catalogue</h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Standard list of pipes, brackets, end caps, cloth, and accessories used on orders.
          </p>
        </div>
        {canCreateMaterial && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857]"
          >
            <Plus className="h-4 w-4" />
            <span>Add Item</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-800 hover:text-emerald-950"
            aria-label="Dismiss message"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </div>
      )}

      {/* Search & Filter */}
      <div className="rounded-xl border border-[#E4DFD5] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by item name, size, colour, or brand..."
              className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] py-2.5 pl-9 pr-3 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#065F46] focus:outline-none"
            />
          </div>
          {inactiveCount > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#1C1917] min-h-[40px]">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="h-4 w-4 rounded accent-[#065F46]"
              />
              <span>Show inactive ({inactiveCount})</span>
            </label>
          )}
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(['All', ...CATALOGUE_CATEGORIES] as const).map((cat) => {
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors min-h-[34px] ${
                  isSelected
                    ? 'border-[#065F46] bg-[#065F46] text-white'
                    : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* Catalogue Grid */}
      {loading ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center text-sm text-[#57534E]">
          Loading materials catalogue...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center space-y-3">
          <Package className="mx-auto h-10 w-10 text-[#78716C]" />
          <p className="font-display text-base font-semibold text-[#1C1917]">
            {items.length === 0 ? 'No catalogue items yet' : 'No matching items'}
          </p>
          <p className="text-sm text-[#57534E]">
            {items.length === 0
              ? 'Add your pipes, brackets, end caps, cloth, and accessories here so staff can pick them on windows.'
              : 'Try a different category or search term.'}
          </p>
          {canCreateMaterial && items.length === 0 && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2 text-sm font-medium text-white hover:bg-[#047857]"
            >
              <Plus className="h-4 w-4" />
              <span>Add First Item</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredItems.map((item) => {
            const hasAnyPrice =
              canViewPrices &&
              ((item.purchaseCostInr !== null && item.purchaseCostInr !== undefined) ||
                (item.sellingRateInr !== null && item.sellingRateInr !== undefined));

            return (
              <div
                key={item.id}
                className={`flex flex-col overflow-hidden rounded-xl border bg-white ${
                  item.isActive ? 'border-[#E4DFD5]' : 'border-[#E4DFD5] opacity-70'
                }`}
              >
                <div className="relative h-40 w-full bg-[#F2EFE9] border-b border-[#E4DFD5]">
                  {item.photoUrl ? (
                    <img
                      src={item.photoUrl}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#78716C]">
                      <Package className="h-8 w-8" />
                      <span className="text-xs">No photo</span>
                    </div>
                  )}
                  <span className="absolute left-2.5 top-2.5 rounded-md bg-white/95 px-2 py-0.5 text-[11px] font-medium text-[#1C1917] border border-[#E4DFD5]">
                    {item.category}
                  </span>
                  {!item.isActive && (
                    <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-[#1C1917]/85 px-2 py-0.5 text-[11px] font-medium text-white">
                      <EyeOff className="h-3 w-3" />
                      Inactive
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-4 gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#1C1917]">
                      {item.name}
                    </h3>
                    <p className="text-xs text-[#57534E] mt-0.5">
                      Unit: {getCatalogueUnitLabel(item.unit)}
                    </p>
                    {item.note && (
                      <p className="mt-1.5 text-xs text-[#57534E] line-clamp-2">{item.note}</p>
                    )}
                  </div>

                  {canViewPrices && (
                    <div className="mt-auto rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs">
                      {hasAnyPrice ? (
                        <div className="flex items-center justify-between gap-2 font-mono">
                          <span className="text-[#57534E]">
                            Cost:{' '}
                            <strong className="text-[#1C1917]">
                              {item.purchaseCostInr !== null && item.purchaseCostInr !== undefined
                                ? formatInr(item.purchaseCostInr)
                                : '—'}
                            </strong>
                          </span>
                          <span className="text-[#57534E]">
                            Sell:{' '}
                            <strong className="text-[#065F46]">
                              {item.sellingRateInr !== null && item.sellingRateInr !== undefined
                                ? formatInr(item.sellingRateInr)
                                : '—'}
                            </strong>
                          </span>
                        </div>
                      ) : (
                        <span className="text-amber-800 font-medium">Price not set</span>
                      )}
                    </div>
                  )}

                  {(canOpenEdit || canEditMaterial) && (
                    <div className="mt-1 flex items-center gap-2 pt-2 border-t border-[#E4DFD5]">
                      {canOpenEdit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="inline-flex flex-1 min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>{canEditMaterial ? 'Edit' : 'Edit Price'}</span>
                        </button>
                      )}
                      {canEditMaterial && (
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(item)}
                          className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#57534E] hover:bg-[#F2EFE9] hover:text-[#1C1917]"
                        >
                          {item.isActive ? 'Mark Inactive' : 'Activate'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[#E4DFD5] bg-white p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
              <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                {editingItem ? 'Edit Catalogue Item' : 'Add Catalogue Item'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2EFE9]"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="mt-4 space-y-4">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                  {formError}
                </div>
              )}

              {(!editingItem || canEditMaterial) ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#1C1917]">
                      Item name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="e.g. SS 1-inch Matte Black Rod"
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:border-[#065F46] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-[#1C1917]">
                        Category <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={formCategory}
                        onChange={(e) => {
                          const nextCat = e.target.value as CatalogueCategory;
                          setFormCategory(nextCat);
                          if (!editingItem && !unitTouchedByUser) {
                            setFormUnit(getDefaultUnitForCategory(nextCat));
                          }
                        }}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:border-[#065F46] focus:outline-none"
                      >
                        {CATALOGUE_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C1917]">
                        Unit <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={formUnit}
                        onChange={(e) => {
                          setFormUnit(e.target.value as CatalogueUnit);
                          setUnitTouchedByUser(true);
                        }}
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:border-[#065F46] focus:outline-none"
                      >
                        {CATALOGUE_UNITS.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1C1917]">
                      Size / colour / brand note (optional)
                    </label>
                    <textarea
                      rows={2}
                      value={formNote}
                      onChange={(e) => setFormNote(e.target.value)}
                      placeholder="e.g. 25mm antique brass finish"
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm focus:border-[#065F46] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1C1917]">
                      Photo (optional)
                    </label>
                    <div className="mt-1.5 flex items-center gap-3">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-[#E4DFD5] bg-[#F2EFE9]">
                        {formPhotoUrl ? (
                          <img
                            src={formPhotoUrl}
                            alt="Preview"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#78716C]">
                            <Package className="h-6 w-6" />
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handlePhotoChange(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingPhoto}
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          <span>
                            {uploadingPhoto
                              ? 'Processing...'
                              : formPhotoUrl
                                ? 'Change Photo'
                                : 'Upload Photo'}
                          </span>
                        </button>
                        {formPhotoUrl && (
                          <button
                            type="button"
                            onClick={() => setFormPhotoUrl(null)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {editingItem && (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-xs font-medium text-[#1C1917]">
                      <input
                        type="checkbox"
                        checked={formIsActive}
                        onChange={(e) => setFormIsActive(e.target.checked)}
                        className="h-4 w-4 rounded accent-[#065F46]"
                      />
                      <span>Active (uncheck to hide from pickers without deleting old order history)</span>
                    </label>
                  )}
                </>
              ) : (
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3 text-xs text-[#57534E]">
                  <p className="font-semibold text-[#1C1917]">{editingItem.name}</p>
                  <p className="mt-0.5">
                    {editingItem.category} · {getCatalogueUnitLabel(editingItem.unit)}
                  </p>
                </div>
              )}

              {canEditPrices && (
                <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-3">
                  <p className="text-xs font-semibold text-[#1C1917]">
                    Private pricing (INR ₹) — optional
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#57534E]">
                        Purchase cost ({getCatalogueUnitLabel(formUnit)})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={formPurchaseCost}
                        onChange={(e) => setFormPurchaseCost(e.target.value)}
                        placeholder="Leave empty if not set"
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-mono text-sm focus:border-[#065F46] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#57534E]">
                        Selling price ({getCatalogueUnitLabel(formUnit)})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={formSellingRate}
                        onChange={(e) => setFormSellingRate(e.target.value)}
                        placeholder="Leave empty if not set"
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-mono text-sm focus:border-[#065F46] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E4DFD5]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[42px] rounded-lg border border-[#E4DFD5] bg-white px-4 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingPhoto}
                  className="min-h-[42px] rounded-lg bg-[#065F46] px-5 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingItem ? 'Save Changes' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
