import React, { useState } from 'react';
import { Upload, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import { LAYER_HEADINGS, type LayerHeading } from '../shared/curtain-config';

export interface CurtainTypeOption {
  id: number;
  curtainType: string;
  isCustom: boolean;
  isActive: boolean;
  isConfigured: boolean;
  layerCount: 1 | 2;
  frontHeading: string;
  backHeading: string | null;
  defaultImageUrl: string | null;
}

interface AddCurtainTypeModalProps {
  open: boolean;
  onClose: () => void;
  canSaveShared: boolean;
  onCreatedShared: (item: CurtainTypeOption) => void;
  onUseOrderOnly?: (customName: string) => void;
}

export const AddCurtainTypeModal: React.FC<AddCurtainTypeModalProps> = ({
  open,
  onClose,
  canSaveShared,
  onCreatedShared,
  onUseOrderOnly,
}) => {
  const { getAuthHeaders } = useAuth();
  const [name, setName] = useState('');
  const [layerCount, setLayerCount] = useState<1 | 2>(1);
  const [frontHeading, setFrontHeading] = useState<LayerHeading>('Ring');
  const [backHeading, setBackHeading] = useState<LayerHeading>('Runner');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const reset = () => {
    setName('');
    setLayerCount(1);
    setFrontHeading('Ring');
    setBackHeading('Runner');
    setImageUrl(null);
    setError(null);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) {
      setError('Enter a curtain type name.');
      return;
    }

    if (!canSaveShared) {
      if (onUseOrderOnly) {
        onUseOrderOnly(clean);
      }
      handleClose();
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/curtain-types', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: clean,
          layerCount,
          frontHeading,
          backHeading: layerCount === 2 ? backHeading : null,
          defaultImageUrl: imageUrl,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error || 'Unable to save curtain type.');
        return;
      }
      onCreatedShared(body.curtainType);
      handleClose();
    } catch {
      setError('Network error while saving curtain type.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
          <h3 className="font-display text-base font-bold text-[#1C1917]">
            {canSaveShared ? 'Add Curtain Type' : 'Use Custom Curtain Type'}
          </h3>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1 text-[#57534E] hover:bg-[#F2EFE9]"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!canSaveShared && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950">
            Only Management / Owner can add a curtain type to the shared list. You can type a
            custom name to use for this order only.
          </p>
        )}

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-900">
            {error}
          </p>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-[#1C1917]">Curtain Type Name *</label>
            <input
              type="text"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Pinch Pleat Sheer"
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm min-h-[42px]"
            />
          </div>

          {canSaveShared && (
            <>
              <div>
                <label className="block font-medium text-[#1C1917]">Cloth Layers</label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLayerCount(1)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium min-h-[40px] ${
                      layerCount === 1
                        ? 'border-[#065F46] bg-emerald-50 text-[#065F46]'
                        : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917]'
                    }`}
                  >
                    Single layer
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayerCount(2)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium min-h-[40px] ${
                      layerCount === 2
                        ? 'border-[#065F46] bg-emerald-50 text-[#065F46]'
                        : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917]'
                    }`}
                  >
                    Double (Front &amp; Back)
                  </button>
                </div>
              </div>

              <div className={layerCount === 2 ? 'grid grid-cols-2 gap-3' : ''}>
                <div>
                  <label className="block font-medium text-[#1C1917]">
                    {layerCount === 2 ? 'Front Layer Heading' : 'Heading Style'}
                  </label>
                  <select
                    value={frontHeading}
                    onChange={(e) => setFrontHeading(e.target.value as LayerHeading)}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                  >
                    {LAYER_HEADINGS.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {layerCount === 2 && (
                  <div>
                    <label className="block font-medium text-[#1C1917]">Back Layer Heading</label>
                    <select
                      value={backHeading}
                      onChange={(e) => setBackHeading(e.target.value as LayerHeading)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[42px]"
                    >
                      {LAYER_HEADINGS.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-[#1C1917]">Picture (Optional)</label>
                <div className="mt-1 flex items-center gap-3">
                  {imageUrl && (
                    <img
                      src={imageUrl}
                      alt="Preview"
                      className="h-14 w-14 rounded-lg border border-[#E4DFD5] object-cover"
                    />
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs font-medium hover:bg-[#F2EFE9] min-h-[38px]">
                    <Upload className="h-3.5 w-3.5 text-[#065F46]" />
                    <span>{imageUrl ? 'Change Picture' : 'Upload Picture'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const dataUrl = await compressImageFile(file, 800, 0.8);
                          setImageUrl(dataUrl);
                        } catch {
                          setError('Unable to read the selected picture.');
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => setImageUrl(null)}
                      className="text-xs text-red-700 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#E4DFD5] pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-xs font-medium min-h-[40px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-60 min-h-[40px]"
          >
            {saving
              ? 'Saving...'
              : canSaveShared
                ? 'Save Curtain Type'
                : 'Use for This Order'}
          </button>
        </div>
      </form>
    </div>
  );
};
