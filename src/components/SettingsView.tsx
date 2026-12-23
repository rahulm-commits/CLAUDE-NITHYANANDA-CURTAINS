import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Image as ImageIcon, Save, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import type { AccessoriesRuleConfig } from '../shared/calculation-engine';

interface ProfileRow {
  id: number;
  curtainType: string;
  fullnessRatio: number | null;
  fabricWidthInches: number | null;
  fabricOrientation: string | null;
  hemAllowanceInches: number | null;
  headingAllowanceInches: number | null;
  bottomAllowanceInches: number | null;
  patternRepeatInches: number | null;
  clothBufferPct: number | null;
  pipeBufferInches: number | null;
  accessoriesConfigJson: AccessoriesRuleConfig | null;
  isConfigured: boolean;
  formulaNotes: string | null;
  defaultImageUrl: string | null;
}

export const SettingsView: React.FC = () => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const loadProfiles = useCallback(async () => {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/calculation-profiles', { headers });
    const body = await res.json();
    if (res.ok) {
      const list: ProfileRow[] = body.profiles || [];
      setProfiles(list);
      setSelectedId((prev) => prev ?? (list[0]?.id || null));
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const active = profiles.find((p) => p.id === selectedId);
  const canEdit = canAccess('settings', 'canEdit');

  const updateField = (field: keyof ProfileRow, value: unknown) => {
    if (!active) return;
    setProfiles((prev) =>
      prev.map((p) => (p.id === active.id ? { ...p, [field]: value } : p))
    );
  };

  const updateAccField = (field: keyof AccessoriesRuleConfig, value: unknown) => {
    if (!active) return;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === active.id
          ? {
              ...p,
              accessoriesConfigJson: {
                ...(p.accessoriesConfigJson || {}),
                [field]: value,
              },
            }
          : p
      )
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !canEdit) return;
    setSaving(true);
    setMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/calculation-profiles/${active.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          fullnessRatio: active.fullnessRatio,
          fabricWidthInches: active.fabricWidthInches,
          fabricOrientation: active.fabricOrientation,
          hemAllowanceInches: active.hemAllowanceInches,
          headingAllowanceInches: active.headingAllowanceInches,
          bottomAllowanceInches: active.bottomAllowanceInches,
          patternRepeatInches: active.patternRepeatInches,
          clothBufferPct: active.clothBufferPct,
          pipeBufferInches: active.pipeBufferInches,
          accessoriesConfigJson: active.accessoriesConfigJson,
          isConfigured: active.isConfigured,
          formulaNotes: active.formulaNotes,
          defaultImageUrl: active.defaultImageUrl || null,
        }),
      });
      if (!res.ok) throw new Error('Failed to save profile.');
      setMessage(`Saved calculation settings & picture for ${active.curtainType}.`);
      await loadProfiles();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const numOrNull = (v: string) => (v === '' ? null : Number(v));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold text-[#1C1917]">
          Buffer &amp; Calculation Settings
        </h2>
        <p className="mt-1 text-sm text-[#57534E]">
          Configure independent calculation profiles, allowances, and material buffers for each
          curtain type. Existing orders preserve their calculation snapshot unless manually
          recalculated.
        </p>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-4 rounded-xl border border-[#E4DFD5] bg-white p-3 space-y-1">
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                p.id === selectedId
                  ? 'bg-[#065F46] font-semibold text-white'
                  : 'text-[#1C1917] hover:bg-[#FAF8F4]'
              }`}
            >
              <span className="truncate">{p.curtainType}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                {p.defaultImageUrl && (
                  <ImageIcon
                    className={`h-3.5 w-3.5 ${
                      p.id === selectedId ? 'text-emerald-200' : 'text-[#57534E]'
                    }`}
                    aria-label="Has default picture"
                  />
                )}
                {p.isConfigured ? (
                  <CheckCircle2
                    className={`h-4 w-4 ${
                      p.id === selectedId ? 'text-emerald-200' : 'text-emerald-700'
                    }`}
                  />
                ) : (
                  <AlertTriangle
                    className={`h-4 w-4 ${
                      p.id === selectedId ? 'text-amber-200' : 'text-amber-600'
                    }`}
                  />
                )}
              </span>
            </button>
          ))}
        </div>

        {active && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className="lg:col-span-8 rounded-xl border border-[#E4DFD5] bg-white p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3.5">
              <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                {active.curtainType}
              </h3>
              <label className="flex items-center gap-2 text-xs font-medium text-[#1C1917] cursor-pointer">
                <input
                  type="checkbox"
                  checked={active.isConfigured}
                  disabled={!canEdit}
                  onChange={(e) => updateField('isConfigured', e.target.checked)}
                  className="h-4 w-4 accent-[#065F46]"
                />
                <span>Approve &amp; Activate Profile</span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
              <div>
                <label className="block font-medium text-[#1C1917]">Curtain Fullness Ratio</label>
                <input
                  type="number"
                  step="0.1"
                  disabled={!canEdit}
                  value={active.fullnessRatio ?? ''}
                  onChange={(e) => updateField('fullnessRatio', numOrNull(e.target.value))}
                  placeholder="Needs management input"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Fabric Width (Inches)</label>
                <input
                  type="number"
                  step="0.5"
                  disabled={!canEdit}
                  value={active.fabricWidthInches ?? ''}
                  onChange={(e) => updateField('fabricWidthInches', numOrNull(e.target.value))}
                  placeholder="Needs management input"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Fabric Orientation</label>
                <select
                  disabled={!canEdit}
                  value={active.fabricOrientation || 'vertical'}
                  onChange={(e) => updateField('fabricOrientation', e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
                >
                  <option value="vertical">Vertical Drops</option>
                  <option value="horizontal">Horizontal Railroaded</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#1C1917]">Hem Allowance (Inches)</label>
                <input
                  type="number"
                  step="0.25"
                  disabled={!canEdit}
                  value={active.hemAllowanceInches ?? ''}
                  onChange={(e) => updateField('hemAllowanceInches', numOrNull(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">
                  Heading Allowance (Inches)
                </label>
                <input
                  type="number"
                  step="0.25"
                  disabled={!canEdit}
                  value={active.headingAllowanceInches ?? ''}
                  onChange={(e) =>
                    updateField('headingAllowanceInches', numOrNull(e.target.value))
                  }
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">
                  Bottom Allowance (Inches)
                </label>
                <input
                  type="number"
                  step="0.25"
                  disabled={!canEdit}
                  value={active.bottomAllowanceInches ?? ''}
                  onChange={(e) => updateField('bottomAllowanceInches', numOrNull(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>

              <div>
                <label className="block font-medium text-[#1C1917]">Pattern Repeat (Inches)</label>
                <input
                  type="number"
                  step="0.25"
                  disabled={!canEdit}
                  value={active.patternRepeatInches ?? ''}
                  onChange={(e) => updateField('patternRepeatInches', numOrNull(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Cloth Buffer (%)</label>
                <input
                  type="number"
                  step="0.5"
                  disabled={!canEdit}
                  value={active.clothBufferPct ?? ''}
                  onChange={(e) => updateField('clothBufferPct', numOrNull(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Pipe Buffer (Inches)</label>
                <input
                  type="number"
                  step="0.5"
                  disabled={!canEdit}
                  value={active.pipeBufferInches ?? ''}
                  onChange={(e) => updateField('pipeBufferInches', numOrNull(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 font-mono text-sm"
                />
              </div>
            </div>

            <div className="border-t border-[#E4DFD5] pt-4 space-y-3">
              <p className="text-xs font-semibold text-[#57534E]">
                Accessory Calculation Multipliers (Optional per Curtain Type)
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                <div>
                  <label className="block text-[#1C1917]">Rings / Panel</label>
                  <input
                    type="number"
                    step="1"
                    disabled={!canEdit}
                    value={active.accessoriesConfigJson?.ringsPerPanel ?? ''}
                    onChange={(e) => updateAccField('ringsPerPanel', numOrNull(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[#1C1917]">Runners / Inch</label>
                  <input
                    type="number"
                    step="0.05"
                    disabled={!canEdit}
                    value={active.accessoriesConfigJson?.runnersPerInch ?? ''}
                    onChange={(e) => updateAccField('runnersPerInch', numOrNull(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[#1C1917]">Stoppers / Track</label>
                  <input
                    type="number"
                    step="1"
                    disabled={!canEdit}
                    value={active.accessoriesConfigJson?.stoppersPerTrack ?? ''}
                    onChange={(e) => updateAccField('stoppersPerTrack', numOrNull(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[#1C1917]">Tape Multiplier</label>
                  <input
                    type="number"
                    step="0.1"
                    disabled={!canEdit}
                    value={active.accessoriesConfigJson?.tapeMultiplier ?? ''}
                    onChange={(e) => updateAccField('tapeMultiplier', numOrNull(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="border-t border-[#E4DFD5] pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#1C1917]">
                    Default Picture for This Curtain Type
                  </p>
                  <p className="text-[11px] text-[#57534E]">
                    Shown automatically on measurement cards whenever &ldquo;{active.curtainType}
                    &rdquo; is selected.
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[36px]">
                      <Upload className="h-3.5 w-3.5 text-[#065F46]" />
                      <span>{active.defaultImageUrl ? 'Replace Picture' : 'Upload Picture'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const dataUrl = await compressImageFile(file, 800, 0.8);
                            updateField('defaultImageUrl', dataUrl);
                          } catch {
                            setMessage('Unable to read the selected image.');
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {active.defaultImageUrl && (
                      <button
                        type="button"
                        onClick={() => updateField('defaultImageUrl', null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 min-h-[36px]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-center">
                <div className="sm:col-span-5">
                  {active.defaultImageUrl ? (
                    <img
                      src={active.defaultImageUrl}
                      alt={active.curtainType}
                      className="h-36 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] object-cover"
                    />
                  ) : (
                    <div className="flex h-36 w-full flex-col items-center justify-center rounded-lg border border-dashed border-[#E4DFD5] bg-[#FAF8F4] text-xs text-[#57534E]">
                      <ImageIcon className="mb-1.5 h-6 w-6 text-[#A8A29E]" />
                      <span>No default picture uploaded</span>
                    </div>
                  )}
                </div>
                <div className="sm:col-span-7 text-xs space-y-1.5">
                  <label className="block font-medium text-[#1C1917]">
                    Or Paste Image URL (Optional)
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={
                      active.defaultImageUrl?.startsWith('data:image/')
                        ? ''
                        : active.defaultImageUrl || ''
                    }
                    onChange={(e) =>
                      updateField('defaultImageUrl', e.target.value.trim() || null)
                    }
                    placeholder={
                      active.defaultImageUrl?.startsWith('data:image/')
                        ? 'Uploaded image attached (click Remove to clear)'
                        : 'https://...'
                    }
                    className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-xs"
                  />
                </div>
              </div>
            </div>

            {canEdit && (
              <div className="flex justify-end border-t border-[#E4DFD5] pt-4">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
                >
                  <Save className="h-4 w-4" />
                  <span>{saving ? 'Saving...' : 'Save Calculation Profile'}</span>
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
