export type MeasurementUnit = 'inches' | 'cm' | 'feet';

export interface AccessoriesRuleConfig {
  isDoubleLayer?: boolean;
  ringsPerPanel?: number | null;
  runnersPerInch?: number | null;
  bracketsPerPipeFoot?: number | null;
  stoppersPerTrack?: number | null;
  endCapsPerPipe?: number | null;
  canvasMultiplier?: number | null;
  tapeMultiplier?: number | null;
}

export interface CalculationProfileConfig {
  curtainType: string;
  fullnessRatio: number | null;
  fabricWidthInches: number | null;
  fabricOrientation: string | null; // 'vertical' | 'horizontal'
  hemAllowanceInches: number | null;
  headingAllowanceInches: number | null;
  bottomAllowanceInches: number | null;
  patternRepeatInches: number | null;
  clothBufferPct: number | null;
  pipeBufferInches: number | null;
  accessoriesConfigJson?: AccessoriesRuleConfig | null;
  isConfigured: boolean;
  formulaNotes?: string | null;
  defaultImageUrl?: string | null;
}

export type WindowMountType = 'window' | 'wall_curtain' | 'glass_curtain';

export interface WindowCalculationInput {
  id?: number;
  roomCategory: string;
  windowCode: string;
  curtainType: string;
  mountType?: string | null;
  width: number;
  height: number;
  unit: string;
  pipeExtraInches?: number | null;
  bracketType?: string | null;
  bracketQty: number;
  beltRequired: boolean;
  sideHookQty: number;
  endCapType?: string | null;
  endCapQty: number;
  frontCloth?: string | null;
  backCloth?: string | null;
  cloth1?: string | null;
  cloth2?: string | null;
  cloth3?: string | null;
}

export interface MaterialLineItem {
  category:
    | 'cloth_1'
    | 'cloth_2'
    | 'cloth_3'
    | 'pipe'
    | 'bracket'
    | 'ring'
    | 'runner'
    | 'end_cap'
    | 'stopper'
    | 'canvas'
    | 'tape'
    | 'side_hook'
    | 'belt';
  itemName: string;
  qty: number;
  unit: string;
}

export interface WindowCalculationResult {
  configured: boolean;
  missingParameters: string[];
  widthInches: number;
  heightInches: number;
  pipeLengthInches: number;
  pipeLengthFeet: number;
  panelsCount: number | null;
  clothMetresTotal: number | null;
  materials: MaterialLineItem[];
  message: string;
}

export interface RoomCalculationSummary {
  roomCategory: string;
  windowCount: number;
  configuredCount: number;
  unconfiguredCount: number;
  totalClothMetres: number;
  totalPipeFeet: number;
  materials: MaterialLineItem[];
}

export interface OrderCalculationSummary {
  allConfigured: boolean;
  unconfiguredWindows: string[];
  totalWindows: number;
  byRoom: RoomCalculationSummary[];
  consolidatedMaterials: MaterialLineItem[];
}

export function toInches(value: number, unit: string): number {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  switch (unit) {
    case 'cm':
      return safe / 2.54;
    case 'feet':
    case 'ft':
      return safe * 12;
    case 'inches':
    default:
      return safe;
  }
}

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function getMissingProfileParameters(profile?: CalculationProfileConfig | null): string[] {
  if (!profile) return ['Calculation profile missing'];
  const missing: string[] = [];
  if (!profile.isConfigured) missing.push('Management approval toggle');
  if (profile.fullnessRatio === null || profile.fullnessRatio <= 0) missing.push('Curtain fullness');
  if (profile.fabricWidthInches === null || profile.fabricWidthInches <= 0)
    missing.push('Fabric width');
  if (profile.hemAllowanceInches === null || profile.hemAllowanceInches < 0)
    missing.push('Hem allowance');
  if (profile.headingAllowanceInches === null || profile.headingAllowanceInches < 0)
    missing.push('Heading allowance');
  if (profile.bottomAllowanceInches === null || profile.bottomAllowanceInches < 0)
    missing.push('Bottom allowance');
  if (profile.clothBufferPct === null || profile.clothBufferPct < 0)
    missing.push('Cloth buffer %');
  if (profile.pipeBufferInches === null || profile.pipeBufferInches < 0)
    missing.push('Pipe/rod buffer');
  return missing;
}

export function resolveEffectivePipeExtraInches(
  win: Pick<WindowCalculationInput, 'curtainType' | 'mountType' | 'pipeExtraInches'>,
  profilePipeBufferInches?: number | null
): number {
  if (typeof win.pipeExtraInches === 'number' && Number.isFinite(win.pipeExtraInches)) {
    return Math.max(0, win.pipeExtraInches);
  }
  if (
    win.mountType === 'wall_curtain' ||
    win.mountType === 'glass_curtain' ||
    win.curtainType.includes('Inside the Window')
  ) {
    return 0;
  }
  if (typeof profilePipeBufferInches === 'number' && Number.isFinite(profilePipeBufferInches)) {
    return Math.max(0, profilePipeBufferInches);
  }
  return 10;
}

export function calculateWindowMaterials(
  win: WindowCalculationInput,
  profile?: CalculationProfileConfig | null
): WindowCalculationResult {
  const widthInches = round2(toInches(win.width, win.unit));
  const heightInches = round2(toInches(win.height, win.unit));
  const missingParameters = getMissingProfileParameters(profile);
  const pipeExtraIn = resolveEffectivePipeExtraInches(win, profile?.pipeBufferInches);
  const rawPipeInches = widthInches > 0 ? round2(widthInches + pipeExtraIn) : 0;

  if (!profile || missingParameters.length > 0 || widthInches <= 0 || heightInches <= 0) {
    return {
      configured: false,
      missingParameters:
        widthInches <= 0 || heightInches <= 0
          ? [...missingParameters, 'Window dimensions']
          : missingParameters,
      widthInches,
      heightInches,
      pipeLengthInches: rawPipeInches,
      pipeLengthFeet: round2(rawPipeInches / 12),
      panelsCount: null,
      clothMetresTotal: null,
      materials: [],
      message:
        missingParameters.length > 0
          ? `Requires management configuration: ${missingParameters.join(', ')}`
          : 'Enter valid window width and height.',
    };
  }

  const fullness = profile.fullnessRatio!;
  const fabricWidthIn = profile.fabricWidthInches!;
  const hemIn = profile.hemAllowanceInches!;
  const headingIn = profile.headingAllowanceInches!;
  const bottomIn = profile.bottomAllowanceInches!;
  const repeatIn = profile.patternRepeatInches ?? 0;
  const clothBufferMultiplier = 1 + (profile.clothBufferPct ?? 0) / 100;

  const isDouble =
    win.curtainType.startsWith('Double Curtain') ||
    Boolean(profile.accessoriesConfigJson?.isDoubleLayer);

  const pipeLengthInches = round2(widthInches + pipeExtraIn);
  const pipeLengthFeet = round2(pipeLengthInches / 12);
  const pipeLengthMetres = round2(pipeLengthInches * 0.0254);

  const requiredDropIn = heightInches + headingIn + bottomIn + (repeatIn > 0 ? repeatIn : 0);
  const requiredWidthIn = widthInches * fullness + hemIn;

  let panelsCount = 1;
  let singleLayerMetres = 0;

  if (profile.fabricOrientation === 'horizontal') {
    // Horizontal railroading: width runs along roll length
    panelsCount = Math.max(1, Math.ceil(requiredDropIn / fabricWidthIn));
    singleLayerMetres = round2(
      panelsCount * requiredWidthIn * 0.0254 * clothBufferMultiplier
    );
  } else {
    // Vertical drops: height runs along roll length
    panelsCount = Math.max(1, Math.ceil(requiredWidthIn / fabricWidthIn));
    singleLayerMetres = round2(
      panelsCount * requiredDropIn * 0.0254 * clothBufferMultiplier
    );
  }

  const materials: MaterialLineItem[] = [];

  if (isDouble) {
    const frontName = win.frontCloth?.trim() || win.cloth1?.trim() || 'Front Curtain Cloth';
    const backName = win.backCloth?.trim() || win.cloth2?.trim() || 'Back Curtain Cloth';
    materials.push({
      category: 'cloth_1',
      itemName: frontName,
      qty: singleLayerMetres,
      unit: 'm',
    });
    materials.push({
      category: 'cloth_2',
      itemName: backName,
      qty: singleLayerMetres,
      unit: 'm',
    });
    if (win.cloth3?.trim()) {
      materials.push({
        category: 'cloth_3',
        itemName: win.cloth3.trim(),
        qty: singleLayerMetres,
        unit: 'm',
      });
    }
  } else {
    if (win.cloth1?.trim() || win.frontCloth?.trim()) {
      materials.push({
        category: 'cloth_1',
        itemName: (win.cloth1 || win.frontCloth)!.trim(),
        qty: singleLayerMetres,
        unit: 'm',
      });
    } else {
      materials.push({
        category: 'cloth_1',
        itemName: 'Primary Curtain Cloth',
        qty: singleLayerMetres,
        unit: 'm',
      });
    }
    if (win.cloth2?.trim()) {
      materials.push({
        category: 'cloth_2',
        itemName: win.cloth2.trim(),
        qty: singleLayerMetres,
        unit: 'm',
      });
    }
    if (win.cloth3?.trim()) {
      materials.push({
        category: 'cloth_3',
        itemName: win.cloth3.trim(),
        qty: singleLayerMetres,
        unit: 'm',
      });
    }
  }

  const layerCount = isDouble ? 2 : 1;
  const totalClothMetres = round2(singleLayerMetres * layerCount);

  materials.push({
    category: 'pipe',
    itemName: isDouble ? 'Curtain Pipe / Track (Double Layer)' : 'Curtain Pipe / Track',
    qty: round2(pipeLengthMetres * layerCount),
    unit: 'm',
  });

  const acc = profile.accessoriesConfigJson || {};
  const bracketQty =
    win.bracketQty > 0
      ? win.bracketQty
      : acc.bracketsPerPipeFoot
        ? Math.max(2, Math.ceil(pipeLengthFeet * acc.bracketsPerPipeFoot))
        : 0;
  if (bracketQty > 0) {
    materials.push({
      category: 'bracket',
      itemName: win.bracketType?.trim() || 'Standard Bracket',
      qty: bracketQty,
      unit: 'pcs',
    });
  }

  if (acc.ringsPerPanel && acc.ringsPerPanel > 0 && win.curtainType.includes('Ring')) {
    materials.push({
      category: 'ring',
      itemName: 'Curtain Rings',
      qty: Math.ceil(panelsCount * acc.ringsPerPanel),
      unit: 'pcs',
    });
  }

  if (acc.runnersPerInch && acc.runnersPerInch > 0 && win.curtainType.includes('Runner')) {
    materials.push({
      category: 'runner',
      itemName: 'Track Runners',
      qty: Math.ceil(widthInches * acc.runnersPerInch),
      unit: 'pcs',
    });
  }

  const endCapQty =
    win.endCapQty > 0
      ? win.endCapQty
      : acc.endCapsPerPipe
        ? Math.ceil(acc.endCapsPerPipe * layerCount)
        : 0;
  if (endCapQty > 0) {
    materials.push({
      category: 'end_cap',
      itemName: win.endCapType?.trim() || 'Standard End Cap',
      qty: endCapQty,
      unit: 'pcs',
    });
  }

  if (acc.stoppersPerTrack && acc.stoppersPerTrack > 0) {
    materials.push({
      category: 'stopper',
      itemName: 'Track Stoppers',
      qty: Math.ceil(acc.stoppersPerTrack * layerCount),
      unit: 'pcs',
    });
  }

  if (acc.canvasMultiplier && acc.canvasMultiplier > 0) {
    materials.push({
      category: 'canvas',
      itemName: 'Heading Canvas',
      qty: round2(requiredWidthIn * 0.0254 * acc.canvasMultiplier),
      unit: 'm',
    });
  }

  if (acc.tapeMultiplier && acc.tapeMultiplier > 0) {
    materials.push({
      category: 'tape',
      itemName: 'Pleat Tape',
      qty: round2(requiredWidthIn * 0.0254 * acc.tapeMultiplier),
      unit: 'm',
    });
  }

  if (win.sideHookQty > 0) {
    materials.push({
      category: 'side_hook',
      itemName: 'Side Hooks',
      qty: win.sideHookQty,
      unit: 'pcs',
    });
  }

  if (win.beltRequired) {
    materials.push({
      category: 'belt',
      itemName: 'Tie-Back Belt',
      qty: 2,
      unit: 'pcs',
    });
  }

  return {
    configured: true,
    missingParameters: [],
    widthInches,
    heightInches,
    pipeLengthInches,
    pipeLengthFeet,
    panelsCount,
    clothMetresTotal: totalClothMetres,
    materials,
    message: 'Calculated using approved management profile.',
  };
}

function mergeMaterialLines(items: MaterialLineItem[]): MaterialLineItem[] {
  const map = new Map<string, MaterialLineItem>();
  for (const item of items) {
    const key = `${item.category}::${item.itemName}::${item.unit}`;
    const existing = map.get(key);
    if (existing) {
      existing.qty = round2(existing.qty + item.qty);
    } else {
      map.set(key, { ...item });
    }
  }
  return Array.from(map.values());
}

export function calculateOrderMaterials(
  windowsList: WindowCalculationInput[],
  profilesByType: Map<string, CalculationProfileConfig>
): OrderCalculationSummary {
  const roomMap = new Map<string, { windows: WindowCalculationInput[]; results: WindowCalculationResult[] }>();
  const unconfiguredWindows: string[] = [];
  const allMaterials: MaterialLineItem[] = [];

  for (const win of windowsList) {
    const profile = profilesByType.get(win.curtainType);
    const result = calculateWindowMaterials(win, profile);
    if (!result.configured) {
      unconfiguredWindows.push(`${win.roomCategory} · ${win.windowCode}`);
    }
    allMaterials.push(...result.materials);

    const bucket = roomMap.get(win.roomCategory) || { windows: [], results: [] };
    bucket.windows.push(win);
    bucket.results.push(result);
    roomMap.set(win.roomCategory, bucket);
  }

  const byRoom: RoomCalculationSummary[] = Array.from(roomMap.entries()).map(
    ([roomCategory, bucket]) => {
      const roomMaterials: MaterialLineItem[] = [];
      let totalClothMetres = 0;
      let totalPipeFeet = 0;
      let configuredCount = 0;
      let unconfiguredCount = 0;

      for (const r of bucket.results) {
        if (r.configured) {
          configuredCount += 1;
          totalClothMetres += r.clothMetresTotal ?? 0;
          totalPipeFeet += r.pipeLengthFeet;
        } else {
          unconfiguredCount += 1;
        }
        roomMaterials.push(...r.materials);
      }

      return {
        roomCategory,
        windowCount: bucket.windows.length,
        configuredCount,
        unconfiguredCount,
        totalClothMetres: round2(totalClothMetres),
        totalPipeFeet: round2(totalPipeFeet),
        materials: mergeMaterialLines(roomMaterials),
      };
    }
  );

  return {
    allConfigured: windowsList.length > 0 && unconfiguredWindows.length === 0,
    unconfiguredWindows,
    totalWindows: windowsList.length,
    byRoom,
    consolidatedMaterials: mergeMaterialLines(allMaterials),
  };
}
