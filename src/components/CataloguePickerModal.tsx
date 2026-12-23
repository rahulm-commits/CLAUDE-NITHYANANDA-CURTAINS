import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Eye,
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

export interface PickerCatalogueItem {
  id: number;
  name: string;
  category: string;
  unit: string;
  note: string | null;
  photoUrl: string | null;
  isActive: boolean;
}

interface CataloguePickerModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** When set, restricts picker to this category (pass 'All' for Other materials) */
  category: CatalogueCategory | 'All';
  items: PickerCatalogueItem[];
  selectedId?: number | null;
  onSelect: (item: PickerCatalogueItem) => void;
  onClear?: () => void;
  onItemCreated: (item: PickerCatalogueItem) => void;
  /** Starts directly in the clean customer-facing showcase view */
  initialCustomerView?: boolean;
}

/**
 * Mobile-first visual picker & "Show to customer" showcase modal for the
 * guided Measurements flow. Never displays any prices for any role.
 */
export const CataloguePickerModal: React.FC<CataloguePickerModalProps> = ({
  open,
  onClose,
  title,
  category,
  items,
  selectedId,
  onSelect,
  onClear,
  onItemCreated,
  initialCustomerView = false,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const canCreateMaterial = canAccess('materials', 'canCreate');

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<'All' | CatalogueCategory>('All');
  const [customerMode, setCustomerMode] = useState(initialCustomerView);
  const [addingNew, setAddingNew] = useState(false);

  // Quick-add form (strictly no price fields in guided Measurements flow)
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<CatalogueCategory>(
    category === 'All' ? 'Other' : category
  );
  const [newUnit, setNewUnit] = useState<CatalogueUnit>(
    getDefaultUnitForCategory(category === 'All' ? 'Other' : category)
  );
  const [unitTouchedByUser, setUnitTouchedByUser] = useState(false);
  const [newNote, setNewNote] = useState('');
  const [newPhotoUrl, setNewPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) {
      const initialCat: CatalogueCategory = category === 'All' ? 'Other' : category;
      setCustomerMode(initialCustomerView);
      setAddingNew(false);
      setSearch('');
      setFilterCategory('All');
      setFormError(null);
      setNewCategory(initialCat);
      setNewUnit(getDefaultUnitForCategory(initialCat));
      setUnitTouchedByUser(false);
      setNewName('');
      setNewNote('');
      setNewPhotoUrl(null);
    }
  }, [open, category, initialCustomerView]);

  const activeItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (!item.isActive) return false;
      if (category !== 'All') {
        if (item.category !== category) return false;
      } else if (filterCategory !== 'All' && item.category !== filterCategory) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.note || ''} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, category, filterCategory, search]);

  if (!open) return null;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setFormError(null);
    try {
      const compressed = await compressImageFile(file, 900, 0.8);
      setNewPhotoUrl(compressed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!newName.trim()) {
      setFormError('Item name is required.');
      return;
    }
    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/catalogue', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: newName.trim(),
          category: newCategory,
          unit: newUnit,
          note: newNote.trim() || null,
          photoUrl: newPhotoUrl || null,
          isActive: true,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setFormError(body?.error || 'Could not add item.');
        return;
      }
      const created: PickerCatalogueItem = body.item;
      onItemCreated(created);
      onSelect(created);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add item.');
    } finally {
      setSaving(false);
    }
  };

  // Customer Showcase Mode — large photos, names & notes only, NO prices, NO internal controls
  if (customerMode) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[#FAF8F4]">
        <div className="flex items-center justify-between gap-3 border-b border-[#E4DFD5] bg-white px-4 py-3 sm:px-6">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#065F46]">
              Customer View
            </p>
            <h3 className="font-display text-lg font-bold text-[#1C1917]">
              {category === 'All' ? title : category}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCustomerMode(false)}
              className="min-h-[40px] rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
            >
              Back to Picker
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4DFD5] bg-white text-[#57534E] hover:bg-[#F2EFE9]"
              aria-label="Close customer view"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto max-w-5xl">
            <p className="mb-4 text-sm text-[#57534E]">
              Tap an option to select it for this window.
            </p>
            {activeItems.length === 0 ? (
              <div className="rounded-xl border border-[#E4DFD5] bg-white p-12 text-center text-sm text-[#57534E]">
                No items available in this category yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {activeItems.map((item) => {
                  const isSelected = selectedId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelect(item);
                        onClose();
                      }}
                      className={`group flex flex-col overflow-hidden rounded-2xl border-2 bg-white text-left transition-all ${
                        isSelected
                          ? 'border-[#065F46] ring-2 ring-[#065F46]/20'
                          : 'border-[#E4DFD5] hover:border-[#065F46]/60'
                      }`}
                    >
                      <div className="relative aspect-[4/3] w-full bg-[#F2EFE9]">
                        {item.photoUrl ? (
                          <img
                            src={item.photoUrl}
                            alt={item.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#78716C]">
                            <Package className="h-12 w-12" />
                          </div>
                        )}
                        {isSelected && (
                          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-[#065F46] px-2.5 py-1 text-xs font-semibold text-white">
                            <Check className="h-3.5 w-3.5" />
                            Selected
                          </span>
                        )}
                      </div>
                      <div className="p-4">
                        <p className="font-display text-lg font-bold text-[#1C1917]">
                          {item.name}
                        </p>
                        {item.note && (
                          <p className="mt-1 text-sm text-[#57534E]">{item.note}</p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[#E4DFD5] bg-white sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E4DFD5] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="truncate font-display text-base font-bold text-[#1C1917] sm:text-lg">
              {addingNew ? 'Add New Catalogue Item' : title}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!addingNew && (
              <button
                type="button"
                onClick={() => setCustomerMode(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#065F46] bg-emerald-50 px-3 py-1.5 text-xs font-medium text-[#065F46] hover:bg-emerald-100"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Show to customer</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2EFE9]"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {addingNew ? (
          <form onSubmit={(e) => void handleCreateItem(e)} className="overflow-y-auto p-4 sm:p-5 space-y-4">
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
                {formError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#1C1917]">
                Item name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Enter item name"
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:border-[#065F46] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#1C1917]">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as CatalogueCategory;
                    setNewCategory(nextCat);
                    if (!unitTouchedByUser) {
                      setNewUnit(getDefaultUnitForCategory(nextCat));
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm"
                >
                  {CATALOGUE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1C1917]">Unit</label>
                <select
                  value={newUnit}
                  onChange={(e) => {
                    setNewUnit(e.target.value as CatalogueUnit);
                    setUnitTouchedByUser(true);
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm"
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
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="e.g. Matte black, 25mm"
                className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1C1917]">Photo (optional)</label>
              <div className="mt-1.5 flex items-center gap-3">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-[#E4DFD5] bg-[#F2EFE9]">
                  {newPhotoUrl ? (
                    <img src={newPhotoUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#78716C]">
                      <Package className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Processing...' : newPhotoUrl ? 'Change Photo' : 'Add Photo'}</span>
                </button>
                {newPhotoUrl && (
                  <button
                    type="button"
                    onClick={() => setNewPhotoUrl(null)}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E4DFD5]">
              <button
                type="button"
                onClick={() => setAddingNew(false)}
                className="min-h-[42px] rounded-lg border border-[#E4DFD5] bg-white px-4 py-2 text-sm font-medium text-[#1C1917]"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={saving || uploading}
                className="min-h-[42px] rounded-lg bg-[#065F46] px-5 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-60"
              >
                {saving ? 'Adding...' : 'Save & Select'}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="border-b border-[#E4DFD5] p-3 sm:px-5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search items..."
                    className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] py-2 pl-9 pr-3 text-sm focus:border-[#065F46] focus:outline-none"
                  />
                </div>
                {canCreateMaterial && (
                  <button
                    type="button"
                    onClick={() => setAddingNew(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#065F46] px-3 py-2 text-xs font-medium text-white hover:bg-[#047857]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add new item</span>
                  </button>
                )}
              </div>

              {category === 'All' && (
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {(['All', ...CATALOGUE_CATEGORIES] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFilterCategory(cat)}
                      className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        filterCategory === cat
                          ? 'border-[#065F46] bg-[#065F46] text-white'
                          : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-5">
              {activeItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-8 text-center space-y-2">
                  <Package className="mx-auto h-8 w-8 text-[#78716C]" />
                  <p className="text-sm font-medium text-[#1C1917]">No items found</p>
                  <p className="text-xs text-[#57534E]">
                    {canCreateMaterial
                      ? 'Use "Add new item" above to add one to the catalogue.'
                      : 'Ask management or procurement to add items in Materials Catalogue.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {activeItems.map((item) => {
                    const isSelected = selectedId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelect(item);
                          onClose();
                        }}
                        className={`flex flex-col overflow-hidden rounded-xl border bg-white text-left transition-all ${
                          isSelected
                            ? 'border-[#065F46] ring-2 ring-[#065F46]/20'
                            : 'border-[#E4DFD5] hover:border-[#065F46]/60'
                        }`}
                      >
                        <div className="relative h-28 w-full bg-[#F2EFE9]">
                          {item.photoUrl ? (
                            <img
                              src={item.photoUrl}
                              alt={item.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#78716C]">
                              <Package className="h-7 w-7" />
                            </div>
                          )}
                          {isSelected && (
                            <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#065F46] text-white">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="line-clamp-2 text-xs font-semibold text-[#1C1917]">
                            {item.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#57534E]">
                            {getCatalogueUnitLabel(item.unit)}
                          </p>
                          {item.note && (
                            <p className="mt-1 line-clamp-1 text-[11px] text-[#78716C]">
                              {item.note}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {onClear && selectedId && (
              <div className="border-t border-[#E4DFD5] px-4 py-3 flex justify-between items-center">
                <button
                  type="button"
                  onClick={() => {
                    onClear();
                    onClose();
                  }}
                  className="text-xs font-medium text-red-700 hover:underline"
                >
                  Clear selection
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[38px] rounded-lg border border-[#E4DFD5] bg-white px-4 py-1.5 text-xs font-medium text-[#1C1917]"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
