import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import {
  convertMeasurement,
  type AccessoriesRuleConfig,
} from '../shared/calculation-engine';
import {
  formatPresetRange,
  LAYER_HEADINGS,
  PLEAT_STYLE_SUGGESTIONS,
  type DefaultOrderOptions,
  type LayerHeading,
  type MeasurementUnitValue,
  type MountTypeValue,
  type RingRunnerPreset,
} from '../shared/curtain-config';
import { AddCurtainTypeModal, type CurtainTypeOption } from './AddCurtainTypeModal';

interface ProfileRow {
  id: number;
  curtainType: string;
  isCustom?: boolean;
  isActive?: boolean;
  layerCount?: number;
  frontHeading?: string | null;
  backHeading?: string | null;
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

interface OverlapPair {
  aId: number;
  bId: number;
  aName: string;
  bName: string;
  hardwareType: 'ring' | 'runner';
  pleatStyle: string;
}

export const SettingsView: React.FC = () => {
  const { getAuthHeaders, canAccess } = useAuth();
  const canEdit = canAccess('settings', 'canEdit');

  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  // Add Curtain Type modal
  const [showAddType, setShowAddType] = useState(false);
  const [editingMetaName, setEditingMetaName] = useState('');
  const [showRenameBox, setShowRenameBox] = useState(false);

  // Order defaults
  const [defaults, setDefaults] = useState<DefaultOrderOptions>({
    defaultCurtainType: '',
    defaultMountType: 'window',
    defaultUnit: 'inches',
  });
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Ring & Runner Presets
  const [presets, setPresets] = useState<RingRunnerPreset[]>([]);
  const [overlaps, setOverlaps] = useState<OverlapPair[]>([]);
  const [presetViewUnit, setPresetViewUnit] = useState<MeasurementUnitValue>('inches');
  const [showPresetForm, setShowPresetForm] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<number | null>(null);
  const [pName, setPName] = useState('');
  const [pType, setPType] = useState<'ring' | 'runner'>('ring');
  const [pStyleChoice, setPStyleChoice] = useState<string>(PLEAT_STYLE_SUGGESTIONS[0]);
  const [pStyleCustom, setPStyleCustom] = useState('');
  const [pUnit, setPUnit] = useState<MeasurementUnitValue>('inches');
  const [pWidthFrom, setPWidthFrom] = useState('');
  const [pWidthTo, setPWidthTo] = useState('');
  const [pLenFrom, setPLenFrom] = useState('');
  const [pLenTo, setPLenTo] = useState('');
  const [pCount, setPCount] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  const loadAll = useCallback(async () => {
    const headers = await getAuthHeaders();
    const [profRes, defRes, preRes] = await Promise.all([
      fetch('/api/calculation-profiles', { headers }),
      fetch('/api/settings/defaults', { headers }),
      fetch('/api/ring-runner-presets', { headers }),
    ]);
    if (profRes.ok) {
      const body = await profRes.json();
      const list: ProfileRow[] = body.profiles || [];
      setProfiles(list);
      setSelectedId((prev) => prev ?? (list[0]?.id || null));
    }
    if (defRes.ok) {
      const body = await defRes.json();
      if (body.defaults) setDefaults(body.defaults);
    }
    if (preRes.ok) {
      const body = await preRes.json();
      setPresets(body.presets || []);
      setOverlaps(body.overlaps || []);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const active = profiles.find((p) => p.id === selectedId);

  const updateField = (field: keyof ProfileRow, value: unknown) => {
    if (!active) return;
    setProfiles((prev) => prev.map((p) => (p.id === active.id ? { ...p, [field]: value } : p)));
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
      setMessage({
        text: `Saved calculation settings & picture for ${active.curtainType}.`,
        tone: 'ok',
      });
      await loadAll();
    } catch (err: unknown) {
      setMessage({
        text: err instanceof Error ? err.message : 'Unable to save settings.',
        tone: 'err',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingDefaults(true);
    setMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/settings/defaults', {
        method: 'PUT',
        headers,
        body: JSON.stringify(defaults),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save defaults.');
      setDefaults(body.defaults);
      setMessage({ text: 'Saved default curtain type, mount type, and unit.', tone: 'ok' });
    } catch (err: unknown) {
      setMessage({ text: err instanceof Error ? err.message : 'Unable to save defaults.', tone: 'err' });
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleRenameOrToggleType = async (patch: {
    name?: string;
    isActive?: boolean;
    layerCount?: 1 | 2;
    frontHeading?: LayerHeading;
    backHeading?: LayerHeading | null;
  }) => {
    if (!active || !canEdit) return;
    setMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/curtain-types/${active.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patch),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Unable to update curtain type.');
      setShowRenameBox(false);
      setMessage({ text: `Updated curtain type "${body.curtainType.curtainType}".`, tone: 'ok' });
      await loadAll();
    } catch (err: unknown) {
      setMessage({ text: err instanceof Error ? err.message : 'Update failed.', tone: 'err' });
    }
  };

  const openNewPresetForm = () => {
    setEditingPresetId(null);
    setPName('');
    setPType('ring');
    setPStyleChoice(PLEAT_STYLE_SUGGESTIONS[0]);
    setPStyleCustom('');
    setPUnit('inches');
    setPWidthFrom('');
    setPWidthTo('');
    setPLenFrom('');
    setPLenTo('');
    setPCount('');
    setShowPresetForm(true);
  };

  const openEditPreset = (p: RingRunnerPreset) => {
    setEditingPresetId(p.id);
    setPName(p.name);
    setPType(p.hardwareType);
    if ((PLEAT_STYLE_SUGGESTIONS as readonly string[]).includes(p.pleatStyle)) {
      setPStyleChoice(p.pleatStyle);
      setPStyleCustom('');
    } else {
      setPStyleChoice('__custom__');
      setPStyleCustom(p.pleatStyle);
    }
    setPUnit(p.inputUnit);
    setPWidthFrom(String(convertMeasurement(p.widthFromIn, 'inches', p.inputUnit)));
    setPWidthTo(String(convertMeasurement(p.widthToIn, 'inches', p.inputUnit)));
    setPLenFrom(p.lengthFromIn !== null ? String(convertMeasurement(p.lengthFromIn, 'inches', p.inputUnit)) : '');
    setPLenTo(p.lengthToIn !== null ? String(convertMeasurement(p.lengthToIn, 'inches', p.inputUnit)) : '');
    setPCount(String(p.countPerPiece));
    setShowPresetForm(true);
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const pleatStyle = pStyleChoice === '__custom__' ? pStyleCustom.trim() : pStyleChoice;
    if (!pName.trim() || !pleatStyle || pWidthFrom === '' || pWidthTo === '' || pCount === '') {
      setMessage({ text: 'Fill name, pleat style, width range, and count per piece.', tone: 'err' });
      return;
    }
    setSavingPreset(true);
    setMessage(null);
    try {
      const headers = await getAuthHeaders();
      const payload = {
        name: pName.trim(),
        hardwareType: pType,
        pleatStyle,
        inputUnit: pUnit,
        widthFrom: Number(pWidthFrom),
        widthTo: Number(pWidthTo),
        lengthFrom: pLenFrom === '' ? null : Number(pLenFrom),
        lengthTo: pLenTo === '' ? null : Number(pLenTo),
        countPerPiece: Number(pCount),
      };
      const res = await fetch(
        editingPresetId ? `/api/ring-runner-presets/${editingPresetId}` : '/api/ring-runner-presets',
        {
          method: editingPresetId ? 'PATCH' : 'POST',
          headers,
          body: JSON.stringify(payload),
        }
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save preset.');
      setPresets(body.presets || []);
      setOverlaps(body.overlaps || []);
      setShowPresetForm(false);
      setMessage({
        text: editingPresetId
          ? `Updated preset "${body.preset.name}". Already measured windows keep their saved numbers until recalculated.`
          : `Added preset "${body.preset.name}".`,
        tone: 'ok',
      });
    } catch (err: unknown) {
      setMessage({ text: err instanceof Error ? err.message : 'Unable to save preset.', tone: 'err' });
    } finally {
      setSavingPreset(false);
    }
  };

  const handleTogglePresetActive = async (p: RingRunnerPreset) => {
    if (!canEdit) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/ring-runner-presets/${p.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ isActive: !p.isActive }),
    });
    const body = await res.json();
    if (res.ok) {
      setPresets(body.presets || []);
      setOverlaps(body.overlaps || []);
    } else {
      setMessage({ text: body.error || 'Unable to update preset.', tone: 'err' });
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
          Configure curtain types, defaults for new orders, ring/runner presets, and calculation
          profiles. Existing orders keep their saved numbers unless recalculated.
        </p>
      </div>

      {message && (
        <div
          className={`rounded-xl border p-3.5 text-sm ${
            message.tone === 'err'
              ? 'border-red-200 bg-red-50 text-red-950'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Default Options for New Orders */}
      <form
        onSubmit={(e) => void handleSaveDefaults(e)}
        className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-[#1C1917]">
              Defaults for New Orders
            </h3>
            <p className="text-xs text-[#57534E]">
              Preselected on new orders in Measurements. Staff can still change them per order.
            </p>
          </div>
          {canEdit && (
            <button
              type="submit"
              disabled={savingDefaults}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] min-h-[38px]"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingDefaults ? 'Saving...' : 'Save Defaults'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
          <div>
            <label className="block font-medium text-[#1C1917]">Default Curtain Type</label>
            <select
              disabled={!canEdit}
              value={defaults.defaultCurtainType}
              onChange={(e) => setDefaults((d) => ({ ...d, defaultCurtainType: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[40px]"
            >
              {profiles
                .filter((p) => p.isActive !== false || p.curtainType === defaults.defaultCurtainType)
                .map((p) => (
                  <option key={p.id} value={p.curtainType}>
                    {p.curtainType}
                    {p.isActive === false ? ' (Inactive)' : ''}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-[#1C1917]">Default Mount Type</label>
            <select
              disabled={!canEdit}
              value={defaults.defaultMountType}
              onChange={(e) =>
                setDefaults((d) => ({ ...d, defaultMountType: e.target.value as MountTypeValue }))
              }
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[40px]"
            >
              <option value="window">Window</option>
              <option value="wall_curtain">Wall Curtain</option>
              <option value="glass_curtain">Glass Curtain</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-[#1C1917]">Default Measuring Unit</label>
            <select
              disabled={!canEdit}
              value={defaults.defaultUnit}
              onChange={(e) =>
                setDefaults((d) => ({ ...d, defaultUnit: e.target.value as MeasurementUnitValue }))
              }
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm min-h-[40px]"
            >
              <option value="inches">Inches</option>
              <option value="cm">Centimetres (cm)</option>
              <option value="feet">Feet</option>
            </select>
          </div>
        </div>
      </form>

      {/* Curtain Types & Calculation Profiles */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-4 rounded-xl border border-[#E4DFD5] bg-white p-3 space-y-2 h-fit">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-xs font-semibold text-[#57534E]">Curtain Types</span>
            {canEdit && (
              <button
                type="button"
                onClick={() => setShowAddType(true)}
                className="inline-flex items-center gap-1 rounded-md border border-[#065F46] px-2 py-1 text-[11px] font-semibold text-[#065F46] hover:bg-emerald-50"
              >
                <Plus className="h-3 w-3" />
                <span>Add curtain type</span>
              </button>
            )}
          </div>
          <div className="space-y-1">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedId(p.id);
                  setShowRenameBox(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                  p.id === selectedId
                    ? 'bg-[#065F46] font-semibold text-white'
                    : p.isActive === false
                      ? 'text-[#78716C] bg-[#FAF8F4]'
                      : 'text-[#1C1917] hover:bg-[#FAF8F4]'
                }`}
              >
                <div className="min-w-0">
                  <span className="block truncate">{p.curtainType}</span>
                  {(p.isCustom || p.isActive === false) && (
                    <span
                      className={`text-[10px] ${
                        p.id === selectedId ? 'text-emerald-200' : 'text-[#57534E]'
                      }`}
                    >
                      {p.isCustom ? 'Custom' : ''}
                      {p.isCustom && p.isActive === false ? ' · ' : ''}
                      {p.isActive === false ? 'Inactive' : ''}
                    </span>
                  )}
                </div>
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
        </div>

        {active && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className="lg:col-span-8 rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4DFD5] pb-3.5">
              <div className="space-y-1">
                <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                  {active.curtainType}
                </h3>
                <p className="text-[11px] text-[#57534E]">
                  {active.layerCount === 2
                    ? `Double layer · Front: ${active.frontHeading || 'Other'} · Back: ${active.backHeading || 'Other'}`
                    : `Single layer · ${active.frontHeading || 'Other'}`}
                  {active.isCustom ? ' · Custom type' : ' · Built-in type'}
                </p>
                {canEdit && active.isCustom && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMetaName(active.curtainType);
                        setShowRenameBox((v) => !v);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[#E4DFD5] px-2 py-1 text-[11px] font-medium hover:bg-[#FAF8F4]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Rename</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleRenameOrToggleType({ isActive: active.isActive === false })
                      }
                      className="rounded border border-[#E4DFD5] px-2 py-1 text-[11px] font-medium hover:bg-[#FAF8F4]"
                    >
                      {active.isActive === false ? 'Make Active' : 'Make Inactive'}
                    </button>
                  </div>
                )}
              </div>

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

            {showRenameBox && active.isCustom && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                <input
                  type="text"
                  value={editingMetaName}
                  onChange={(e) => setEditingMetaName(e.target.value)}
                  className="flex-1 rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-sm min-w-[180px]"
                />
                <button
                  type="button"
                  onClick={() => void handleRenameOrToggleType({ name: editingMetaName })}
                  className="rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white"
                >
                  Save Name
                </button>
                <button
                  type="button"
                  onClick={() => setShowRenameBox(false)}
                  className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
              </div>
            )}

            {active.isCustom && canEdit && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                <div>
                  <label className="block font-medium text-[#1C1917]">Layers</label>
                  <select
                    value={active.layerCount === 2 ? '2' : '1'}
                    onChange={(e) =>
                      void handleRenameOrToggleType({
                        layerCount: e.target.value === '2' ? 2 : 1,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="1">Single layer</option>
                    <option value="2">Double (Front &amp; Back)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#1C1917]">
                    {active.layerCount === 2 ? 'Front Heading' : 'Heading'}
                  </label>
                  <select
                    value={active.frontHeading || 'Other'}
                    onChange={(e) =>
                      void handleRenameOrToggleType({
                        frontHeading: e.target.value as LayerHeading,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-xs"
                  >
                    {LAYER_HEADINGS.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                {active.layerCount === 2 && (
                  <div>
                    <label className="block font-medium text-[#1C1917]">Back Heading</label>
                    <select
                      value={active.backHeading || 'Other'}
                      onChange={(e) =>
                        void handleRenameOrToggleType({
                          backHeading: e.target.value as LayerHeading,
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-xs"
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
            )}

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
                Accessory Calculation Multipliers (Optional Fallback per Curtain Type)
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
                            setMessage({ text: 'Unable to read the selected image.', tone: 'err' });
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

      {/* Ring and Runner Presets Section */}
      <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#1C1917]">
              Ring and runner presets
            </h3>
            <p className="text-xs text-[#57534E]">
              Create size-based presets for rings or runners per cloth piece. Editing a preset does
              not change windows already measured unless Recalculate is pressed or the window is
              saved again.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={presetViewUnit}
              onChange={(e) => setPresetViewUnit(e.target.value as MeasurementUnitValue)}
              className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-xs font-medium min-h-[38px]"
              aria-label="Show ranges in unit"
            >
              <option value="inches">Show in inches</option>
              <option value="cm">Show in cm</option>
              <option value="feet">Show in feet</option>
            </select>
            {canEdit && (
              <button
                type="button"
                onClick={openNewPresetForm}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] min-h-[38px]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Preset</span>
              </button>
            )}
          </div>
        </div>

        {overlaps.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
              <span>Overlapping active presets detected</span>
            </p>
            <ul className="list-disc pl-5 space-y-0.5">
              {overlaps.map((o) => (
                <li key={`${o.aId}-${o.bId}`}>
                  <strong>{o.aName}</strong> and <strong>{o.bName}</strong> ({o.hardwareType} ·{' '}
                  {o.pleatStyle}) overlap in size range.
                </li>
              ))}
            </ul>
          </div>
        )}

        {showPresetForm && canEdit && (
          <form
            onSubmit={(e) => void handleSavePreset(e)}
            className="rounded-xl border border-[#065F46]/40 bg-[#FAF8F4] p-4 space-y-3 text-xs"
          >
            <p className="font-semibold text-[#1C1917]">
              {editingPresetId ? 'Edit Preset' : 'New Ring / Runner Preset'}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block font-medium text-[#1C1917]">Preset Name *</label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="e.g. Standard 48–60 in"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">For</label>
                <select
                  value={pType}
                  onChange={(e) => setPType(e.target.value as 'ring' | 'runner')}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                >
                  <option value="ring">Ring</option>
                  <option value="runner">Runner</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Pleat Style *</label>
                <select
                  value={pStyleChoice}
                  onChange={(e) => setPStyleChoice(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm"
                >
                  {PLEAT_STYLE_SUGGESTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                  <option value="__custom__">Custom name...</option>
                </select>
                {pStyleChoice === '__custom__' && (
                  <input
                    type="text"
                    required
                    value={pStyleCustom}
                    onChange={(e) => setPStyleCustom(e.target.value)}
                    placeholder="Type pleat style"
                    className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 text-sm"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
              <div>
                <label className="block font-medium text-[#1C1917]">Unit</label>
                <select
                  value={pUnit}
                  onChange={(e) => setPUnit(e.target.value as MeasurementUnitValue)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm"
                >
                  <option value="inches">Inches</option>
                  <option value="cm">cm</option>
                  <option value="feet">Feet</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Width From *</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={pWidthFrom}
                  onChange={(e) => setPWidthFrom(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Width To *</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={pWidthTo}
                  onChange={(e) => setPWidthTo(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Length From</label>
                <input
                  type="number"
                  step="0.1"
                  value={pLenFrom}
                  onChange={(e) => setPLenFrom(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Length To</label>
                <input
                  type="number"
                  step="0.1"
                  value={pLenTo}
                  onChange={(e) => setPLenTo(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C1917]">Count / Piece *</label>
                <input
                  type="number"
                  step="1"
                  min={0}
                  required
                  value={pCount}
                  onChange={(e) => setPCount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowPresetForm(false)}
                className="rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPreset}
                className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857]"
              >
                {savingPreset ? 'Saving...' : 'Save Preset'}
              </button>
            </div>
          </form>
        )}

        {presets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-6 text-center text-xs text-[#57534E]">
            No ring or runner presets added yet. Add your own presets above when ready.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4DFD5] bg-[#F2EFE9] font-semibold text-[#57534E]">
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">For</th>
                  <th className="px-3 py-2.5">Pleat Style</th>
                  <th className="px-3 py-2.5">Cloth Width</th>
                  <th className="px-3 py-2.5">Cloth Length</th>
                  <th className="px-3 py-2.5 text-right">Count / Piece</th>
                  <th className="px-3 py-2.5">Status</th>
                  {canEdit && <th className="px-3 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DFD5]">
                {presets.map((p) => {
                  const hasOverlap = overlaps.some((o) => o.aId === p.id || o.bId === p.id);
                  return (
                    <tr
                      key={p.id}
                      className={p.isActive ? (hasOverlap ? 'bg-amber-50/40' : '') : 'bg-[#FAF8F4] text-[#78716C]'}
                    >
                      <td className="px-3 py-2.5 font-medium text-[#1C1917]">
                        {p.name}
                        {hasOverlap && (
                          <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                            Overlaps
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 capitalize">{p.hardwareType}</td>
                      <td className="px-3 py-2.5">{p.pleatStyle}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {formatPresetRange(p.widthFromIn, p.widthToIn, presetViewUnit, convertMeasurement)}
                      </td>
                      <td className="px-3 py-2.5 font-mono">
                        {formatPresetRange(p.lengthFromIn, p.lengthToIn, presetViewUnit, convertMeasurement)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#1C1917]">
                        {p.countPerPiece}
                      </td>
                      <td className="px-3 py-2.5">{p.isActive ? 'Active' : 'Inactive'}</td>
                      {canEdit && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => openEditPreset(p)}
                            className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-[#FAF8F4]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTogglePresetActive(p)}
                            className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-[#FAF8F4]"
                          >
                            {p.isActive ? 'Make Inactive' : 'Activate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AddCurtainTypeModal
        open={showAddType}
        onClose={() => setShowAddType(false)}
        canSaveShared={canEdit}
        onCreatedShared={(created: CurtainTypeOption) => {
          setSelectedId(created.id);
          setMessage({
            text: `Added "${created.curtainType}". Configure its calculation settings and approve it when ready.`,
            tone: 'ok',
          });
          void loadAll();
        }}
      />
    </div>
  );
};
