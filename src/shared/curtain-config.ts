import { CURTAIN_TYPES } from './rbac.ts';

export type MeasurementUnitValue = 'inches' | 'cm' | 'feet';
export type MountTypeValue = 'window' | 'wall_curtain' | 'glass_curtain';

export const LAYER_HEADINGS = ['Ring', 'Runner', 'Ripple', 'Pleated', 'Other'] as const;
export type LayerHeading = (typeof LAYER_HEADINGS)[number];

export const PLEAT_STYLE_SUGGESTIONS = ['Standard', 'Small gap', 'Wide pleats'] as const;

export const MAX_WINDOW_PHOTOS = 5;

export interface CurtainTypeMeta {
  curtainType: string;
  isDoubleLayer: boolean;
  layerCount: 1 | 2;
  frontHeading: LayerHeading;
  backHeading: LayerHeading | null;
  isCustom: boolean;
  isActive: boolean;
}

export interface DefaultOrderOptions {
  defaultCurtainType: string;
  defaultMountType: MountTypeValue;
  defaultUnit: MeasurementUnitValue;
}

export interface RingRunnerPreset {
  id: number;
  name: string;
  normalizedName?: string;
  hardwareType: 'ring' | 'runner';
  pleatStyle: string;
  normalizedPleatStyle?: string;
  widthFromIn: number;
  widthToIn: number;
  lengthFromIn: number | null;
  lengthToIn: number | null;
  inputUnit: MeasurementUnitValue;
  countPerPiece: number;
  isActive: boolean;
}

export interface HardwareLayerConfig {
  heading?: LayerHeading;
  usesRunners?: boolean; // Allows a Pleated layer to count runners
  mode: 'manual' | 'preset';
  pieces: number | null;
  // Ring fields
  ringsPerPiece?: number | null;
  ringCatalogueItemId?: number | null;
  ringItemName?: string | null;
  // Runner fields
  clothWidthValue?: number | null;
  clothLengthValue?: number | null;
  clothDimUnit?: MeasurementUnitValue;
  runnersPerPiece?: number | null;
  runnerCatalogueItemId?: number | null;
  runnerItemName?: string | null;
  // Preset snapshot (frozen on save so preset edits never silently change measured windows)
  pleatStyle?: string | null;
  presetId?: number | null;
  presetName?: string | null;
  presetCountSnapshot?: number | null;
}

export interface WindowHardwareConfig {
  front?: HardwareLayerConfig | null;
  back?: HardwareLayerConfig | null;
}

export type HardwareCountSource = 'manual' | 'preset' | 'profile_setting' | 'not_set';

export interface ResolvedLayerHardwareCount {
  layer: 'front' | 'back';
  hardwareType: 'ring' | 'runner';
  pieces: number;
  countPerPiece: number | null;
  total: number;
  source: HardwareCountSource;
  sourceLabel: string;
  catalogueItemId: number | null;
  itemName: string;
  pleatStyle: string | null;
  presetId: number | null;
  presetName: string | null;
}

export const BUILT_IN_CURTAIN_TYPE_META: Record<
  string,
  { layerCount: 1 | 2; frontHeading: LayerHeading; backHeading: LayerHeading | null }
> = {
  'Double Curtain (Front Ring, Back Pleated Ring)': {
    layerCount: 2,
    frontHeading: 'Ring',
    backHeading: 'Ring',
  },
  'Double Curtain (Front Ring, Back Pleated Runner)': {
    layerCount: 2,
    frontHeading: 'Ring',
    backHeading: 'Runner',
  },
  'Double Curtain (Front Ripple, Back Pleated Runner)': {
    layerCount: 2,
    frontHeading: 'Ripple',
    backHeading: 'Runner',
  },
  'Ripple Curtain': {
    layerCount: 1,
    frontHeading: 'Ripple',
    backHeading: null,
  },
  'Ring Curtain': {
    layerCount: 1,
    frontHeading: 'Ring',
    backHeading: null,
  },
  'Pleated Curtain': {
    layerCount: 1,
    frontHeading: 'Pleated',
    backHeading: null,
  },
  'Ripple Curtain (Inside the Window)': {
    layerCount: 1,
    frontHeading: 'Ripple',
    backHeading: null,
  },
  'Ring Curtain (Inside the Window)': {
    layerCount: 1,
    frontHeading: 'Ring',
    backHeading: null,
  },
  'Pleated Curtain (Inside the Window)': {
    layerCount: 1,
    frontHeading: 'Pleated',
    backHeading: null,
  },
};

export function normalizeCurtainName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizePleatStyle(style: string): string {
  return style.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isValidLayerHeading(val: unknown): val is LayerHeading {
  return typeof val === 'string' && (LAYER_HEADINGS as readonly string[]).includes(val);
}

export function isBuiltInCurtainType(name: string): boolean {
  const norm = normalizeCurtainName(name);
  return (CURTAIN_TYPES as readonly string[]).some((ct) => normalizeCurtainName(ct) === norm);
}

export function inferHeadingFromName(text: string): LayerHeading {
  const low = text.toLowerCase();
  if (low.includes('ring')) return 'Ring';
  if (low.includes('runner')) return 'Runner';
  if (low.includes('ripple')) return 'Ripple';
  if (low.includes('pleat')) return 'Pleated';
  return 'Other';
}

export function resolveCurtainTypeMeta(
  curtainType: string,
  profileMeta?: {
    isCustom?: boolean | null;
    isActive?: boolean | null;
    layerCount?: number | null;
    frontHeading?: string | null;
    backHeading?: string | null;
    accessoriesConfigJson?: { isDoubleLayer?: boolean } | null;
  } | null
): CurtainTypeMeta {
  const builtIn = BUILT_IN_CURTAIN_TYPE_META[curtainType];
  if (builtIn) {
    return {
      curtainType,
      isDoubleLayer: builtIn.layerCount === 2,
      layerCount: builtIn.layerCount,
      frontHeading: builtIn.frontHeading,
      backHeading: builtIn.backHeading,
      isCustom: false,
      isActive: profileMeta?.isActive !== false,
    };
  }

  if (profileMeta && (profileMeta.frontHeading || profileMeta.layerCount)) {
    const isDouble =
      profileMeta.layerCount === 2 || Boolean(profileMeta.accessoriesConfigJson?.isDoubleLayer);
    const frontHeading: LayerHeading = isValidLayerHeading(profileMeta.frontHeading)
      ? profileMeta.frontHeading
      : inferHeadingFromName(curtainType);
    const backHeading: LayerHeading | null = isDouble
      ? isValidLayerHeading(profileMeta.backHeading)
        ? profileMeta.backHeading
        : 'Other'
      : null;
    return {
      curtainType,
      isDoubleLayer: isDouble,
      layerCount: isDouble ? 2 : 1,
      frontHeading,
      backHeading,
      isCustom: Boolean(profileMeta.isCustom ?? true),
      isActive: profileMeta.isActive !== false,
    };
  }

  // Fallback for order-only custom curtain type name entered by staff
  const low = curtainType.toLowerCase();
  const isDouble =
    low.includes('double') ||
    (low.includes('front') && low.includes('back')) ||
    Boolean(profileMeta?.accessoriesConfigJson?.isDoubleLayer);
  if (isDouble) {
    const parts = low.split('back');
    const frontHeading = inferHeadingFromName(parts[0] || low);
    const backHeading = inferHeadingFromName(parts[1] || low);
    return {
      curtainType,
      isDoubleLayer: true,
      layerCount: 2,
      frontHeading,
      backHeading,
      isCustom: true,
      isActive: true,
    };
  }

  return {
    curtainType,
    isDoubleLayer: false,
    layerCount: 1,
    frontHeading: inferHeadingFromName(low),
    backHeading: null,
    isCustom: true,
    isActive: true,
  };
}

export function getLayerHardwareType(
  heading: LayerHeading | null | undefined,
  usesRunners?: boolean | null
): 'ring' | 'runner' | null {
  if (!heading) return null;
  if (heading === 'Ring') return 'ring';
  if (heading === 'Runner' || heading === 'Ripple') return 'runner';
  if (heading === 'Pleated' && usesRunners) return 'runner';
  return null;
}

export function parseWindowHardwareConfig(raw: unknown): WindowHardwareConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const cleanLayer = (l: unknown): HardwareLayerConfig | null => {
    if (!l || typeof l !== 'object') return null;
    const r = l as Record<string, unknown>;
    const toPosOrNull = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const toIdOrNull = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isInteger(n) && n > 0 ? n : null;
    };
    const mode = r.mode === 'preset' ? 'preset' : 'manual';
    const dimUnit: MeasurementUnitValue =
      r.clothDimUnit === 'cm' || r.clothDimUnit === 'feet' ? r.clothDimUnit : 'inches';

    return {
      heading: isValidLayerHeading(r.heading) ? r.heading : undefined,
      usesRunners: Boolean(r.usesRunners),
      mode,
      pieces: toPosOrNull(r.pieces),
      ringsPerPiece: toPosOrNull(r.ringsPerPiece),
      ringCatalogueItemId: toIdOrNull(r.ringCatalogueItemId),
      ringItemName: typeof r.ringItemName === 'string' ? r.ringItemName.trim() || null : null,
      clothWidthValue: toPosOrNull(r.clothWidthValue),
      clothLengthValue: toPosOrNull(r.clothLengthValue),
      clothDimUnit: dimUnit,
      runnersPerPiece: toPosOrNull(r.runnersPerPiece),
      runnerCatalogueItemId: toIdOrNull(r.runnerCatalogueItemId),
      runnerItemName: typeof r.runnerItemName === 'string' ? r.runnerItemName.trim() || null : null,
      pleatStyle: typeof r.pleatStyle === 'string' ? r.pleatStyle.trim() || null : null,
      presetId: toIdOrNull(r.presetId),
      presetName: typeof r.presetName === 'string' ? r.presetName.trim() || null : null,
      presetCountSnapshot: toPosOrNull(r.presetCountSnapshot),
    };
  };

  const front = cleanLayer(obj.front);
  const back = cleanLayer(obj.back);
  if (!front && !back) return null;
  return { front, back };
}

export function presetsOverlap(a: RingRunnerPreset, b: RingRunnerPreset): boolean {
  if (!a.isActive || !b.isActive) return false;
  if (a.hardwareType !== b.hardwareType) return false;
  if (normalizePleatStyle(a.pleatStyle) !== normalizePleatStyle(b.pleatStyle)) return false;

  // Width overlap (inclusive endpoints)
  const widthOverlaps = a.widthFromIn <= b.widthToIn && b.widthFromIn <= a.widthToIn;
  if (!widthOverlaps) return false;

  // Length overlap (if either preset has no length restriction, treat as unbounded)
  const aHasLen = a.lengthFromIn !== null || a.lengthToIn !== null;
  const bHasLen = b.lengthFromIn !== null || b.lengthToIn !== null;
  if (!aHasLen || !bHasLen) return true;

  const aMin = a.lengthFromIn ?? 0;
  const aMax = a.lengthToIn ?? Number.POSITIVE_INFINITY;
  const bMin = b.lengthFromIn ?? 0;
  const bMax = b.lengthToIn ?? Number.POSITIVE_INFINITY;
  return aMin <= bMax && bMin <= aMax;
}

export function findOverlappingPresetPairs(
  presets: RingRunnerPreset[]
): Array<{ aId: number; bId: number; aName: string; bName: string; hardwareType: 'ring' | 'runner'; pleatStyle: string }> {
  const overlaps: Array<{
    aId: number;
    bId: number;
    aName: string;
    bName: string;
    hardwareType: 'ring' | 'runner';
    pleatStyle: string;
  }> = [];
  for (let i = 0; i < presets.length; i++) {
    for (let j = i + 1; j < presets.length; j++) {
      if (presetsOverlap(presets[i], presets[j])) {
        overlaps.push({
          aId: presets[i].id,
          bId: presets[j].id,
          aName: presets[i].name,
          bName: presets[j].name,
          hardwareType: presets[i].hardwareType,
          pleatStyle: presets[i].pleatStyle,
        });
      }
    }
  }
  return overlaps;
}

export function matchPresetsForLayer(params: {
  presets: RingRunnerPreset[];
  hardwareType: 'ring' | 'runner';
  pleatStyle?: string | null;
  clothWidthIn?: number | null;
  clothLengthIn?: number | null;
}): {
  styleMatches: RingRunnerPreset[];
  exactMatches: RingRunnerPreset[];
} {
  const activeForType = params.presets.filter(
    (p) => p.isActive && p.hardwareType === params.hardwareType
  );
  const normStyle = params.pleatStyle ? normalizePleatStyle(params.pleatStyle) : '';
  const styleMatches = normStyle
    ? activeForType.filter((p) => normalizePleatStyle(p.pleatStyle) === normStyle)
    : activeForType;

  const w = params.clothWidthIn;
  const l = params.clothLengthIn;
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) {
    return { styleMatches, exactMatches: [] };
  }

  const exactMatches = styleMatches.filter((p) => {
    const widthOk = w >= p.widthFromIn - 0.01 && w <= p.widthToIn + 0.01;
    if (!widthOk) return false;
    const hasLen = p.lengthFromIn !== null || p.lengthToIn !== null;
    if (!hasLen) return true;
    if (typeof l !== 'number' || !Number.isFinite(l) || l <= 0) return false;
    const minL = p.lengthFromIn ?? 0;
    const maxL = p.lengthToIn ?? Number.POSITIVE_INFINITY;
    return l >= minL - 0.01 && l <= maxL + 0.01;
  });

  return { styleMatches, exactMatches };
}

export function resolveSourceLabel(source: HardwareCountSource, presetName?: string | null): string {
  switch (source) {
    case 'manual':
      return 'Typed for this window';
    case 'preset':
      return presetName ? `Preset: ${presetName}` : 'From preset';
    case 'profile_setting':
      return 'Calculation Settings default';
    case 'not_set':
    default:
      return 'Not set';
  }
}

export function formatPresetRange(
  fromIn: number | null,
  toIn: number | null,
  unit: MeasurementUnitValue,
  convertFn: (val: number, from: string, to: string) => number
): string {
  const short = unit === 'inches' ? 'in' : unit === 'feet' ? 'ft' : 'cm';
  if (fromIn === null && toIn === null) return 'Any';
  const f = fromIn !== null ? convertFn(fromIn, 'inches', unit) : 0;
  const t = toIn !== null ? convertFn(toIn, 'inches', unit) : null;
  if (t === null) return `${f}+ ${short}`;
  return `${f}–${t} ${short}`;
}

export function getDefaultUnitShort(unit: MeasurementUnitValue): string {
  if (unit === 'cm') return 'cm';
  if (unit === 'feet') return 'ft';
  return 'in';
}
