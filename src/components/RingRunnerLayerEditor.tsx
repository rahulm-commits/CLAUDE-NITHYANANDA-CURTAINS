import React, { useState } from 'react';
import { BookmarkPlus, Package, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { convertMeasurement, toInches } from '../shared/calculation-engine';
import {
  formatPresetRange,
  getLayerHardwareType,
  matchPresetsForLayer,
  PLEAT_STYLE_SUGGESTIONS,
  resolveSourceLabel,
  type HardwareLayerConfig,
  type LayerHeading,
  type MeasurementUnitValue,
  type ResolvedLayerHardwareCount,
  type RingRunnerPreset,
} from '../shared/curtain-config';

interface RingRunnerLayerEditorProps {
  layerKey: 'front' | 'back';
  layerLabel: string;
  heading: LayerHeading;
  windowUnit: MeasurementUnitValue;
  suggestedClothWidthIn: number | null;
  suggestedClothLengthIn: number | null;
  config: HardwareLayerConfig;
  resolvedCount?: ResolvedLayerHardwareCount;
  presets: RingRunnerPreset[];
  canEdit: boolean;
  canSavePreset: boolean;
  onChange: (next: HardwareLayerConfig) => void;
  onOpenCataloguePicker: (category: 'Ring' | 'Runner', layerKey: 'front' | 'back') => void;
  onPresetSaved: (presets: RingRunnerPreset[]) => void;
}

export const RingRunnerLayerEditor: React.FC<RingRunnerLayerEditorProps> = ({
  layerKey,
  layerLabel,
  heading,
  windowUnit,
  suggestedClothWidthIn,
  suggestedClothLengthIn,
  config,
  resolvedCount,
  presets,
  canEdit,
  canSavePreset,
  onChange,
  onOpenCataloguePicker,
  onPresetSaved,
}) => {
  const { getAuthHeaders } = useAuth();
  const [customStyleMode, setCustomStyleMode] = useState(
    Boolean(
      config.pleatStyle &&
        !(PLEAT_STYLE_SUGGESTIONS as readonly string[]).includes(config.pleatStyle)
    )
  );
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [savePresetName, setSavePresetName] = useState('');
  const [savePresetStyle, setSavePresetStyle] = useState(
    config.pleatStyle || PLEAT_STYLE_SUGGESTIONS[0]
  );
  const [savePresetWFrom, setSavePresetWFrom] = useState('');
  const [savePresetWTo, setSavePresetWTo] = useState('');
  const [savePresetLFrom, setSavePresetLFrom] = useState('');
  const [savePresetLTo, setSavePresetLTo] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [savePresetError, setSavePresetError] = useState<string | null>(null);

  const hwType = getLayerHardwareType(heading, config.usesRunners);

  // If Pleated layer without runners enabled, show toggle only
  if (heading === 'Pleated' && !config.usesRunners) {
    return (
      <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#1C1917]">{layerLabel} (Pleated)</p>
          <p className="text-xs text-[#57534E]">Enable if this pleated layer uses track runners.</p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1C1917] cursor-pointer">
          <input
            type="checkbox"
            disabled={!canEdit}
            checked={Boolean(config.usesRunners)}
            onChange={(e) =>
              onChange({
                ...config,
                heading,
                usesRunners: e.target.checked,
              })
            }
            className="h-4 w-4 accent-[#065F46]"
          />
          <span>Uses runners</span>
        </label>
      </div>
    );
  }

  if (!hwType) return null;

  const isRing = hwType === 'ring';
  const dimUnit: MeasurementUnitValue = config.clothDimUnit || windowUnit;
  const effectiveClothWidth =
    config.clothWidthValue !== null && config.clothWidthValue !== undefined
      ? config.clothWidthValue
      : suggestedClothWidthIn
        ? convertMeasurement(suggestedClothWidthIn, 'inches', dimUnit)
        : null;
  const effectiveClothLength =
    config.clothLengthValue !== null && config.clothLengthValue !== undefined
      ? config.clothLengthValue
      : suggestedClothLengthIn
        ? convertMeasurement(suggestedClothLengthIn, 'inches', dimUnit)
        : null;

  const clothWidthIn = effectiveClothWidth ? toInches(effectiveClothWidth, dimUnit) : null;
  const clothLengthIn = effectiveClothLength ? toInches(effectiveClothLength, dimUnit) : null;

  const { styleMatches, exactMatches } = matchPresetsForLayer({
    presets,
    hardwareType: hwType,
    pleatStyle: config.pleatStyle || null,
    clothWidthIn,
    clothLengthIn,
  });

  const typedPerPiece = isRing ? config.ringsPerPiece : config.runnersPerPiece;
  const hasTyped =
    typeof typedPerPiece === 'number' && Number.isFinite(typedPerPiece) && typedPerPiece >= 0;

  const pieces =
    typeof config.pieces === 'number' && Number.isFinite(config.pieces) && config.pieces > 0
      ? config.pieces
      : 0;

  // Live preview using the exact same priority rule as the server
  let livePerPiece: number | null = null;
  let liveSource: 'manual' | 'preset' | 'profile_setting' | 'not_set' = 'not_set';
  let liveTotal = 0;

  if (hasTyped) {
    livePerPiece = typedPerPiece!;
    liveSource = 'manual';
    liveTotal = Math.round(pieces * livePerPiece * 100) / 100;
  } else if (config.mode === 'preset' && typeof config.presetCountSnapshot === 'number') {
    livePerPiece = config.presetCountSnapshot;
    liveSource = 'preset';
    liveTotal = Math.round(pieces * livePerPiece * 100) / 100;
  } else if (resolvedCount && resolvedCount.source === 'profile_setting') {
    livePerPiece = resolvedCount.countPerPiece;
    liveSource = 'profile_setting';
    liveTotal = resolvedCount.total;
  }

  const openSavePreset = () => {
    const w = effectiveClothWidth ?? 0;
    const l = effectiveClothLength;
    setSavePresetName(
      `${isRing ? 'Ring' : 'Runner'} ${config.pleatStyle || 'Standard'} ${w > 0 ? w : ''}`.trim()
    );
    setSavePresetStyle(config.pleatStyle || PLEAT_STYLE_SUGGESTIONS[0]);
    setSavePresetWFrom(w > 0 ? String(Math.max(0, Math.floor(w - 2))) : '');
    setSavePresetWTo(w > 0 ? String(Math.ceil(w + 2)) : '');
    setSavePresetLFrom(l ? String(Math.max(0, Math.floor(l - 4))) : '');
    setSavePresetLTo(l ? String(Math.ceil(l + 4)) : '');
    setSavePresetError(null);
    setShowSavePreset(true);
  };

  const handleSaveAsPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasTyped) return;
    setSavingPreset(true);
    setSavePresetError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/ring-runner-presets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: savePresetName.trim(),
          hardwareType: hwType,
          pleatStyle: savePresetStyle.trim() || PLEAT_STYLE_SUGGESTIONS[0],
          inputUnit: dimUnit,
          widthFrom: Number(savePresetWFrom),
          widthTo: Number(savePresetWTo),
          lengthFrom: savePresetLFrom === '' ? null : Number(savePresetLFrom),
          lengthTo: savePresetLTo === '' ? null : Number(savePresetLTo),
          countPerPiece: typedPerPiece,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setSavePresetError(body.error || 'Could not save preset.');
        return;
      }
      onPresetSaved(body.presets || []);
      setShowSavePreset(false);
    } catch {
      setSavePresetError('Network error while saving preset.');
    } finally {
      setSavingPreset(false);
    }
  };

  const catName = isRing ? config.ringItemName : config.runnerItemName;
  const catId = isRing ? config.ringCatalogueItemId : config.runnerCatalogueItemId;

  return (
    <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-4 space-y-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[#1C1917]">
            {layerLabel} — {isRing ? 'Ring count' : 'Runner count'} ({heading})
          </p>
          <p className="text-[11px] text-[#57534E]">
            Source: <strong className="text-[#065F46]">{resolveSourceLabel(liveSource, config.presetName)}</strong>
          </p>
        </div>
        {heading === 'Pleated' && (
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(config.usesRunners)}
              onChange={(e) => onChange({ ...config, heading, usesRunners: e.target.checked })}
              className="h-3.5 w-3.5 accent-[#065F46]"
            />
            <span>Uses runners</span>
          </label>
        )}
      </div>

      {/* Catalogue Picker (names only — no prices in Measurements) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2">
        <div className="min-w-0">
          <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#57534E]">
            {isRing ? 'Ring from Catalogue' : 'Runner from Catalogue'}
          </span>
          <span className="block truncate text-xs font-medium text-[#1C1917]">
            {catName || (isRing ? 'Not chosen (uses "Curtain Rings")' : 'Not chosen (uses "Track Runners")')}
          </span>
        </div>
        {canEdit && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenCataloguePicker(isRing ? 'Ring' : 'Runner', layerKey)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 text-[11px] font-medium text-[#065F46] hover:bg-[#F2EFE9]"
            >
              <Package className="h-3.5 w-3.5" />
              <span>{catId ? 'Change' : 'Choose'}</span>
            </button>
            {catId && (
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...config,
                    heading,
                    ...(isRing
                      ? { ringCatalogueItemId: null, ringItemName: null }
                      : { runnerCatalogueItemId: null, runnerItemName: null }),
                  })
                }
                className="rounded border border-red-200 p-1 text-red-700 hover:bg-red-50"
                title="Clear catalogue item"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Mode toggle: Type it myself | Use preset */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => onChange({ ...config, heading, mode: 'manual' })}
          className={`rounded-lg border px-3 py-2 text-xs font-semibold min-h-[40px] ${
            config.mode !== 'preset'
              ? 'border-[#065F46] bg-[#065F46] text-white'
              : 'border-[#E4DFD5] bg-white text-[#1C1917]'
          }`}
        >
          Type it myself
        </button>
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => onChange({ ...config, heading, mode: 'preset' })}
          className={`rounded-lg border px-3 py-2 text-xs font-semibold min-h-[40px] ${
            config.mode === 'preset'
              ? 'border-[#065F46] bg-[#065F46] text-white'
              : 'border-[#E4DFD5] bg-white text-[#1C1917]'
          }`}
        >
          Use preset
        </button>
      </div>

      {/* Runner dimensions (pre-filled from calculation if available, editable) */}
      {!isRing && (
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block font-medium text-[#1C1917]">Cloth Width / pc</label>
            <input
              type="number"
              step="0.1"
              min={0}
              disabled={!canEdit}
              value={config.clothWidthValue ?? (suggestedClothWidthIn ? convertMeasurement(suggestedClothWidthIn, 'inches', dimUnit) : '')}
              onChange={(e) =>
                onChange({
                  ...config,
                  heading,
                  clothDimUnit: dimUnit,
                  clothWidthValue: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-[#1C1917]">Cloth Length / pc</label>
            <input
              type="number"
              step="0.1"
              min={0}
              disabled={!canEdit}
              value={config.clothLengthValue ?? (suggestedClothLengthIn ? convertMeasurement(suggestedClothLengthIn, 'inches', dimUnit) : '')}
              onChange={(e) =>
                onChange({
                  ...config,
                  heading,
                  clothDimUnit: dimUnit,
                  clothLengthValue: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-[#1C1917]">Unit</label>
            <select
              disabled={!canEdit}
              value={dimUnit}
              onChange={(e) =>
                onChange({
                  ...config,
                  heading,
                  clothDimUnit: e.target.value as MeasurementUnitValue,
                })
              }
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2 py-2 text-sm min-h-[38px]"
            >
              <option value="inches">in</option>
              <option value="cm">cm</option>
              <option value="feet">ft</option>
            </select>
          </div>
        </div>
      )}

      {/* Pieces + Manual or Preset Selection */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="block font-medium text-[#1C1917]">Number of cloth pieces</label>
          <input
            type="number"
            step="1"
            min={0}
            disabled={!canEdit}
            value={config.pieces ?? ''}
            onChange={(e) =>
              onChange({
                ...config,
                heading,
                pieces: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
              })
            }
            placeholder="e.g. 2"
            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-mono text-sm min-h-[42px]"
          />
        </div>

        <div>
          <label className="block font-medium text-[#1C1917]">
            {isRing ? 'Rings per piece' : 'Runners per piece'}
          </label>
          <div className="mt-1 flex gap-1.5">
            <input
              type="number"
              step="1"
              min={0}
              disabled={!canEdit}
              value={typedPerPiece ?? ''}
              onChange={(e) => {
                const nextVal = e.target.value === '' ? null : Math.max(0, Number(e.target.value));
                onChange({
                  ...config,
                  heading,
                  mode: nextVal !== null ? 'manual' : config.mode,
                  ...(isRing ? { ringsPerPiece: nextVal } : { runnersPerPiece: nextVal }),
                });
              }}
              placeholder={
                config.mode === 'preset' && typeof config.presetCountSnapshot === 'number'
                  ? `Preset: ${config.presetCountSnapshot}`
                  : 'Type count'
              }
              className="w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-mono text-sm min-h-[42px]"
            />
            {canSavePreset && hasTyped && (
              <button
                type="button"
                onClick={openSavePreset}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[#065F46] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#065F46] hover:bg-emerald-50"
                title="Save as preset"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Save as preset</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Preset chooser panel */}
      {config.mode === 'preset' && (
        <div className="rounded-lg border border-[#E4DFD5] bg-white p-3 space-y-2.5">
          <div>
            <label className="block font-medium text-[#1C1917]">1. Choose pleat style</label>
            <select
              disabled={!canEdit}
              value={customStyleMode ? '__custom__' : config.pleatStyle || ''}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomStyleMode(true);
                  onChange({
                    ...config,
                    heading,
                    pleatStyle: '',
                    presetId: null,
                    presetName: null,
                    presetCountSnapshot: null,
                  });
                } else {
                  setCustomStyleMode(false);
                  const style = e.target.value;
                  const match = matchPresetsForLayer({
                    presets,
                    hardwareType: hwType,
                    pleatStyle: style,
                    clothWidthIn,
                    clothLengthIn,
                  }).exactMatches[0];
                  onChange({
                    ...config,
                    heading,
                    mode: 'preset',
                    pleatStyle: style,
                    ...(isRing ? { ringsPerPiece: null } : { runnersPerPiece: null }),
                    presetId: match ? match.id : null,
                    presetName: match ? match.name : null,
                    presetCountSnapshot: match ? match.countPerPiece : null,
                  });
                }
              }}
              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
            >
              <option value="">Select pleat style...</option>
              {Array.from(
                new Set([
                  ...PLEAT_STYLE_SUGGESTIONS,
                  ...presets
                    .filter((p) => p.isActive && p.hardwareType === hwType)
                    .map((p) => p.pleatStyle),
                ])
              ).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
              <option value="__custom__">Other / custom...</option>
            </select>
            {customStyleMode && (
              <input
                type="text"
                disabled={!canEdit}
                value={config.pleatStyle || ''}
                onChange={(e) => onChange({ ...config, heading, pleatStyle: e.target.value })}
                placeholder="Type pleat style name"
                className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-sm"
              />
            )}
          </div>

          {config.pleatStyle && (
            <div className="space-y-1.5">
              <p className="font-medium text-[#1C1917]">2. Matching presets</p>
              {exactMatches.length === 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1.5">
                  <p>
                    No preset for this size
                    {clothWidthIn ? ` (${convertMeasurement(clothWidthIn, 'inches', dimUnit)} ${dimUnit})` : ''}.
                  </p>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...config, heading, mode: 'manual' })}
                      className="font-semibold text-[#065F46] hover:underline"
                    >
                      Type it myself instead
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {exactMatches.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        onChange({
                          ...config,
                          heading,
                          mode: 'preset',
                          presetId: p.id,
                          presetName: p.name,
                          presetCountSnapshot: p.countPerPiece,
                          ...(isRing ? { ringsPerPiece: null } : { runnersPerPiece: null }),
                        })
                      }
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left ${
                        config.presetId === p.id
                          ? 'border-[#065F46] bg-emerald-50 text-[#065F46]'
                          : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917]'
                      }`}
                    >
                      <span>
                        <strong className="block">{p.name}</strong>
                        <span className="text-[11px] text-[#57534E]">
                          Width: {formatPresetRange(p.widthFromIn, p.widthToIn, dimUnit, convertMeasurement)}
                          {p.lengthFromIn !== null || p.lengthToIn !== null
                            ? ` · Length: ${formatPresetRange(p.lengthFromIn, p.lengthToIn, dimUnit, convertMeasurement)}`
                            : ''}
                        </span>
                      </span>
                      <span className="font-mono text-sm font-bold">{p.countPerPiece}/pc</span>
                    </button>
                  ))}
                </div>
              )}

              {styleMatches.length > exactMatches.length && (
                <details className="pt-1 text-[11px] text-[#57534E]">
                  <summary className="cursor-pointer font-medium hover:text-[#1C1917]">
                    Choose another preset in &ldquo;{config.pleatStyle}&rdquo; ({styleMatches.length})
                  </summary>
                  <div className="mt-1.5 space-y-1">
                    {styleMatches
                      .filter((p) => !exactMatches.some((em) => em.id === p.id))
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            onChange({
                              ...config,
                              heading,
                              mode: 'preset',
                              presetId: p.id,
                              presetName: p.name,
                              presetCountSnapshot: p.countPerPiece,
                              ...(isRing ? { ringsPerPiece: null } : { runnersPerPiece: null }),
                            })
                          }
                          className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left ${
                            config.presetId === p.id
                              ? 'border-[#065F46] bg-emerald-50 text-[#065F46]'
                              : 'border-[#E4DFD5] bg-white text-[#1C1917]'
                          }`}
                        >
                          <span>
                            {p.name} ({formatPresetRange(p.widthFromIn, p.widthToIn, dimUnit, convertMeasurement)})
                          </span>
                          <span className="font-mono font-semibold">{p.countPerPiece}/pc</span>
                        </button>
                      ))}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      {/* Live Total Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
        <span className="text-xs text-[#1C1917]">
          {liveSource === 'profile_setting'
            ? `Total ${isRing ? 'rings' : 'runners'} (from Calculation Settings)`
            : `Total ${isRing ? 'rings' : 'runners'}: ${pieces} × ${livePerPiece ?? '—'}`}
        </span>
        <span className="font-mono text-base font-bold text-[#065F46]">
          {liveSource === 'not_set' ? 'Not set' : `${liveTotal} ${isRing ? 'rings' : 'runners'}`}
        </span>
      </div>

      {/* Save as preset inline dialog */}
      {showSavePreset && (
        <form
          onSubmit={(e) => void handleSaveAsPreset(e)}
          className="rounded-lg border border-[#065F46]/40 bg-white p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <p className="font-semibold text-[#1C1917]">Save {typedPerPiece}/pc as preset</p>
            <button type="button" onClick={() => setShowSavePreset(false)}>
              <X className="h-3.5 w-3.5 text-[#57534E]" />
            </button>
          </div>
          {savePresetError && <p className="text-xs text-red-700">{savePresetError}</p>}
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              required
              value={savePresetName}
              onChange={(e) => setSavePresetName(e.target.value)}
              placeholder="Preset name"
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              required
              value={savePresetStyle}
              onChange={(e) => setSavePresetStyle(e.target.value)}
              placeholder="Pleat style"
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              required
              step="0.1"
              value={savePresetWFrom}
              onChange={(e) => setSavePresetWFrom(e.target.value)}
              placeholder={`Width from (${dimUnit})`}
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 font-mono text-xs"
            />
            <input
              type="number"
              required
              step="0.1"
              value={savePresetWTo}
              onChange={(e) => setSavePresetWTo(e.target.value)}
              placeholder={`Width to (${dimUnit})`}
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 font-mono text-xs"
            />
            <input
              type="number"
              step="0.1"
              value={savePresetLFrom}
              onChange={(e) => setSavePresetLFrom(e.target.value)}
              placeholder={`Len from opt (${dimUnit})`}
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 font-mono text-xs"
            />
            <input
              type="number"
              step="0.1"
              value={savePresetLTo}
              onChange={(e) => setSavePresetLTo(e.target.value)}
              placeholder={`Len to opt (${dimUnit})`}
              className="rounded border border-[#E4DFD5] px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSavePreset(false)}
              className="rounded border border-[#E4DFD5] px-3 py-1 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingPreset}
              className="rounded bg-[#065F46] px-3 py-1 text-xs font-semibold text-white"
            >
              {savingPreset ? 'Saving...' : 'Save Preset'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
