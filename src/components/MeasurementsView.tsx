import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CopyPlus,
  CreditCard,
  Eye,
  Image as ImageIcon,
  Minus,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';
import {
  convertMeasurement,
  round2,
  toInches,
  type OrderCalculationSummary,
  type WindowCalculationResult,
  type WindowMountType,
} from '../shared/calculation-engine';
import {
  pricingUnitToCalcUnit,
  type CatalogueCategory,
  type OtherWindowMaterialItem,
} from '../shared/catalogue';
import {
  resolveCurtainTypeMeta,
  type CurtainTypeMeta,
  type HardwareLayerConfig,
  type LayerHeading,
  type RingRunnerPreset,
  type WindowHardwareConfig,
} from '../shared/curtain-config';
import { CURTAIN_TYPES, DEFAULT_ROOM_CATEGORIES, type ModuleKey } from '../shared/rbac';
import { extractPhoneSearchDigits } from '../shared/phone';
import { AddCurtainTypeModal, type CurtainTypeOption } from './AddCurtainTypeModal';
import { CataloguePickerModal, type PickerCatalogueItem } from './CataloguePickerModal';
import { RingRunnerLayerEditor } from './RingRunnerLayerEditor';
import { WindowPhotosPanel } from './WindowPhotosPanel';

interface WindowRow {
  id: number;
  orderId: number;
  roomCategory: string;
  windowCode: string;
  curtainType: string;
  mountType: string;
  hasCustomDetails: boolean;
  width: number;
  height: number;
  unit: string;
  pipeExtraInches: number;
  pipeCatalogueItemId?: number | null;
  pipeName?: string | null;
  bracketType: string | null;
  bracketCatalogueItemId?: number | null;
  bracketQty: number;
  beltRequired: boolean;
  sideHookQty: number;
  endCapType: string | null;
  endCapCatalogueItemId?: number | null;
  endCapQty: number;
  frontCloth: string | null;
  frontClothCatalogueItemId?: number | null;
  frontClothImageUrl: string | null;
  backCloth: string | null;
  backClothCatalogueItemId?: number | null;
  backClothImageUrl: string | null;
  cloth1: string | null;
  cloth1CatalogueItemId?: number | null;
  cloth1ImageUrl: string | null;
  cloth2: string | null;
  cloth2CatalogueItemId?: number | null;
  cloth2ImageUrl: string | null;
  cloth3: string | null;
  cloth3CatalogueItemId?: number | null;
  cloth3ImageUrl: string | null;
  otherMaterialsJson?: OtherWindowMaterialItem[] | null;
  hardwareConfigJson?: WindowHardwareConfig | null;
  photoCount?: number;
  firstPhotoThumbUrl?: string | null;
  notes: string | null;
  liveCalculation: WindowCalculationResult;
}

interface CommonDetails {
  curtainType: string;
  mountType: WindowMountType;
  unit: 'inches' | 'cm' | 'feet';
  isSaved?: boolean;
}

interface OrderOption {
  id: number;
  orderNumber: string;
  customerName: string;
  customerCode?: string;
  customerPhone?: string;
  homeTag?: string;
  homeAddress?: string;
  advanceTotalInr: number;
  totalPaidInr: number;
  totalOrderValueInr: number;
  windowCount?: number;
  commonCurtainType?: string | null;
  commonMountType?: string | null;
  measurementUnit?: string | null;
}

interface PaymentRow {
  id: number;
  amountInr: number;
  paymentType: string;
  method: string;
  paymentDate: string;
  transactionRef: string | null;
  recordedByName: string | null;
}

interface RoomSlot {
  index: number;
  category: string; // '' | DEFAULT_ROOM_CATEGORIES[i] | '__custom__'
  customName: string;
}

type FlowStep =
  | 'select_order'
  | 'window_count'
  | 'assign_rooms'
  | 'common_details'
  | 'all_windows'
  | 'window_detail';

const CUSTOM_ROOM_OPTION = '__custom__';

const UNIT_SHORT_LABEL: Record<string, string> = {
  inches: 'in',
  cm: 'cm',
  feet: 'ft',
};

const UNIT_FULL_LABEL: Record<string, string> = {
  inches: 'Inches (in)',
  cm: 'Centimetres (cm)',
  feet: 'Feet (ft)',
};

const MOUNT_TYPE_OPTIONS: Array<{ value: WindowMountType; label: string; shortLabel: string }> = [
  { value: 'window', label: 'Standard Window (+10" / +5" Pipe)', shortLabel: 'Standard Window' },
  {
    value: 'wall_curtain',
    label: 'Wall Curtain (Wall-to-Wall Ends / Partition)',
    shortLabel: 'Wall Curtain',
  },
  {
    value: 'glass_curtain',
    label: 'Glass Curtain / Partition (Wall-to-Wall Ends)',
    shortLabel: 'Glass Curtain',
  },
];

const STEP_ITEMS: Array<{ key: FlowStep; num: number; label: string }> = [
  { key: 'select_order', num: 1, label: 'Order' },
  { key: 'window_count', num: 2, label: 'Count' },
  { key: 'assign_rooms', num: 3, label: 'Rooms' },
  { key: 'common_details', num: 4, label: 'Common' },
  { key: 'all_windows', num: 5, label: 'Windows' },
];

function isWindowDone(win: Pick<WindowRow, 'width' | 'height'>): boolean {
  return Number(win.width) > 0 && Number(win.height) > 0;
}

function getSlotRoomName(slot: RoomSlot): string {
  if (slot.category === CUSTOM_ROOM_OPTION) {
    return slot.customName.trim();
  }
  return slot.category.trim();
}

function getMountShortLabel(mountType: string): string {
  return MOUNT_TYPE_OPTIONS.find((m) => m.value === mountType)?.shortLabel || 'Standard Window';
}

function adjustPipeExtra(curtainType: string, mountType: string, currentExtra: number): number {
  if (
    mountType === 'wall_curtain' ||
    mountType === 'glass_curtain' ||
    curtainType.includes('Inside the Window')
  ) {
    return 0;
  }
  return currentExtra === 0 ? 10 : Math.max(0, currentExtra);
}

function computeLivePipeInches(win: Pick<WindowRow, 'width' | 'unit' | 'pipeExtraInches'>): {
  widthIn: number;
  extraIn: number;
  pipeIn: number;
  pipeFt: number;
} {
  const widthIn = round2(toInches(Number(win.width) || 0, win.unit));
  const extraIn = Math.max(0, Number(win.pipeExtraInches) || 0);
  const pipeIn = widthIn > 0 ? round2(widthIn + extraIn) : 0;
  return {
    widthIn,
    extraIn,
    pipeIn,
    pipeFt: round2(pipeIn / 12),
  };
}

function buildWindowPayload(win: WindowRow) {
  return {
    roomCategory: win.roomCategory,
    windowCode: win.windowCode,
    curtainType: win.curtainType,
    mountType: win.mountType || 'window',
    hasCustomDetails: Boolean(win.hasCustomDetails),
    width: Math.max(0, Number(win.width) || 0),
    height: Math.max(0, Number(win.height) || 0),
    unit: win.unit,
    pipeExtraInches: Math.max(0, Number(win.pipeExtraInches) || 0),
    pipeCatalogueItemId: win.pipeCatalogueItemId ?? null,
    pipeName: win.pipeName ?? null,
    bracketType: win.bracketType,
    bracketCatalogueItemId: win.bracketCatalogueItemId ?? null,
    bracketQty: Math.max(0, Number(win.bracketQty) || 0),
    beltRequired: Boolean(win.beltRequired),
    sideHookQty: Math.max(0, Number(win.sideHookQty) || 0),
    endCapType: win.endCapType,
    endCapCatalogueItemId: win.endCapCatalogueItemId ?? null,
    endCapQty: Math.max(0, Number(win.endCapQty) || 0),
    frontCloth: win.frontCloth,
    frontClothCatalogueItemId: win.frontClothCatalogueItemId ?? null,
    frontClothImageUrl: win.frontClothImageUrl,
    backCloth: win.backCloth,
    backClothCatalogueItemId: win.backClothCatalogueItemId ?? null,
    backClothImageUrl: win.backClothImageUrl,
    cloth1: win.cloth1,
    cloth1CatalogueItemId: win.cloth1CatalogueItemId ?? null,
    cloth1ImageUrl: win.cloth1ImageUrl,
    cloth2: win.cloth2,
    cloth2CatalogueItemId: win.cloth2CatalogueItemId ?? null,
    cloth2ImageUrl: win.cloth2ImageUrl,
    cloth3: win.cloth3,
    cloth3CatalogueItemId: win.cloth3CatalogueItemId ?? null,
    cloth3ImageUrl: win.cloth3ImageUrl,
    otherMaterialsJson: Array.isArray(win.otherMaterialsJson) ? win.otherMaterialsJson : [],
    hardwareConfigJson: win.hardwareConfigJson ?? null,
    notes: win.notes,
  };
}

function serializeWindowEditable(win: WindowRow): string {
  return JSON.stringify(buildWindowPayload(win));
}

function normalizeUnit(u?: string | null): 'inches' | 'cm' | 'feet' {
  if (u === 'cm' || u === 'feet') return u;
  return 'inches';
}

function normalizeMount(m?: string | null): WindowMountType {
  if (m === 'wall_curtain' || m === 'glass_curtain') return m;
  return 'window';
}

function resizeRoomSlots(prev: RoomSlot[], targetCount: number): RoomSlot[] {
  const safe = Math.max(1, Math.min(50, Math.floor(targetCount)));
  const next: RoomSlot[] = [];
  for (let i = 0; i < safe; i++) {
    if (prev[i]) {
      next.push({ ...prev[i], index: i + 1 });
    } else {
      next.push({ index: i + 1, category: '', customName: '' });
    }
  }
  return next;
}

function buildRoomsPayloadFromSlots(
  slots: RoomSlot[],
  common: CommonDetails
): Array<{
  roomCategory: string;
  count: number;
  defaultCurtainType: string;
  mountType: WindowMountType;
  pipeExtraInches: number;
  unit: 'inches' | 'cm' | 'feet';
}> {
  const defaultExtra =
    common.mountType === 'window' && !common.curtainType.includes('Inside the Window') ? 10 : 0;

  // Preserve the exact room order entered by the employee while grouping consecutive duplicates
  const groups: Array<{ roomCategory: string; count: number }> = [];
  for (const slot of slots) {
    const name = getSlotRoomName(slot);
    if (!name) continue;
    const prev = groups[groups.length - 1];
    if (prev && prev.roomCategory === name) {
      prev.count += 1;
    } else {
      groups.push({ roomCategory: name, count: 1 });
    }
  }

  return groups.map((g) => ({
    roomCategory: g.roomCategory,
    count: g.count,
    defaultCurtainType: common.curtainType,
    mountType: common.mountType,
    pipeExtraInches: defaultExtra,
    unit: common.unit,
  }));
}

export const WindowDiagramSVG: React.FC<{
  win: Pick<WindowRow, 'windowCode' | 'curtainType' | 'mountType' | 'width' | 'height' | 'unit' | 'pipeExtraInches' | 'beltRequired'>;
  className?: string;
}> = ({ win, className }) => {
  const isDouble = win.curtainType.startsWith('Double Curtain');
  const isInside = win.curtainType.includes('Inside the Window');
  const isWall = win.mountType === 'wall_curtain';
  const isGlass = win.mountType === 'glass_curtain';
  const isPartition = isWall || isGlass;
  const isRing = win.curtainType.includes('Ring');
  const isRipple = win.curtainType.includes('Ripple');
  const livePipe = computeLivePipeInches(win);
  const unitLabel = UNIT_SHORT_LABEL[win.unit] || win.unit;

  return (
    <svg
      viewBox="0 0 220 154"
      className={className || 'h-36 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]'}
      aria-label={`Diagram for ${win.windowCode}`}
    >
      {/* Solid end walls when wall-to-wall or glass partition */}
      {isPartition ? (
        <>
          <rect x="14" y="14" width="12" height="116" fill="#78716C" />
          <rect x="194" y="14" width="12" height="116" fill="#78716C" />
          {isGlass ? (
            <>
              <rect
                x="26"
                y="26"
                width="168"
                height="100"
                fill="#E0F2FE"
                fillOpacity="0.45"
                stroke="#0284C7"
                strokeWidth="1.2"
              />
              <line x1="82" y1="26" x2="82" y2="126" stroke="#7DD3FC" strokeWidth="1.2" />
              <line x1="138" y1="26" x2="138" y2="126" stroke="#7DD3FC" strokeWidth="1.2" />
            </>
          ) : (
            <rect
              x="26"
              y="26"
              width="168"
              height="100"
              fill="#FFFFFF"
              stroke="#D6D3D1"
              strokeWidth="1.2"
            />
          )}
        </>
      ) : (
        <>
          {/* Standard Window recess frame */}
          <rect
            x="42"
            y="30"
            width="136"
            height="96"
            fill="#FFFFFF"
            stroke="#A8A29E"
            strokeWidth="2"
          />
          <line x1="110" y1="30" x2="110" y2="126" stroke="#D6D3D1" strokeWidth="1.5" />
          <line x1="42" y1="78" x2="178" y2="78" stroke="#D6D3D1" strokeWidth="1.5" />
        </>
      )}

      {/* Rod / Track */}
      <line
        x1={isPartition ? 26 : isInside ? 46 : 24}
        y1={isPartition ? 22 : isInside ? 36 : 20}
        x2={isPartition ? 194 : isInside ? 174 : 196}
        y2={isPartition ? 22 : isInside ? 36 : 20}
        stroke="#065F46"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      {isDouble && (
        <line
          x1={isPartition ? 26 : 28}
          y1="28"
          x2={isPartition ? 194 : 192}
          y2="28"
          stroke="#57534E"
          strokeWidth="2"
          strokeDasharray="4 2"
        />
      )}

      {/* Drapery Panels */}
      <path
        d={`M${isPartition ? 28 : isInside ? 46 : 30} ${
          isPartition ? 24 : isInside ? 38 : 22
        } H78 V132 Q54 126 ${isPartition ? 28 : isInside ? 46 : 30} 132 Z`}
        fill="#065F46"
        fillOpacity={isDouble ? '0.24' : '0.18'}
        stroke="#065F46"
        strokeWidth="1.2"
      />
      <path
        d={`M142 ${isPartition ? 24 : isInside ? 38 : 22} H${
          isPartition ? 192 : isInside ? 174 : 190
        } V132 Q166 126 142 132 Z`}
        fill="#065F46"
        fillOpacity={isDouble ? '0.24' : '0.18'}
        stroke="#065F46"
        strokeWidth="1.2"
      />

      {/* Heading style indicator */}
      {isRing &&
        [44, 56, 68, 150, 162, 174].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy={isPartition ? 24 : isInside ? 38 : 22}
            r="3"
            fill="none"
            stroke="#065F46"
            strokeWidth="1.4"
          />
        ))}
      {isRipple && (
        <path
          d="M36 25 Q45 31 54 25 T72 25 M146 25 Q155 31 164 25 T182 25"
          fill="none"
          stroke="#065F46"
          strokeWidth="1.3"
        />
      )}

      {/* Tie-back belts */}
      {win.beltRequired && (
        <>
          <line x1="30" y1="88" x2="74" y2="88" stroke="#B45309" strokeWidth="3" />
          <line x1="146" y1="88" x2="190" y2="88" stroke="#B45309" strokeWidth="3" />
        </>
      )}

      {/* Dimension labels */}
      <text
        x="110"
        y="147"
        textAnchor="middle"
        className="fill-[#1C1917] font-mono text-[9.5px]"
      >
        {Number(win.width) > 0 && Number(win.height) > 0
          ? `${win.width} × ${win.height} ${unitLabel} · Pipe ${livePipe.pipeIn} in`
          : 'Tap to enter size'}
      </text>
    </svg>
  );
};

interface ClothFieldWithPictureProps {
  label: string;
  textValue: string | null;
  imageValue: string | null;
  disabled?: boolean;
  onTextChange: (val: string) => void;
  onImageChange: (val: string | null) => void;
  onPreviewImage: (src: string, title: string) => void;
  onPickFromCatalogue?: () => void;
  onShowToCustomer?: () => void;
  isInactiveSelected?: boolean;
}

const ClothFieldWithPicture: React.FC<ClothFieldWithPictureProps> = ({
  label,
  textValue,
  imageValue,
  disabled,
  onTextChange,
  onImageChange,
  onPreviewImage,
  onPickFromCatalogue,
  onShowToCustomer,
  isInactiveSelected,
}) => {
  const [busy, setBusy] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await compressImageFile(file, 720, 0.78);
      onImageChange(dataUrl);
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  return (
    <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <label className="block text-xs font-medium text-[#1C1917]">{label}</label>
          {isInactiveSelected && (
            <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
              Inactive
            </span>
          )}
        </div>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            {onPickFromCatalogue && (
              <button
                type="button"
                onClick={onPickFromCatalogue}
                className="inline-flex items-center gap-1 rounded border border-[#065F46] bg-emerald-50 px-2 py-1 text-[11px] font-medium text-[#065F46] hover:bg-emerald-100"
              >
                <Package className="h-3 w-3" />
                <span>Catalogue</span>
              </button>
            )}
            {onShowToCustomer && (
              <button
                type="button"
                onClick={onShowToCustomer}
                className="inline-flex items-center gap-1 rounded border border-[#E4DFD5] bg-white px-2 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                title="Show cloth catalogue to customer"
              >
                <Eye className="h-3 w-3" />
              </button>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#065F46] hover:bg-[#F2EFE9]">
              <Camera className="h-3.5 w-3.5" />
              <span>{busy ? 'Loading...' : imageValue ? 'Change Pic' : 'Add Pic'}</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => void handleFile(e)}
              />
            </label>
            {imageValue && (
              <button
                type="button"
                onClick={() => onImageChange(null)}
                className="rounded border border-red-200 bg-white p-1.5 text-red-700 hover:bg-red-50"
                title="Remove cloth picture"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {imageValue && (
          <button
            type="button"
            onClick={() => onPreviewImage(imageValue, `${label}${textValue ? ` — ${textValue}` : ''}`)}
            className="shrink-0 overflow-hidden rounded border border-[#E4DFD5] bg-white"
            title="View full cloth picture"
          >
            <img src={imageValue} alt={label} className="h-12 w-12 object-cover" />
          </button>
        )}
        <input
          type="text"
          disabled={disabled}
          value={textValue || ''}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="Cloth name / shade code (or attach photo)"
          className="w-full rounded-lg border border-[#E4DFD5] bg-white px-3 py-2.5 text-sm disabled:opacity-60"
        />
      </div>
    </div>
  );
};

interface MeasurementsViewProps {
  initialOrderId?: number | null;
  onNavigateModule?: (moduleKey: ModuleKey) => void;
}

export const MeasurementsView: React.FC<MeasurementsViewProps> = ({
  initialOrderId,
  onNavigateModule,
}) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const canCreate = canAccess('measurements', 'canCreate');
  const canEdit = canAccess('measurements', 'canEdit');
  const canRecalculate = canAccess('settings', 'canEdit');

  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(initialOrderId ?? null);
  const [windowsList, setWindowsList] = useState<WindowRow[]>([]);
  const [summary, setSummary] = useState<OrderCalculationSummary | null>(null);
  const [defaultImagesByType, setDefaultImagesByType] = useState<Record<string, string | null>>({});
  const [bracketTypes, setBracketTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [catalogueItems, setCatalogueItems] = useState<PickerCatalogueItem[]>([]);
  const [curtainTypesList, setCurtainTypesList] = useState<CurtainTypeOption[]>([]);
  const [presetsList, setPresetsList] = useState<RingRunnerPreset[]>([]);
  const [addTypeModalTarget, setAddTypeModalTarget] = useState<
    'setupCommon' | 'editCommon' | 'override' | null
  >(null);
  const [pickerState, setPickerState] = useState<{
    open: boolean;
    target:
      | 'pipe'
      | 'bracket'
      | 'end_cap'
      | 'frontCloth'
      | 'backCloth'
      | 'cloth1'
      | 'cloth2'
      | 'cloth3'
      | 'other'
      | 'ring_front'
      | 'ring_back'
      | 'runner_front'
      | 'runner_back';
    category: CatalogueCategory | 'All';
    title: string;
    selectedId: number | null;
    initialCustomerView?: boolean;
  } | null>(null);
  const [paymentsList, setPaymentsList] = useState<PaymentRow[]>([]);

  const [commonDetails, setCommonDetails] = useState<CommonDetails>({
    curtainType: CURTAIN_TYPES[0],
    mountType: 'window',
    unit: 'inches',
    isSaved: false,
  });

  // Guided flow step state
  const [step, setStep] = useState<FlowStep>('select_order');
  const [orderSearch, setOrderSearch] = useState('');
  const autoRoutedOrderRef = useRef<number | null>(null);

  // Setup wizard (Steps 2-4) state
  const [windowCount, setWindowCount] = useState<number>(1);
  const [roomSlots, setRoomSlots] = useState<RoomSlot[]>([
    { index: 1, category: '', customName: '' },
  ]);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [quickAssignRoom, setQuickAssignRoom] = useState<string>(DEFAULT_ROOM_CATEGORIES[0]);
  const [quickAssignCustom, setQuickAssignCustom] = useState('');
  const [quickAssignIndices, setQuickAssignIndices] = useState<number[]>([]);
  const [setupCommon, setSetupCommon] = useState<CommonDetails>({
    curtainType: CURTAIN_TYPES[0],
    mountType: 'window',
    unit: 'inches',
  });
  const [generating, setGenerating] = useState(false);

  // Edit Common Details panel on All Windows (Step 5)
  const [editingCommonOpen, setEditingCommonOpen] = useState(false);
  const [commonDraft, setCommonDraft] = useState<CommonDetails>({
    curtainType: CURTAIN_TYPES[0],
    mountType: 'window',
    unit: 'inches',
  });
  const [savingCommon, setSavingCommon] = useState(false);

  // Add More Windows modal on All Windows (Step 5)
  const [addMoreOpen, setAddMoreOpen] = useState(false);
  const [addMoreCount, setAddMoreCount] = useState(1);
  const [addMoreSlots, setAddMoreSlots] = useState<RoomSlot[]>([
    { index: 1, category: '', customName: '' },
  ]);
  const [addMoreError, setAddMoreError] = useState<string | null>(null);
  const [addMoreQuickRoom, setAddMoreQuickRoom] = useState<string>(DEFAULT_ROOM_CATEGORIES[0]);
  const [addMoreQuickCustom, setAddMoreQuickCustom] = useState('');
  const [addMoreQuickIndices, setAddMoreQuickIndices] = useState<number[]>([]);
  const [addingMore, setAddingMore] = useState(false);

  // Step 6: Single window detail draft
  const [activeWindowId, setActiveWindowId] = useState<number | null>(null);
  const [editingDraft, setEditingDraft] = useState<WindowRow | null>(null);
  const [detailPreviewMode, setDetailPreviewMode] = useState<'picture' | 'diagram'>('diagram');
  const [showOverrideEditor, setShowOverrideEditor] = useState(false);
  const [detailWarning, setDetailWarning] = useState<string | null>(null);
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    onProceed: () => void;
  } | null>(null);

  // Scroll & focus refs
  const viewTopRef = useRef<HTMLDivElement | null>(null);
  const sizeSectionRef = useRef<HTMLElement | null>(null);
  const widthInputRef = useRef<HTMLInputElement | null>(null);
  const heightInputRef = useRef<HTMLInputElement | null>(null);
  const lastViewKeyRef = useRef<string | null>(null);

  // Secondary collapsible tools (material summary, advance payment, recalculate)
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [recalcNotice, setRecalcNotice] = useState<{
    text: string;
    tone: 'success' | 'error';
  } | null>(null);

  // Add bracket type bar
  const [newBracketName, setNewBracketName] = useState('');
  const [showBracketAdd, setShowBracketAdd] = useState(false);

  // Advance payment form
  const [advAmount, setAdvAmount] = useState('');
  const [advMethod, setAdvMethod] = useState('UPI');
  const [advDate, setAdvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [advRef, setAdvRef] = useState('');

  // Lightbox image preview
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  // Copy & Match across windows modal
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySourceId, setCopySourceId] = useState<number | null>(null);
  const [copyTargetIds, setCopyTargetIds] = useState<number[]>([]);
  const [copyOpts, setCopyOpts] = useState({
    copyDimensions: true,
    copyCloth: true,
    copyTypeAndMount: true,
    copyHardware: true,
  });
  const [copyBusy, setCopyBusy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingWindow, setSavingWindow] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; tone?: 'success' | 'warn' | 'error' } | null>(null);

  const showToast = useCallback((text: string, tone: 'success' | 'warn' | 'error' = 'success') => {
    setFeedback({ text, tone });
  }, []);

  const loadOrderData = useCallback(
    async (
      targetOrderId: number | null,
      opts?: { autoRoute?: boolean }
    ): Promise<{ windowCount: number } | null> => {
      setLoading(true);
      try {
        const headers = await getAuthHeaders();
        const [ordersRes, bracketsRes, catRes] = await Promise.all([
          fetch('/api/customers-orders', { headers }),
          fetch('/api/bracket-types', { headers }),
          fetch('/api/catalogue', { headers }).catch(() => null),
        ]);
        const ordersBody = await ordersRes.json();
        const bracketsBody = await bracketsRes.json();

        const loadedOrders: OrderOption[] = ordersBody.orders || [];
        setOrders(loadedOrders);
        setBracketTypes(bracketsBody.bracketTypes || []);
        if (catRes && catRes.ok) {
          const catBody = await catRes.json();
          setCatalogueItems(Array.isArray(catBody.items) ? catBody.items : []);
        }

        const resolvedId =
          targetOrderId && loadedOrders.some((o) => o.id === targetOrderId)
            ? targetOrderId
            : initialOrderId && loadedOrders.some((o) => o.id === initialOrderId)
              ? initialOrderId
              : loadedOrders.length === 1
                ? loadedOrders[0].id
                : null;

        if (!resolvedId) {
          setSelectedOrderId(null);
          setWindowsList([]);
          setSummary(null);
          setStep('select_order');
          return null;
        }

        setSelectedOrderId(resolvedId);
        const [winRes, payRes] = await Promise.all([
          fetch(`/api/orders/${resolvedId}/windows`, { headers }),
          fetch(`/api/orders/${resolvedId}/payments`, { headers }).catch(() => null),
        ]);
        const winBody = await winRes.json();
        let resultCount = 0;
        if (winRes.ok) {
          const loadedWindows: WindowRow[] = (winBody.windows || []).map((w: WindowRow) => ({
            ...w,
            hasCustomDetails: Boolean(w.hasCustomDetails),
          }));
          resultCount = loadedWindows.length;
          const defaults = winBody.defaultOrderOptions;
          const loadedCommon: CommonDetails = {
            curtainType:
              winBody.commonDetails?.curtainType ||
              loadedWindows[0]?.curtainType ||
              defaults?.defaultCurtainType ||
              CURTAIN_TYPES[0],
            mountType: normalizeMount(
              winBody.commonDetails?.mountType ||
                loadedWindows[0]?.mountType ||
                defaults?.defaultMountType
            ),
            unit: normalizeUnit(
              winBody.commonDetails?.unit || loadedWindows[0]?.unit || defaults?.defaultUnit
            ),
            isSaved: Boolean(winBody.commonDetails?.isSaved),
          };
          setWindowsList(loadedWindows);
          setSummary(winBody.summary || null);
          setDefaultImagesByType(winBody.defaultImagesByType || {});
          setCurtainTypesList(Array.isArray(winBody.curtainTypes) ? winBody.curtainTypes : []);
          setPresetsList(Array.isArray(winBody.presets) ? winBody.presets : []);
          setCommonDetails(loadedCommon);
          setCommonDraft(loadedCommon);
          if (!loadedCommon.isSaved && loadedWindows.length === 0) {
            setSetupCommon(loadedCommon);
          }

          await cacheRecords(`measurements:${resolvedId}`, {
            ...winBody,
            windows: loadedWindows,
            commonDetails: loadedCommon,
          });

          if (opts?.autoRoute) {
            autoRoutedOrderRef.current = resolvedId;
            if (loadedWindows.length > 0) {
              setStep('all_windows');
            } else {
              setStep('select_order');
            }
          }
        }
        if (payRes && payRes.ok) {
          const payBody = await payRes.json();
          setPaymentsList(payBody.payments || []);
        }
        return { windowCount: resultCount };
      } catch {
        const fallbackId = targetOrderId || initialOrderId;
        if (fallbackId) {
          const cached = await getCachedRecords<{
            windows: WindowRow[];
            summary: OrderCalculationSummary;
            defaultImagesByType?: Record<string, string | null>;
            commonDetails?: CommonDetails;
          }>(`measurements:${fallbackId}`);
          if (cached?.data) {
            const loadedWindows = (cached.data.windows || []).map((w) => ({
              ...w,
              hasCustomDetails: Boolean(w.hasCustomDetails),
            }));
            setWindowsList(loadedWindows);
            setSummary(cached.data.summary || null);
            setDefaultImagesByType(cached.data.defaultImagesByType || {});
            if (cached.data.commonDetails) {
              setCommonDetails(cached.data.commonDetails);
              setCommonDraft(cached.data.commonDetails);
            }
            if (opts?.autoRoute && loadedWindows.length > 0) {
              setStep('all_windows');
            }
            return { windowCount: loadedWindows.length };
          }
        }
        return null;
      } finally {
        setLoading(false);
      }
    },
    [getAuthHeaders, initialOrderId]
  );

  // Initial load: auto-open All Windows if the focused/selected order already has windows
  useEffect(() => {
    void loadOrderData(initialOrderId ?? selectedOrderId, { autoRoute: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrderId]);

  const savedActiveWindow = useMemo(
    () => (activeWindowId ? windowsList.find((w) => w.id === activeWindowId) || null : null),
    [activeWindowId, windowsList]
  );

  const isDetailDirty = useMemo(() => {
    if (step !== 'window_detail' || !editingDraft || !savedActiveWindow) return false;
    return serializeWindowEditable(editingDraft) !== serializeWindowEditable(savedActiveWindow);
  }, [step, editingDraft, savedActiveWindow]);

  // Warn browser tab close when edits are unsaved
  useEffect(() => {
    if (!isDetailDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDetailDirty]);

  const getScrollContainer = useCallback((el: HTMLElement | null): HTMLElement | null => {
    let curr: HTMLElement | null = el?.parentElement ?? null;
    while (curr && curr !== document.body && curr !== document.documentElement) {
      const style = window.getComputedStyle(curr);
      const overflowY = style.overflowY;
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        curr.scrollHeight > curr.clientHeight + 2
      ) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }, []);

  const scrollToTopOfView = useCallback(() => {
    const el = viewTopRef.current;
    const scrollParent = getScrollContainer(el);
    if (scrollParent) {
      scrollParent.scrollTo({ top: 0, behavior: 'auto' });
      scrollParent.scrollTop = 0;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    if (el) {
      const headerHeight =
        document.querySelector('header')?.getBoundingClientRect().height ?? 64;
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top > headerHeight + 32) {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    }
  }, [getScrollContainer]);

  const scrollToSizeSectionAndFocus = useCallback(
    (target: 'width' | 'height') => {
      const section = sizeSectionRef.current;
      const headerHeight =
        document.querySelector('header')?.getBoundingClientRect().height ?? 64;
      const offset = headerHeight + 16;

      if (section) {
        const scrollParent = getScrollContainer(section);
        if (scrollParent) {
          const parentRect = scrollParent.getBoundingClientRect();
          const sectionRect = section.getBoundingClientRect();
          const targetTop = Math.max(
            0,
            scrollParent.scrollTop + (sectionRect.top - parentRect.top) - offset
          );
          scrollParent.scrollTo({ top: targetTop, behavior: 'auto' });
        } else {
          const sectionRect = section.getBoundingClientRect();
          const docTop =
            window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
          const targetTop = Math.max(0, docTop + sectionRect.top - offset);
          window.scrollTo({ top: targetTop, behavior: 'auto' });
          document.documentElement.scrollTop = targetTop;
          document.body.scrollTop = targetTop;
        }
      }

      const inputEl = target === 'width' ? widthInputRef.current : heightInputRef.current;
      if (inputEl) {
        inputEl.focus({ preventScroll: true });
      }
    },
    [getScrollContainer]
  );

  // Scroll to top only when the visible step or active window changes
  useEffect(() => {
    const viewKey = `${step}:${activeWindowId ?? ''}`;
    if (lastViewKeyRef.current === null) {
      lastViewKeyRef.current = viewKey;
      return;
    }
    if (lastViewKeyRef.current === viewKey) return;
    lastViewKeyRef.current = viewKey;

    const rafId = window.requestAnimationFrame(() => {
      scrollToTopOfView();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [step, activeWindowId, scrollToTopOfView]);

  const guardUnsaved = (action: () => void) => {
    if (isDetailDirty) {
      setUnsavedPrompt({ onProceed: action });
    } else {
      action();
    }
  };

  const openWindowDetail = (win: WindowRow) => {
    setActiveWindowId(win.id);
    setEditingDraft({ ...win });
    setDetailWarning(null);
    setShowOverrideEditor(Boolean(win.hasCustomDetails));
    setDetailPreviewMode(defaultImagesByType[win.curtainType] ? 'picture' : 'diagram');
    setStep('window_detail');
  };

  const handleSelectOrder = async (orderId: number) => {
    const proceed = async () => {
      setFeedback(null);
      setRecalcNotice(null);
      setActiveWindowId(null);
      setEditingDraft(null);
      setEditingCommonOpen(false);
      setSelectedOrderId(orderId);
      setWindowCount(1);
      setRoomSlots([{ index: 1, category: '', customName: '' }]);
      setRoomError(null);
      setQuickAssignIndices([]);

      // Fetch windows for chosen order; open directly on All Windows if it already has windows
      const result = await loadOrderData(orderId, { autoRoute: false });
      if (result && result.windowCount > 0) {
        setStep('all_windows');
      } else {
        setStep('select_order');
      }
    };
    guardUnsaved(() => {
      void proceed();
    });
  };

  const handleStep1Next = () => {
    if (!selectedOrderId) {
      showToast('Please select a customer order first.', 'warn');
      return;
    }
    setFeedback(null);
    if (windowsList.length > 0) {
      setStep('all_windows');
    } else {
      setWindowCount((c) => Math.max(1, c));
      setStep('window_count');
    }
  };

  const handleStep2Next = () => {
    const safe = Math.max(1, Math.min(50, Math.floor(windowCount) || 1));
    setWindowCount(safe);
    setRoomSlots((prev) => resizeRoomSlots(prev, safe));
    setRoomError(null);
    setQuickAssignIndices([]);
    setStep('assign_rooms');
  };

  const handleApplyQuickAssign = (
    target: 'main' | 'addMore'
  ) => {
    if (target === 'main') {
      const resolved =
        quickAssignRoom === CUSTOM_ROOM_OPTION ? quickAssignCustom.trim() : quickAssignRoom;
      if (!resolved) {
        setRoomError('Enter a custom room name before applying.');
        return;
      }
      if (quickAssignIndices.length === 0) {
        setRoomError('Select at least one window checkbox to apply the room.');
        return;
      }
      setRoomSlots((prev) =>
        prev.map((slot) =>
          quickAssignIndices.includes(slot.index)
            ? {
                ...slot,
                category: quickAssignRoom,
                customName: quickAssignRoom === CUSTOM_ROOM_OPTION ? resolved : '',
              }
            : slot
        )
      );
      setQuickAssignIndices([]);
      setRoomError(null);
    } else {
      const resolved =
        addMoreQuickRoom === CUSTOM_ROOM_OPTION
          ? addMoreQuickCustom.trim()
          : addMoreQuickRoom;
      if (!resolved) {
        setAddMoreError('Enter a custom room name before applying.');
        return;
      }
      if (addMoreQuickIndices.length === 0) {
        setAddMoreError('Select at least one window checkbox to apply the room.');
        return;
      }
      setAddMoreSlots((prev) =>
        prev.map((slot) =>
          addMoreQuickIndices.includes(slot.index)
            ? {
                ...slot,
                category: addMoreQuickRoom,
                customName: addMoreQuickRoom === CUSTOM_ROOM_OPTION ? resolved : '',
              }
            : slot
        )
      );
      setAddMoreQuickIndices([]);
      setAddMoreError(null);
    }
  };

  const handleStep3Next = () => {
    const missing = roomSlots
      .filter((s) => !getSlotRoomName(s))
      .map((s) => `Window ${s.index}`);
    if (missing.length > 0) {
      setRoomError(`Please assign a room for: ${missing.join(', ')}.`);
      return;
    }
    setRoomError(null);
    setStep('common_details');
  };

  const handleCreateWindowsFromWizard = async () => {
    if (!selectedOrderId) return;
    if (!navigator.onLine) {
      showToast('Creating new windows needs an internet connection. Please reconnect and try again.', 'warn');
      return;
    }
    const missing = roomSlots.filter((s) => !getSlotRoomName(s));
    if (missing.length > 0) {
      setStep('assign_rooms');
      setRoomError(`Please assign a room for: ${missing.map((m) => `Window ${m.index}`).join(', ')}.`);
      return;
    }

    setGenerating(true);
    setFeedback(null);
    try {
      const roomsPayload = buildRoomsPayloadFromSlots(roomSlots, setupCommon);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/orders/${selectedOrderId}/windows/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          rooms: roomsPayload,
          commonDetails: {
            curtainType: setupCommon.curtainType,
            mountType: setupCommon.mountType,
            unit: setupCommon.unit,
          },
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setCommonDetails({ ...setupCommon, isSaved: true });
        setCommonDraft({ ...setupCommon, isSaved: true });
        await loadOrderData(selectedOrderId, { autoRoute: false });
        setStep('all_windows');
        showToast(
          `Created ${roomSlots.length} window${roomSlots.length === 1 ? '' : 's'}. Tap any window to start measuring.`,
          'success'
        );
      } else {
        showToast(body.error || 'Could not create windows.', 'error');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveCommonDetails = async () => {
    if (!selectedOrderId) return;
    if (!navigator.onLine) {
      showToast('Updating common details across windows needs an internet connection.', 'warn');
      return;
    }
    setSavingCommon(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/orders/${selectedOrderId}/common-details`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          curtainType: commonDraft.curtainType,
          mountType: commonDraft.mountType,
          unit: commonDraft.unit,
          applyToWindows: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setEditingCommonOpen(false);
        await loadOrderData(selectedOrderId, { autoRoute: false });
        const convertedNote =
          body.convertedCount > 0
            ? ` Converted ${body.convertedCount} saved size(s) to ${UNIT_SHORT_LABEL[commonDraft.unit]}.`
            : '';
        const skippedCount = windowsList.filter((w) => w.hasCustomDetails).length;
        const skippedNote =
          skippedCount > 0
            ? ` Kept ${skippedCount} custom window${skippedCount === 1 ? '' : 's'} unchanged.`
            : '';
        showToast(
          `Common details updated for ${body.updatedCount ?? 0} window(s).${convertedNote}${skippedNote}`,
          'success'
        );
      } else {
        showToast(body.error || 'Could not update common details.', 'error');
      }
    } finally {
      setSavingCommon(false);
    }
  };

  const openAddMoreModal = () => {
    setAddMoreCount(1);
    setAddMoreSlots([{ index: 1, category: '', customName: '' }]);
    setAddMoreError(null);
    setAddMoreQuickIndices([]);
    setAddMoreOpen(true);
  };

  const handleAddMoreWindows = async () => {
    if (!selectedOrderId) return;
    if (!navigator.onLine) {
      setAddMoreError('Adding windows needs an internet connection.');
      return;
    }
    const missing = addMoreSlots
      .filter((s) => !getSlotRoomName(s))
      .map((s) => `New window ${s.index}`);
    if (missing.length > 0) {
      setAddMoreError(`Please assign a room for: ${missing.join(', ')}.`);
      return;
    }

    setAddingMore(true);
    setAddMoreError(null);
    try {
      const roomsPayload = buildRoomsPayloadFromSlots(addMoreSlots, commonDetails);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/orders/${selectedOrderId}/windows/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ rooms: roomsPayload }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setAddMoreOpen(false);
        await loadOrderData(selectedOrderId, { autoRoute: false });
        showToast(
          `Added ${addMoreSlots.length} new window${addMoreSlots.length === 1 ? '' : 's'} using the order's common details.`,
          'success'
        );
      } else {
        setAddMoreError(body.error || 'Could not add windows.');
      }
    } finally {
      setAddingMore(false);
    }
  };

  // Draft field updates in Step 6
  const updateDraftField = (field: keyof WindowRow, value: unknown) => {
    setEditingDraft((prev) => {
      if (!prev) return prev;
      const next: WindowRow = { ...prev, [field]: value };

      if (field === 'unit' && typeof value === 'string' && value !== prev.unit) {
        next.width = convertMeasurement(Number(prev.width) || 0, prev.unit, value);
        next.height = convertMeasurement(Number(prev.height) || 0, prev.unit, value);
      }

      if (field === 'mountType' && typeof value === 'string') {
        next.pipeExtraInches = adjustPipeExtra(next.curtainType, value, Number(next.pipeExtraInches) || 0);
      }
      if (field === 'curtainType' && typeof value === 'string') {
        next.pipeExtraInches = adjustPipeExtra(value, next.mountType, Number(next.pipeExtraInches) || 0);
      }

      if (field === 'curtainType' || field === 'mountType' || field === 'unit') {
        const differs =
          next.curtainType !== commonDetails.curtainType ||
          next.mountType !== commonDetails.mountType ||
          next.unit !== commonDetails.unit;
        next.hasCustomDetails = differs;
      }

      return next;
    });
    if (field === 'width' || field === 'height') {
      setDetailWarning(null);
    }
  };

  const handleResetToCommonDetails = () => {
    setEditingDraft((prev) => {
      if (!prev) return prev;
      const convertedWidth =
        prev.unit !== commonDetails.unit
          ? convertMeasurement(Number(prev.width) || 0, prev.unit, commonDetails.unit)
          : Number(prev.width) || 0;
      const convertedHeight =
        prev.unit !== commonDetails.unit
          ? convertMeasurement(Number(prev.height) || 0, prev.unit, commonDetails.unit)
          : Number(prev.height) || 0;
      const typeOrMountChanged =
        prev.curtainType !== commonDetails.curtainType ||
        prev.mountType !== commonDetails.mountType;
      return {
        ...prev,
        curtainType: commonDetails.curtainType,
        mountType: commonDetails.mountType,
        unit: commonDetails.unit,
        width: convertedWidth,
        height: convertedHeight,
        pipeExtraInches: typeOrMountChanged
          ? adjustPipeExtra(
              commonDetails.curtainType,
              commonDetails.mountType,
              Number(prev.pipeExtraInches) || 0
            )
          : prev.pipeExtraInches,
        hasCustomDetails: false,
      };
    });
    setShowOverrideEditor(false);
    showToast('Reset this window to use the order common details. Remember to save.', 'success');
  };

  const saveWindowDraft = async (
    draft: WindowRow,
    mode: 'stay' | 'next_pending' | 'back_to_list'
  ): Promise<boolean> => {
    const w = Number(draft.width) || 0;
    const h = Number(draft.height) || 0;

    if (mode === 'next_pending' && (w <= 0 || h <= 0)) {
      setDetailWarning('Width and height must both be greater than 0 to mark this window Done and move to the next one.');
      const firstMissing: 'width' | 'height' = w <= 0 ? 'width' : 'height';
      window.requestAnimationFrame(() => {
        scrollToSizeSectionAndFocus(firstMissing);
      });
      return false;
    }

    setSavingWindow(true);
    setDetailWarning(null);
    const payload = buildWindowPayload(draft);

    const navigateAfterSave = (updatedList: WindowRow[]) => {
      if (mode === 'back_to_list') {
        setActiveWindowId(null);
        setEditingDraft(null);
        setStep('all_windows');
        return;
      }
      if (mode === 'next_pending') {
        const currentIdx = updatedList.findIndex((item) => item.id === draft.id);
        const orderedAfter = [
          ...updatedList.slice(currentIdx + 1),
          ...updatedList.slice(0, Math.max(0, currentIdx)),
        ];
        const nextPending = orderedAfter.find((item) => !isWindowDone(item));
        if (nextPending) {
          openWindowDetail(nextPending);
          showToast(
            `Saved ${draft.windowCode}. Moved to next pending window: ${nextPending.roomCategory} · ${nextPending.windowCode}.`,
            'success'
          );
        } else {
          setActiveWindowId(null);
          setEditingDraft(null);
          setStep('all_windows');
          showToast(`Saved ${draft.windowCode}. All windows are now done!`, 'success');
        }
        return;
      }
      const savedCopy = updatedList.find((item) => item.id === draft.id) || draft;
      setEditingDraft({ ...savedCopy });
      setActiveWindowId(savedCopy.id);
    };

    if (!navigator.onLine) {
      await enqueueOfflineMutation({
        type: 'save_window_measurement',
        label: `Save window ${draft.roomCategory} · ${draft.windowCode}`,
        endpoint: `/api/windows/${draft.id}`,
        method: 'PATCH',
        payload,
      });
      const updatedList = windowsList.map((item) =>
        item.id === draft.id ? { ...item, ...payload } : item
      );
      setWindowsList(updatedList);
      await cacheRecords(`measurements:${draft.orderId}`, {
        windows: updatedList,
        summary,
        defaultImagesByType,
        commonDetails,
      });
      setSavingWindow(false);
      showToast(`Saved ${draft.windowCode} offline. It will sync automatically when online.`, 'warn');
      navigateAfterSave(updatedList);
      return true;
    }

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/windows/${draft.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        showToast(body.error || 'Could not save window.', 'error');
        return false;
      }
      // Reload fresh calculated results from server
      const winRes = await fetch(`/api/orders/${draft.orderId}/windows`, { headers });
      let updatedList = windowsList.map((item) =>
        item.id === draft.id ? { ...item, ...payload } : item
      );
      if (winRes.ok) {
        const winBody = await winRes.json();
        updatedList = (winBody.windows || []).map((item: WindowRow) => ({
          ...item,
          hasCustomDetails: Boolean(item.hasCustomDetails),
        }));
        setWindowsList(updatedList);
        setSummary(winBody.summary || null);
        setDefaultImagesByType(winBody.defaultImagesByType || {});
        if (winBody.commonDetails) {
          setCommonDetails({
            curtainType: winBody.commonDetails.curtainType,
            mountType: normalizeMount(winBody.commonDetails.mountType),
            unit: normalizeUnit(winBody.commonDetails.unit),
            isSaved: Boolean(winBody.commonDetails.isSaved),
          });
        }
        await cacheRecords(`measurements:${draft.orderId}`, {
          ...winBody,
          windows: updatedList,
        });
      }
      if (mode !== 'next_pending') {
        showToast(
          w > 0 && h > 0
            ? `Saved ${draft.windowCode} — marked Done.`
            : `Saved ${draft.windowCode} — still Pending until width and height are greater than 0.`,
          w > 0 && h > 0 ? 'success' : 'warn'
        );
      }
      navigateAfterSave(updatedList);
      return true;
    } finally {
      setSavingWindow(false);
    }
  };

  const handleDuplicateWindow = async (win: WindowRow) => {
    setDuplicatingId(win.id);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      await fetch(`/api/windows/${win.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(buildWindowPayload(win)),
      });
      const res = await fetch(`/api/windows/${win.id}/duplicate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetRoomCategory: win.roomCategory }),
      });
      const body = await res.json();
      if (res.ok) {
        showToast(`Duplicated ${win.windowCode} as ${body.window?.windowCode || 'new window'}.`, 'success');
        await loadOrderData(win.orderId, { autoRoute: false });
        setActiveWindowId(null);
        setEditingDraft(null);
        setStep('all_windows');
      } else {
        showToast(body.error || 'Unable to duplicate window.', 'error');
      }
    } finally {
      setDuplicatingId(null);
    }
  };

  const openCopyModalFrom = (sourceWin: WindowRow) => {
    setCopySourceId(sourceWin.id);
    const sameRoomOthers = windowsList
      .filter((w) => w.id !== sourceWin.id && w.roomCategory === sourceWin.roomCategory)
      .map((w) => w.id);
    setCopyTargetIds(sameRoomOthers);
    setCopyModalOpen(true);
  };

  const handleBulkApplyCopy = async () => {
    if (!selectedOrderId || !copySourceId || copyTargetIds.length === 0) return;
    setCopyBusy(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const sourceWin =
        editingDraft && editingDraft.id === copySourceId
          ? editingDraft
          : windowsList.find((w) => w.id === copySourceId);
      if (sourceWin) {
        await fetch(`/api/windows/${sourceWin.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(buildWindowPayload(sourceWin)),
        });
      }
      const res = await fetch(`/api/orders/${selectedOrderId}/windows/bulk-apply`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sourceWindowId: copySourceId,
          targetWindowIds: copyTargetIds,
          ...copyOpts,
        }),
      });
      const body = await res.json();
      if (res.ok) {
        setCopyModalOpen(false);
        showToast(`Copied matching details to ${body.updatedCount} window(s).`, 'success');
        await loadOrderData(selectedOrderId, { autoRoute: false });
      } else {
        showToast(body.error || 'Unable to copy specifications.', 'error');
      }
    } finally {
      setCopyBusy(false);
    }
  };

  const handleDeleteWindow = async (id: number) => {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/windows/${id}`, { method: 'DELETE', headers });
    if (res.ok) {
      setConfirmDeleteId(null);
      showToast('Window deleted.', 'success');
      const remainingCount = windowsList.filter((w) => w.id !== id).length;
      await loadOrderData(selectedOrderId, { autoRoute: false });
      if (activeWindowId === id) {
        setActiveWindowId(null);
        setEditingDraft(null);
        setStep(remainingCount > 0 ? 'all_windows' : 'window_count');
      }
    } else {
      const body = await res.json().catch(() => ({}));
      showToast(body.error || 'Could not delete window.', 'error');
    }
  };

  const handleAddBracketType = async () => {
    if (!newBracketName.trim()) return;
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bracket-types', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: newBracketName }),
    });
    if (res.ok) {
      const body = await res.json();
      const addedName = body.bracketType?.name || newBracketName.trim();
      setNewBracketName('');
      setShowBracketAdd(false);
      await loadOrderData(selectedOrderId, { autoRoute: false });
      if (editingDraft) {
        setEditingDraft((prev) => (prev ? { ...prev, bracketType: addedName } : prev));
      }
      showToast(`Added bracket type "${addedName}".`, 'success');
    }
  };

  const handleRecordAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId || !advAmount) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amountInr: Number(advAmount),
        paymentType: 'advance',
        method: advMethod,
        paymentDate: advDate,
        transactionRef: advRef || null,
      }),
    });
    const body = await res.json();
    if (res.ok) {
      setAdvAmount('');
      setAdvRef('');
      showToast('Advance payment recorded.', 'success');
      await loadOrderData(selectedOrderId, { autoRoute: false });
    } else {
      showToast(body.error || 'Could not record advance.', 'error');
    }
  };

  const handleRecalculateSnapshot = async () => {
    if (!selectedOrderId || recalculating) return;
    setRecalculating(true);
    setRecalcNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/orders/${selectedOrderId}/recalculate`, {
        method: 'POST',
        headers,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = body.error || 'Could not recalculate materials.';
        showToast(msg, 'error');
        setRecalcNotice({ text: msg, tone: 'error' });
        return;
      }
      showToast('Materials recalculated.', 'success');
      setRecalcNotice({ text: 'Materials recalculated.', tone: 'success' });
      await loadOrderData(selectedOrderId, { autoRoute: false });
    } catch {
      const msg = 'Network error while recalculating materials.';
      showToast(msg, 'error');
      setRecalcNotice({ text: msg, tone: 'error' });
    } finally {
      setRecalculating(false);
    }
  };

  const currentOrder = orders.find((o) => o.id === selectedOrderId) || null;
  const doneCount = windowsList.filter((w) => isWindowDone(w)).length;
  const totalCount = windowsList.length;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const copySourceWin =
    (editingDraft && editingDraft.id === copySourceId ? editingDraft : null) ||
    windowsList.find((w) => w.id === copySourceId) ||
    windowsList[0];

  const activeStepNumber =
    step === 'select_order'
      ? 1
      : step === 'window_count'
        ? 2
        : step === 'assign_rooms'
          ? 3
          : step === 'common_details'
            ? 4
            : 5;

  const renderStepIndicator = () => (
    <nav
      aria-label="Measurement steps"
      className="flex items-center gap-1 overflow-x-auto pb-1 sm:gap-2"
    >
      {STEP_ITEMS.map((item, idx) => {
        const isCurrent = item.num === activeStepNumber;
        const isComplete =
          (item.num === 1 && Boolean(selectedOrderId)) ||
          (windowsList.length > 0 && item.num < 5) ||
          item.num < activeStepNumber;
        const isClickable =
          (item.key === 'select_order' && step !== 'select_order') ||
          (item.key === 'all_windows' && windowsList.length > 0 && step !== 'all_windows');

        return (
          <React.Fragment key={item.key}>
            <button
              type="button"
              disabled={!isClickable}
              onClick={() => {
                if (!isClickable) return;
                guardUnsaved(() => {
                  setActiveWindowId(null);
                  setEditingDraft(null);
                  setStep(item.key);
                });
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                isCurrent
                  ? 'border-[#065F46] bg-[#065F46] text-white'
                  : isComplete
                    ? 'border-[#065F46]/30 bg-emerald-50/70 text-[#065F46]'
                    : 'border-[#E4DFD5] bg-white text-[#57534E]'
              } ${isClickable ? 'cursor-pointer hover:opacity-90' : 'cursor-default'}`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                  isCurrent
                    ? 'bg-white/20 text-white'
                    : isComplete
                      ? 'bg-[#065F46] text-white'
                      : 'bg-[#F2EFE9] text-[#57534E]'
                }`}
              >
                {isComplete && !isCurrent ? <Check className="h-2.5 w-2.5" /> : item.num}
              </span>
              <span>{item.label}</span>
            </button>
            {idx < STEP_ITEMS.length - 1 && (
              <span className="h-px w-3 shrink-0 bg-[#E4DFD5] sm:w-5" aria-hidden="true" />
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );

  const renderQuickAssignBox = (target: 'main' | 'addMore') => {
    const slots = target === 'main' ? roomSlots : addMoreSlots;
    const selected = target === 'main' ? quickAssignIndices : addMoreQuickIndices;
    const setSelected = target === 'main' ? setQuickAssignIndices : setAddMoreQuickIndices;
    const qRoom = target === 'main' ? quickAssignRoom : addMoreQuickRoom;
    const setQRoom = target === 'main' ? setQuickAssignRoom : setAddMoreQuickRoom;
    const qCustom = target === 'main' ? quickAssignCustom : addMoreQuickCustom;
    const setQCustom = target === 'main' ? setQuickAssignCustom : setAddMoreQuickCustom;

    return (
      <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#1C1917]">
            Quick assign same room to multiple windows
          </p>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setSelected(slots.map((s) => s.index))}
              className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={() =>
                setSelected(slots.filter((s) => !getSlotRoomName(s)).map((s) => s.index))
              }
              className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
            >
              Empty only
            </button>
            <button
              type="button"
              onClick={() => setSelected([])}
              className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 text-[#57534E] hover:bg-[#F2EFE9]"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={qRoom}
            onChange={(e) => setQRoom(e.target.value)}
            className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px] sm:flex-1"
          >
            {DEFAULT_ROOM_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
            <option value={CUSTOM_ROOM_OPTION}>Custom room name...</option>
          </select>

          {qRoom === CUSTOM_ROOM_OPTION && (
            <input
              type="text"
              value={qCustom}
              onChange={(e) => setQCustom(e.target.value)}
              placeholder="e.g. Master Bedroom"
              className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[42px] sm:flex-1"
            />
          )}

          <button
            type="button"
            onClick={() => handleApplyQuickAssign(target)}
            className="rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] min-h-[42px] whitespace-nowrap"
          >
            Apply to {selected.length || 0} selected
          </button>
        </div>
      </div>
    );
  };

  const renderRoomSlotRows = (target: 'main' | 'addMore') => {
    const slots = target === 'main' ? roomSlots : addMoreSlots;
    const setSlots = target === 'main' ? setRoomSlots : setAddMoreSlots;
    const selected = target === 'main' ? quickAssignIndices : addMoreQuickIndices;
    const setSelected = target === 'main' ? setQuickAssignIndices : setAddMoreQuickIndices;
    const clearErr = () => (target === 'main' ? setRoomError(null) : setAddMoreError(null));

    return (
      <div className="space-y-2.5">
        {slots.map((slot, idx) => {
          const isChecked = selected.includes(slot.index);
          const resolvedName = getSlotRoomName(slot);
          const prevSlot = idx > 0 ? slots[idx - 1] : null;
          const prevName = prevSlot ? getSlotRoomName(prevSlot) : '';

          return (
            <div
              key={slot.index}
              className={`rounded-xl border p-3 space-y-2 transition-colors ${
                resolvedName ? 'border-[#E4DFD5] bg-white' : 'border-amber-200 bg-amber-50/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelected((prev) => [...prev, slot.index]);
                      } else {
                        setSelected((prev) => prev.filter((n) => n !== slot.index));
                      }
                    }}
                    className="h-4 w-4 accent-[#065F46]"
                  />
                  <span className="font-mono text-sm font-semibold text-[#1C1917]">
                    {target === 'addMore' ? `New Window ${slot.index}` : `Window ${slot.index}`}
                  </span>
                  {resolvedName && (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-[#065F46]">
                      {resolvedName}
                    </span>
                  )}
                </label>

                {prevSlot && prevName && prevName !== resolvedName && (
                  <button
                    type="button"
                    onClick={() => {
                      setSlots((prev) =>
                        prev.map((s) =>
                          s.index === slot.index
                            ? { ...s, category: prevSlot.category, customName: prevSlot.customName }
                            : s
                        )
                      );
                      clearErr();
                    }}
                    className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-[#065F46] hover:bg-[#F2EFE9]"
                  >
                    Same as above ({prevName})
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={slot.category}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSlots((prev) =>
                      prev.map((s) =>
                        s.index === slot.index
                          ? { ...s, category: val, customName: val === CUSTOM_ROOM_OPTION ? s.customName : '' }
                          : s
                      )
                    );
                    clearErr();
                  }}
                  className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm min-h-[44px] sm:flex-1"
                >
                  <option value="">Choose a room...</option>
                  {DEFAULT_ROOM_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                  <option value={CUSTOM_ROOM_OPTION}>Custom room name...</option>
                </select>

                {slot.category === CUSTOM_ROOM_OPTION && (
                  <input
                    type="text"
                    value={slot.customName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSlots((prev) =>
                        prev.map((s) => (s.index === slot.index ? { ...s, customName: val } : s))
                      );
                      clearErr();
                    }}
                    placeholder="Type custom room name"
                    className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm min-h-[44px] sm:flex-1"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={viewTopRef} className="scroll-mt-20 space-y-5 pb-10">
      {/* Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#1C1917]">
              Measurements
            </h2>
            <p className="mt-0.5 text-sm text-[#57534E]">
              {currentOrder
                ? `${currentOrder.orderNumber} — ${currentOrder.customerName}${currentOrder.customerCode ? ` (${currentOrder.customerCode})` : ''}${currentOrder.homeTag ? ` · ${currentOrder.homeTag}` : ''}`
                : 'Follow each step to record window measurements.'}
            </p>
          </div>

          {currentOrder && step !== 'select_order' && (
            <button
              type="button"
              onClick={() =>
                guardUnsaved(() => {
                  setActiveWindowId(null);
                  setEditingDraft(null);
                  setStep('select_order');
                })
              }
              className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[40px]"
            >
              Switch order
            </button>
          )}
        </div>

        {renderStepIndicator()}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-sm ${
            feedback.tone === 'error'
              ? 'border-red-200 bg-red-50/80 text-red-950'
              : feedback.tone === 'warn'
                ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
            aria-label="Dismiss message"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading && orders.length === 0 ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center text-sm text-[#57534E]">
          Loading orders...
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* STEP 1: SELECT ORDER                                              */}
      {/* ================================================================= */}
      {!loading && step === 'select_order' && (
        <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
              Step 1 of 5
            </p>
            <h3 className="mt-1 font-display text-xl font-bold text-[#1C1917]">
              Select a customer order
            </h3>
            <p className="mt-1 text-sm text-[#57534E]">
              Pick the order you are measuring today. Orders with existing windows open directly on
              the window grid.
            </p>
          </div>

          {orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-8 text-center space-y-4">
              <p className="text-sm font-medium text-[#1C1917]">
                No customer orders found yet.
              </p>
              <p className="text-xs text-[#57534E]">
                Create a customer and order first, then come back here to measure windows.
              </p>
              {onNavigateModule && (
                <button
                  type="button"
                  onClick={() => onNavigateModule('orders')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-5 py-3 text-sm font-semibold text-white hover:bg-[#047857] min-h-[46px]"
                >
                  <span>Go to Customers &amp; Orders</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          ) : (
            (() => {
              const q = orderSearch.trim().toLowerCase();
              const qDigits = extractPhoneSearchDigits(orderSearch);
              const filteredOrders = !q
                ? orders
                : orders.filter((order) => {
                    const nameMatch = order.customerName.toLowerCase().includes(q);
                    const orderNumMatch = order.orderNumber.toLowerCase().includes(q);
                    const codeMatch = (order.customerCode || '').toLowerCase().includes(q);
                    const homeMatch = (order.homeTag || '').toLowerCase().includes(q);
                    const rawPhoneMatch = (order.customerPhone || '').toLowerCase().includes(q);
                    const digitPhoneMatch =
                      qDigits.length >= 3 &&
                      (order.customerPhone || '').replace(/\D/g, '').includes(qDigits);
                    return (
                      nameMatch ||
                      orderNumMatch ||
                      codeMatch ||
                      homeMatch ||
                      rawPhoneMatch ||
                      digitPhoneMatch
                    );
                  });

              return (
                <div className="space-y-4">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#57534E]" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Search by customer name, phone, order #, Customer ID, or home tag..."
                      className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] pl-9 pr-9 py-2.5 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#065F46] focus:outline-none focus:ring-1 focus:ring-[#065F46]"
                    />
                    {orderSearch && (
                      <button
                        type="button"
                        onClick={() => setOrderSearch('')}
                        aria-label="Clear order search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#57534E] hover:bg-[#E4DFD5]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {filteredOrders.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#E4DFD5] bg-[#FAF8F4] p-6 text-center space-y-2">
                      <p className="text-sm font-medium text-[#1C1917]">
                        No orders match &ldquo;{orderSearch.trim()}&rdquo;.
                      </p>
                      <button
                        type="button"
                        onClick={() => setOrderSearch('')}
                        className="text-xs font-semibold text-[#065F46] hover:underline"
                      >
                        Clear search
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {filteredOrders.map((order) => {
                        const isSelected = order.id === selectedOrderId;
                        const wCount = order.windowCount ?? (isSelected ? windowsList.length : 0);
                        return (
                          <button
                            key={order.id}
                            type="button"
                            onClick={() => void handleSelectOrder(order.id)}
                            className={`flex items-start justify-between gap-3 rounded-xl border p-4 text-left transition-colors min-h-[72px] ${
                              isSelected
                                ? 'border-[#065F46] bg-emerald-50/50 ring-1 ring-[#065F46]'
                                : 'border-[#E4DFD5] bg-[#FAF8F4] hover:bg-[#F2EFE9]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono text-xs font-semibold text-[#065F46]">
                                  {order.orderNumber}
                                </span>
                                {order.customerCode && (
                                  <span className="font-mono text-[11px] font-medium text-[#57534E]">
                                    {order.customerCode}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate font-display text-base font-semibold text-[#1C1917]">
                                {order.customerName}
                              </p>
                              {(order.homeTag || order.homeAddress) && (
                                <p className="mt-0.5 truncate text-xs text-[#57534E]">
                                  {order.homeTag && (
                                    <span className="font-semibold text-[#1C1917]">
                                      {order.homeTag}
                                    </span>
                                  )}
                                  {order.homeTag && order.homeAddress ? ' · ' : ''}
                                  {order.homeAddress || ''}
                                </p>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                wCount > 0
                                  ? 'bg-emerald-100 text-[#065F46]'
                                  : 'bg-white text-[#57534E] border border-[#E4DFD5]'
                              }`}
                            >
                              {wCount > 0 ? `${wCount} window${wCount === 1 ? '' : 's'}` : 'New'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()
          )}

          {orders.length > 0 && (
            <div className="flex items-center justify-end border-t border-[#E4DFD5] pt-4">
              <button
                type="button"
                disabled={!selectedOrderId}
                onClick={handleStep1Next}
                className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-6 py-3 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50 min-h-[46px]"
              >
                <span>Next</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* STEP 2: NUMBER OF WINDOWS                                         */}
      {/* ================================================================= */}
      {step === 'window_count' && (
        <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
              Step 2 of 5
            </p>
            <h3 className="mt-1 font-display text-xl font-bold text-[#1C1917]">
              How many windows are you measuring?
            </h3>
            <p className="mt-1 text-sm text-[#57534E]">
              Enter the total number of windows, doors, or wall partitions for this order.
            </p>
          </div>

          <div className="mx-auto flex max-w-xs items-center justify-center gap-4 py-4">
            <button
              type="button"
              aria-label="Decrease number of windows"
              onClick={() => setWindowCount((c) => Math.max(1, c - 1))}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9] active:scale-95"
            >
              <Minus className="h-6 w-6" />
            </button>

            <input
              type="number"
              min={1}
              max={50}
              value={windowCount}
              onChange={(e) => {
                const raw = parseInt(e.target.value, 10);
                if (Number.isNaN(raw)) {
                  setWindowCount(1);
                } else {
                  setWindowCount(Math.max(1, Math.min(50, raw)));
                }
              }}
              aria-label="Total number of windows"
              className="h-16 w-28 rounded-xl border-2 border-[#065F46] bg-white text-center font-mono text-3xl font-bold text-[#1C1917] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#065F46]/30"
            />

            <button
              type="button"
              aria-label="Increase number of windows"
              onClick={() => setWindowCount((c) => Math.min(50, c + 1))}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9] active:scale-95"
            >
              <Plus className="h-6 w-6" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#E4DFD5] pt-4">
            <button
              type="button"
              onClick={() => setStep('select_order')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-5 py-3 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[46px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={handleStep2Next}
              className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-6 py-3 text-sm font-semibold text-white hover:bg-[#047857] min-h-[46px]"
            >
              <span>Next</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* STEP 3: ROOM FOR EACH WINDOW                                      */}
      {/* ================================================================= */}
      {step === 'assign_rooms' && (
        <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
              Step 3 of 5
            </p>
            <h3 className="mt-1 font-display text-xl font-bold text-[#1C1917]">
              Choose a room for each window
            </h3>
            <p className="mt-1 text-sm text-[#57534E]">
              Every window needs a room name. Use the quick assign box to label several windows at
              once.
            </p>
          </div>

          {renderQuickAssignBox('main')}

          {renderRoomSlotRows('main')}

          {roomError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/80 p-3.5 text-sm text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <span>{roomError}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-t border-[#E4DFD5] pt-4">
            <button
              type="button"
              onClick={() => setStep('window_count')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-5 py-3 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[46px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </button>

            <button
              type="button"
              onClick={handleStep3Next}
              className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-6 py-3 text-sm font-semibold text-white hover:bg-[#047857] min-h-[46px]"
            >
              <span>Next</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* STEP 4: COMMON DETAILS                                            */}
      {/* ================================================================= */}
      {step === 'common_details' && (
        <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
              Step 4 of 5
            </p>
            <h3 className="mt-1 font-display text-xl font-bold text-[#1C1917]">
              Set common details once
            </h3>
            <p className="mt-1 text-sm text-[#57534E]">
              These apply to all {roomSlots.length} window{roomSlots.length === 1 ? '' : 's'} of
              this order. You can edit them later or change one window separately.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            <div className="md:col-span-7 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-sm font-semibold text-[#1C1917]">
                    Curtain Type
                  </label>
                  <button
                    type="button"
                    onClick={() => setAddTypeModalTarget('setupCommon')}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#065F46]/40 bg-emerald-50/60 px-2.5 py-1 text-xs font-semibold text-[#065F46] hover:bg-emerald-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add curtain type</span>
                  </button>
                </div>
                <select
                  value={setupCommon.curtainType}
                  onChange={(e) =>
                    setSetupCommon((prev) => ({ ...prev, curtainType: e.target.value }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-3 text-sm min-h-[46px]"
                >
                  {Array.from(
                    new Set([
                      ...(curtainTypesList.length > 0
                        ? curtainTypesList
                            .filter((ct) => ct.isActive)
                            .map((ct) => ct.curtainType)
                        : [...CURTAIN_TYPES]),
                      setupCommon.curtainType,
                    ].filter(Boolean))
                  ).map((ct) => {
                    const meta = curtainTypesList.find((item) => item.curtainType === ct);
                    return (
                      <option key={ct} value={ct}>
                        {ct}
                        {meta && !meta.isActive ? ' (Inactive)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#1C1917]">
                  Mount Type
                </label>
                <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {MOUNT_TYPE_OPTIONS.map((opt) => {
                    const active = setupCommon.mountType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setSetupCommon((prev) => ({ ...prev, mountType: opt.value }))
                        }
                        className={`rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors min-h-[46px] ${
                          active
                            ? 'border-[#065F46] bg-[#065F46] text-white'
                            : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9]'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#1C1917]">
                  Measuring Unit
                </label>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(['inches', 'cm', 'feet'] as const).map((u) => {
                    const active = setupCommon.unit === u;
                    return (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSetupCommon((prev) => ({ ...prev, unit: u }))}
                        className={`rounded-lg border px-3 py-2.5 text-center text-sm font-medium transition-colors min-h-[46px] ${
                          active
                            ? 'border-[#065F46] bg-[#065F46] text-white'
                            : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9]'
                        }`}
                      >
                        {u === 'inches' ? 'Inches' : u === 'cm' ? 'Centimetres' : 'Feet'}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="md:col-span-5">
              <div className="rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] p-3 space-y-2">
                <p className="text-xs font-semibold text-[#57534E]">Preview</p>
                {defaultImagesByType[setupCommon.curtainType] ? (
                  <img
                    src={defaultImagesByType[setupCommon.curtainType]!}
                    alt={setupCommon.curtainType}
                    className="h-40 w-full rounded-lg border border-[#E4DFD5] object-cover"
                  />
                ) : (
                  <WindowDiagramSVG
                    win={{
                      windowCode: 'Preview',
                      curtainType: setupCommon.curtainType,
                      mountType: setupCommon.mountType,
                      width: 0,
                      height: 0,
                      unit: setupCommon.unit,
                      pipeExtraInches:
                        setupCommon.mountType === 'window' &&
                        !setupCommon.curtainType.includes('Inside the Window')
                          ? 10
                          : 0,
                      beltRequired: false,
                    }}
                    className="h-40 w-full rounded-lg border border-[#E4DFD5] bg-white"
                  />
                )}
                <p className="text-xs text-[#57534E]">
                  {setupCommon.curtainType} · {getMountShortLabel(setupCommon.mountType)} ·{' '}
                  {UNIT_FULL_LABEL[setupCommon.unit]}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[#E4DFD5] pt-4">
            <button
              type="button"
              onClick={() => setStep('assign_rooms')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-5 py-3 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[46px]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </button>

            <button
              type="button"
              disabled={generating || !canCreate}
              onClick={() => void handleCreateWindowsFromWizard()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-6 py-3 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50 min-h-[46px]"
            >
              <span>
                {generating
                  ? 'Creating...'
                  : `Create ${roomSlots.length} Window${roomSlots.length === 1 ? '' : 's'} & Measure`}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* STEP 5: ALL WINDOWS GRID                                          */}
      {/* ================================================================= */}
      {step === 'all_windows' && selectedOrderId && (
        <div className="space-y-5">
          {/* Progress + Actions Bar */}
          <section className="rounded-xl border border-[#E4DFD5] bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#065F46]">
                  All windows
                </p>
                <h3 className="mt-0.5 font-display text-xl font-bold text-[#1C1917] tabular-nums">
                  {doneCount} of {totalCount} done
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canCreate && (
                  <button
                    type="button"
                    onClick={openAddMoreModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#047857] min-h-[42px]"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add more windows</span>
                  </button>
                )}
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#F2EFE9]">
              <div
                className="h-full rounded-full bg-[#065F46] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Common details bar */}
            <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <p className="font-semibold text-[#1C1917]">Common details for this order</p>
                  <p className="mt-0.5 text-[#57534E]">
                    {commonDetails.curtainType} · {getMountShortLabel(commonDetails.mountType)} ·{' '}
                    {UNIT_FULL_LABEL[commonDetails.unit]}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setCommonDraft({ ...commonDetails });
                      setEditingCommonOpen((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#065F46] hover:bg-[#F2EFE9] min-h-[38px]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{editingCommonOpen ? 'Close' : 'Edit common details'}</span>
                  </button>
                )}
              </div>

              {editingCommonOpen && (
                <div className="border-t border-[#E4DFD5] pt-3 space-y-3 text-xs">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label className="block font-medium text-[#1C1917]">Curtain Type</label>
                        <button
                          type="button"
                          onClick={() => setAddTypeModalTarget('editCommon')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#065F46] hover:underline"
                        >
                          <Plus className="h-3 w-3" />
                          <span>Add curtain type</span>
                        </button>
                      </div>
                      <select
                        value={commonDraft.curtainType}
                        onChange={(e) =>
                          setCommonDraft((prev) => ({ ...prev, curtainType: e.target.value }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                      >
                        {Array.from(
                          new Set([
                            ...(curtainTypesList.length > 0
                              ? curtainTypesList
                                  .filter((ct) => ct.isActive)
                                  .map((ct) => ct.curtainType)
                              : [...CURTAIN_TYPES]),
                            commonDraft.curtainType,
                          ].filter(Boolean))
                        ).map((ct) => {
                          const meta = curtainTypesList.find((item) => item.curtainType === ct);
                          return (
                            <option key={ct} value={ct}>
                              {ct}
                              {meta && !meta.isActive ? ' (Inactive)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-[#1C1917]">Mount Type</label>
                      <select
                        value={commonDraft.mountType}
                        onChange={(e) =>
                          setCommonDraft((prev) => ({
                            ...prev,
                            mountType: e.target.value as WindowMountType,
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                      >
                        {MOUNT_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.shortLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-[#1C1917]">Measuring Unit</label>
                      <select
                        value={commonDraft.unit}
                        onChange={(e) =>
                          setCommonDraft((prev) => ({
                            ...prev,
                            unit: e.target.value as 'inches' | 'cm' | 'feet',
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                      >
                        <option value="inches">Inches</option>
                        <option value="cm">Centimetres</option>
                        <option value="feet">Feet</option>
                      </select>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#57534E]">
                    Updates only windows using common details. Windows marked{' '}
                    <span className="font-semibold text-[#1C1917]">Different</span> stay unchanged.
                    {commonDraft.unit !== commonDetails.unit
                      ? ' Existing width and height values will be converted so the real size stays the same.'
                      : ''}
                  </p>

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingCommonOpen(false)}
                      className="rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={savingCommon}
                      onClick={() => void handleSaveCommonDetails()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingCommon ? 'Updating...' : 'Save common details'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Grid of tappable window pictures */}
          {windowsList.length === 0 ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center space-y-3">
              <p className="text-sm text-[#57534E]">No windows added to this order yet.</p>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => setStep('window_count')}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#047857]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Set up windows</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {windowsList.map((win) => {
                const done = isWindowDone(win);
                const defaultImg = defaultImagesByType[win.curtainType] || null;
                const unitLabel = UNIT_SHORT_LABEL[win.unit] || win.unit;

                return (
                  <button
                    key={win.id}
                    type="button"
                    onClick={() => openWindowDetail(win)}
                    className={`group flex flex-col overflow-hidden rounded-xl border bg-white text-left transition-all hover:shadow-sm active:scale-[0.99] ${
                      done ? 'border-[#065F46]/40' : 'border-[#E4DFD5]'
                    }`}
                  >
                    <div className="relative bg-[#FAF8F4] p-2">
                      {defaultImg ? (
                        <img
                          src={defaultImg}
                          alt={win.curtainType}
                          className="h-28 w-full rounded-lg border border-[#E4DFD5] object-cover sm:h-32"
                        />
                      ) : (
                        <WindowDiagramSVG
                          win={win}
                          className="h-28 w-full rounded-lg border border-[#E4DFD5] bg-white sm:h-32"
                        />
                      )}

                      <span
                        className={`absolute top-3.5 right-3.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-xs ${
                          done
                            ? 'bg-[#065F46] text-white'
                            : 'bg-amber-100 text-amber-900 border border-amber-200'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {done ? 'Done' : 'Pending'}
                      </span>

                      {(win.photoCount ?? 0) > 0 && (
                        <div className="absolute bottom-3.5 left-3.5 flex items-center gap-1.5 rounded-lg border border-white/80 bg-black/65 p-1 pr-2 text-white shadow-sm">
                          {win.firstPhotoThumbUrl ? (
                            <img
                              src={win.firstPhotoThumbUrl}
                              alt={`${win.windowCode} photo`}
                              className="h-7 w-7 rounded object-cover"
                            />
                          ) : (
                            <Camera className="h-3.5 w-3.5 ml-1" />
                          )}
                          <span className="font-mono text-[10px] font-semibold">
                            {win.photoCount} {win.photoCount === 1 ? 'photo' : 'photos'}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono text-xs font-bold text-[#065F46]">
                            {win.windowCode}
                          </span>
                          {win.hasCustomDetails && (
                            <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                              Different
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-semibold text-[#1C1917]">
                          {win.roomCategory}
                        </p>
                      </div>

                      <p className="font-mono text-xs text-[#57534E] tabular-nums">
                        {done
                          ? `${win.width} × ${win.height} ${unitLabel}`
                          : 'Tap to measure'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Secondary items (collapsed by default so they do not distract from measuring) */}
          <section className="rounded-xl border border-[#E4DFD5] bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setSecondaryOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[#FAF8F4] transition-colors"
            >
              <div>
                <p className="font-display text-sm font-semibold text-[#1C1917]">
                  Secondary tools (Material summary, Advance payment &amp; Recalculate)
                </p>
                <p className="text-xs text-[#57534E]">
                  Open after measuring to review material totals, copy windows, or record advance
                  payments.
                </p>
              </div>
              {secondaryOpen ? (
                <ChevronUp className="h-5 w-5 shrink-0 text-[#57534E]" />
              ) : (
                <ChevronDown className="h-5 w-5 shrink-0 text-[#57534E]" />
              )}
            </button>

            {secondaryOpen && (
              <div className="border-t border-[#E4DFD5] p-5 space-y-6 bg-[#FAF8F4]/50">
                <div className="flex flex-wrap items-center gap-2.5">
                  {canEdit && windowsList.length > 1 && (
                    <button
                      type="button"
                      onClick={() => openCopyModalFrom(windowsList[0])}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#065F46]/40 bg-white px-3.5 py-2 text-xs font-medium text-[#065F46] hover:bg-[#FAF8F4] min-h-[40px]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy &amp; Match Windows</span>
                    </button>
                  )}

                  {canRecalculate && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={recalculating}
                        onClick={() => void handleRecalculateSnapshot()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[40px] disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${recalculating ? 'animate-spin' : ''}`}
                        />
                        <span>{recalculating ? 'Recalculating...' : 'Recalculate Snapshot'}</span>
                      </button>
                      {recalcNotice && (
                        <span
                          role="status"
                          className={`text-xs font-medium ${
                            recalcNotice.tone === 'success' ? 'text-[#065F46]' : 'text-red-700'
                          }`}
                        >
                          {recalcNotice.text}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  {/* Material summary */}
                  <div className="lg:col-span-7 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
                    <h4 className="font-display text-base font-semibold text-[#1C1917] border-b border-[#E4DFD5] pb-3">
                      Order Material Summary (Per Room &amp; Total)
                    </h4>
                    {!summary || summary.totalWindows === 0 ? (
                      <p className="text-sm text-[#57534E]">No measurements entered yet.</p>
                    ) : (
                      <div className="space-y-4 text-sm">
                        {summary.byRoom.map((room) => {
                          const roomPipeMetres = round2(
                            room.materials
                              .filter((m) => m.category === 'pipe' && m.unit === 'm')
                              .reduce((sum, m) => sum + m.qty, 0)
                          );
                          const roomRings = round2(
                            room.materials
                              .filter((m) => m.category === 'ring')
                              .reduce((sum, m) => sum + m.qty, 0)
                          );
                          const roomRunners = round2(
                            room.materials
                              .filter((m) => m.category === 'runner')
                              .reduce((sum, m) => sum + m.qty, 0)
                          );
                          return (
                            <div
                              key={room.roomCategory}
                              className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-[#1C1917]">
                                <span>
                                  {room.roomCategory} ({room.windowCount} windows)
                                </span>
                                <span className="font-mono text-xs tabular-nums">
                                  Cloth: {room.totalClothMetres} m · Pipe:{' '}
                                  {roomPipeMetres > 0 ? `${roomPipeMetres} m` : '—'}
                                  {roomRings > 0 ? ` · Rings: ${roomRings}` : ''}
                                  {roomRunners > 0 ? ` · Runners: ${roomRunners}` : ''}
                                </span>
                              </div>
                            </div>
                          );
                        })}

                        {summary.consolidatedMaterials.length > 0 && (
                          <div className="border-t border-[#E4DFD5] pt-3">
                            <p className="mb-2 text-xs font-semibold text-[#57534E]">
                              Consolidated Order Totals
                            </p>
                            <div className="divide-y divide-[#E4DFD5]">
                              {summary.consolidatedMaterials.map((m, i) => (
                                <div key={i} className="flex justify-between py-1.5 text-xs">
                                  <span className="text-[#1C1917]">{m.itemName}</span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {m.qty} {m.unit}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Advance Payment */}
                  <div className="lg:col-span-5 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
                    <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
                      <div className="flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-[#065F46]" />
                        <h4 className="font-display text-base font-semibold text-[#1C1917]">
                          Advance Payment
                        </h4>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#065F46] tabular-nums">
                        Advance: ₹{currentOrder?.advanceTotalInr ?? 0}
                      </span>
                    </div>

                    <form onSubmit={(e) => void handleRecordAdvance(e)} className="space-y-3 text-xs">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block font-medium text-[#1C1917]">Amount (INR ₹)</label>
                          <input
                            type="number"
                            min={1}
                            required
                            value={advAmount}
                            onChange={(e) => setAdvAmount(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-[#1C1917]">Method</label>
                          <select
                            value={advMethod}
                            onChange={(e) => setAdvMethod(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                          >
                            <option value="UPI">UPI</option>
                            <option value="Cash">Cash</option>
                            <option value="Bank Transfer">Bank Transfer</option>
                            <option value="Card">Card</option>
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block font-medium text-[#1C1917]">Date</label>
                          <input
                            type="date"
                            value={advDate}
                            onChange={(e) => setAdvDate(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-[#1C1917]">Reference</label>
                          <input
                            type="text"
                            value={advRef}
                            onChange={(e) => setAdvRef(e.target.value)}
                            placeholder="UPI / Receipt #"
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-xs"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        className="w-full rounded-lg bg-[#065F46] py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
                      >
                        Record Advance Payment
                      </button>
                    </form>

                    {paymentsList.length > 0 && (
                      <div className="border-t border-[#E4DFD5] pt-3 space-y-2 text-xs">
                        <p className="font-semibold text-[#57534E]">Payment History</p>
                        {paymentsList.map((p) => (
                          <div key={p.id} className="flex justify-between">
                            <span>
                              {p.paymentDate} · {p.paymentType} ({p.method})
                            </span>
                            <span className="font-mono font-semibold tabular-nums">
                              ₹{p.amountInr}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* STEP 6: SINGLE WINDOW DETAILS                                     */}
      {/* ================================================================= */}
      {step === 'window_detail' && editingDraft && (
        (() => {
          const matchedTypeOption = curtainTypesList.find(
            (ct) => ct.curtainType === editingDraft.curtainType
          );
          const matchedTypeMeta: CurtainTypeMeta | undefined = matchedTypeOption
            ? {
                curtainType: matchedTypeOption.curtainType,
                isDoubleLayer: matchedTypeOption.layerCount === 2,
                layerCount: matchedTypeOption.layerCount,
                frontHeading: matchedTypeOption.frontHeading as LayerHeading,
                backHeading: (matchedTypeOption.backHeading as LayerHeading | null) || null,
                isCustom: matchedTypeOption.isCustom,
                isActive: matchedTypeOption.isActive,
              }
            : undefined;
          const typeMeta = resolveCurtainTypeMeta(editingDraft.curtainType, matchedTypeMeta);
          const isDoubleCurtain = typeMeta.isDoubleLayer;
          const isWallOrGlass =
            editingDraft.mountType === 'wall_curtain' || editingDraft.mountType === 'glass_curtain';
          const defaultCurtainImg =
            defaultImagesByType[editingDraft.curtainType] ||
            matchedTypeOption?.defaultImageUrl ||
            null;
          const livePipe = computeLivePipeInches(editingDraft);
          const unitShort = UNIT_SHORT_LABEL[editingDraft.unit] || editingDraft.unit;
          const savedMatch = savedActiveWindow ? isWindowDone(savedActiveWindow) : false;

          return (
            <div className="space-y-4">
              {/* Top navigation bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    guardUnsaved(() => {
                      setActiveWindowId(null);
                      setEditingDraft(null);
                      setStep('all_windows');
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[42px]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back to all windows</span>
                </button>

                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      savedMatch
                        ? 'bg-[#065F46] text-white'
                        : 'bg-amber-100 text-amber-900 border border-amber-200'
                    }`}
                  >
                    {savedMatch ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                    {savedMatch ? 'Done' : 'Pending'}
                  </span>
                  {isDetailDirty && (
                    <span className="rounded-full bg-amber-50 border border-amber-300 px-2.5 py-1 text-xs font-medium text-amber-900">
                      Unsaved edits
                    </span>
                  )}
                </div>
              </div>

              <article className="rounded-xl border border-[#E4DFD5] bg-white p-4 sm:p-6 space-y-6">
                {/* Window Identity + Visual Preview */}
                <div className="flex flex-col gap-4 border-b border-[#E4DFD5] pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#065F46]">
                        {editingDraft.windowCode}
                      </span>
                      <span className="text-[#57534E]">·</span>
                      <span className="font-display text-lg font-bold text-[#1C1917]">
                        {editingDraft.roomCategory}
                      </span>
                      {editingDraft.hasCustomDetails && (
                        <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                          Different
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#57534E]">
                      {editingDraft.curtainType} · {getMountShortLabel(editingDraft.mountType)} ·{' '}
                      {UNIT_FULL_LABEL[editingDraft.unit]}
                    </p>
                  </div>

                  {/* Secondary per-window actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canCreate && (
                      <button
                        type="button"
                        disabled={duplicatingId === editingDraft.id}
                        onClick={() => void handleDuplicateWindow(editingDraft)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[36px]"
                      >
                        <CopyPlus className="h-3.5 w-3.5 text-[#065F46]" />
                        <span>{duplicatingId === editingDraft.id ? 'Cloning...' : 'Duplicate'}</span>
                      </button>
                    )}
                    {canEdit && windowsList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => openCopyModalFrom(editingDraft)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[36px]"
                      >
                        <Copy className="h-3.5 w-3.5 text-[#065F46]" />
                        <span>Copy to others</span>
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(editingDraft.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 min-h-[36px]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact preview */}
                <div className="space-y-2">
                  {defaultCurtainImg && (
                    <div className="inline-flex rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-0.5 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => setDetailPreviewMode('picture')}
                        className={`rounded-md px-3 py-1 ${
                          detailPreviewMode === 'picture'
                            ? 'bg-white text-[#065F46] shadow-xs'
                            : 'text-[#57534E]'
                        }`}
                      >
                        Curtain Picture
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailPreviewMode('diagram')}
                        className={`rounded-md px-3 py-1 ${
                          detailPreviewMode === 'diagram'
                            ? 'bg-white text-[#065F46] shadow-xs'
                            : 'text-[#57534E]'
                        }`}
                      >
                        Diagram
                      </button>
                    </div>
                  )}

                  {detailPreviewMode === 'picture' && defaultCurtainImg ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({ src: defaultCurtainImg, title: editingDraft.curtainType })
                      }
                      className="block w-full overflow-hidden rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]"
                    >
                      <img
                        src={defaultCurtainImg}
                        alt={editingDraft.curtainType}
                        className="h-40 w-full object-cover"
                      />
                    </button>
                  ) : (
                    <WindowDiagramSVG
                      win={editingDraft}
                      className="h-40 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]"
                    />
                  )}
                </div>

                {/* Common vs Custom override strip */}
                <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#1C1917]">
                        {editingDraft.hasCustomDetails
                          ? 'Different details for this window'
                          : 'Using order common details'}
                      </span>
                      <p className="mt-0.5 text-[#57534E]">
                        {editingDraft.curtainType} · {getMountShortLabel(editingDraft.mountType)} ·{' '}
                        {UNIT_FULL_LABEL[editingDraft.unit]}
                      </p>
                    </div>

                    {canEdit && (
                      <div className="flex flex-wrap gap-2">
                        {editingDraft.hasCustomDetails && (
                          <button
                            type="button"
                            onClick={handleResetToCommonDetails}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#065F46]/40 bg-white px-3 py-1.5 font-medium text-[#065F46] hover:bg-emerald-50/50"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Use common details</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowOverrideEditor((v) => !v)}
                          className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-1.5 font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
                        >
                          {showOverrideEditor ? 'Hide' : 'Change for this window'}
                        </button>
                      </div>
                    )}
                  </div>

                  {showOverrideEditor && canEdit && (
                    <div className="grid grid-cols-1 gap-3 border-t border-[#E4DFD5] pt-3 sm:grid-cols-3">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block font-medium text-[#1C1917]">Curtain Type</label>
                          <button
                            type="button"
                            onClick={() => setAddTypeModalTarget('override')}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#065F46] hover:underline"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add curtain type</span>
                          </button>
                        </div>
                        <select
                          value={editingDraft.curtainType}
                          onChange={(e) => updateDraftField('curtainType', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                        >
                          {Array.from(
                            new Set([
                              ...(curtainTypesList.length > 0
                                ? curtainTypesList
                                    .filter((ct) => ct.isActive)
                                    .map((ct) => ct.curtainType)
                                : [...CURTAIN_TYPES]),
                              editingDraft.curtainType,
                            ].filter(Boolean))
                          ).map((ct) => {
                            const meta = curtainTypesList.find((item) => item.curtainType === ct);
                            return (
                              <option key={ct} value={ct}>
                                {ct}
                                {meta && !meta.isActive ? ' (Inactive)' : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Mount Type</label>
                        <select
                          value={editingDraft.mountType}
                          onChange={(e) => updateDraftField('mountType', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                        >
                          {MOUNT_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.shortLabel}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Measuring Unit</label>
                        <select
                          value={editingDraft.unit}
                          onChange={(e) => updateDraftField('unit', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-2 text-sm min-h-[42px]"
                        >
                          <option value="inches">Inches</option>
                          <option value="cm">Centimetres</option>
                          <option value="feet">Feet</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* 1. WIDTH & HEIGHT */}
                <section ref={sizeSectionRef} className="scroll-mt-24 space-y-3">
                  <h4 className="font-display text-base font-semibold text-[#1C1917]">
                    1. Size ({editingDraft.unit})
                  </h4>
                  {detailWarning && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                      <span>{detailWarning}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-[#1C1917]">
                        {isWallOrGlass ? `End-to-End Width (${unitShort})` : `Width (${unitShort})`}
                      </label>
                      <input
                        ref={widthInputRef}
                        type="number"
                        step="0.1"
                        min={0}
                        disabled={!canEdit}
                        value={editingDraft.width === 0 ? '' : editingDraft.width}
                        placeholder="0"
                        onChange={(e) =>
                          updateDraftField(
                            'width',
                            e.target.value === '' ? 0 : Math.max(0, Number(e.target.value))
                          )
                        }
                        className="mt-1.5 w-full rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] px-4 py-3 font-mono text-xl font-semibold text-[#1C1917] tabular-nums min-h-[54px] focus:border-[#065F46] focus:bg-white focus:outline-none disabled:opacity-60"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-[#1C1917]">
                        Height ({unitShort})
                      </label>
                      <input
                        ref={heightInputRef}
                        type="number"
                        step="0.1"
                        min={0}
                        disabled={!canEdit}
                        value={editingDraft.height === 0 ? '' : editingDraft.height}
                        placeholder="0"
                        onChange={(e) =>
                          updateDraftField(
                            'height',
                            e.target.value === '' ? 0 : Math.max(0, Number(e.target.value))
                          )
                        }
                        className="mt-1.5 w-full rounded-xl border border-[#E4DFD5] bg-[#FAF8F4] px-4 py-3 font-mono text-xl font-semibold text-[#1C1917] tabular-nums min-h-[54px] focus:border-[#065F46] focus:bg-white focus:outline-none disabled:opacity-60"
                      />
                    </div>
                  </div>
                </section>

                {/* 2. PIPE / ROD, BRACKET, PIPE ALLOWANCE, BELT, HOOKS, END CAPS & OTHER */}
                <section className="space-y-4 border-t border-[#E4DFD5] pt-5">
                  <h4 className="font-display text-base font-semibold text-[#1C1917]">
                    2. Pipe / Rod, Bracket, Belt, Hooks &amp; End Caps
                  </h4>

                  {(() => {
                    const pipeItem = editingDraft.pipeCatalogueItemId
                      ? catalogueItems.find((i) => i.id === editingDraft.pipeCatalogueItemId)
                      : undefined;
                    const bracketItem = editingDraft.bracketCatalogueItemId
                      ? catalogueItems.find((i) => i.id === editingDraft.bracketCatalogueItemId)
                      : undefined;
                    const endCapItem = editingDraft.endCapCatalogueItemId
                      ? catalogueItems.find((i) => i.id === editingDraft.endCapCatalogueItemId)
                      : undefined;
                    const otherMaterials = Array.isArray(editingDraft.otherMaterialsJson)
                      ? editingDraft.otherMaterialsJson
                      : [];

                    const renderPickerCard = (opts: {
                      label: string;
                      target: 'pipe' | 'bracket' | 'end_cap';
                      category: CatalogueCategory;
                      selectedItem: PickerCatalogueItem | undefined;
                      fallbackName: string | null | undefined;
                      defaultPlaceholder: string;
                      selectedId: number | null | undefined;
                      onClear: () => void;
                    }) => (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-sm font-medium text-[#1C1917]">{opts.label}</label>
                          {opts.selectedItem && !opts.selectedItem.isActive && (
                            <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                              Inactive
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col gap-2.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-2.5">
                          <div className="flex items-start gap-2.5">
                            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md border border-[#E4DFD5] bg-white">
                              {opts.selectedItem?.photoUrl ? (
                                <img
                                  src={opts.selectedItem.photoUrl}
                                  alt={opts.selectedItem.name}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[#78716C]">
                                  <Package className="h-5 w-5" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-sm font-medium leading-snug text-[#1C1917]">
                                {opts.selectedItem?.name || opts.fallbackName || opts.defaultPlaceholder}
                              </p>
                              {opts.selectedItem?.note && (
                                <p className="mt-0.5 line-clamp-2 break-words text-[11px] leading-snug text-[#57534E]">
                                  {opts.selectedItem.note}
                                </p>
                              )}
                            </div>
                          </div>
                          {canEdit && (
                            <div className="flex items-center gap-2 border-t border-[#E4DFD5]/70 pt-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setPickerState({
                                    open: true,
                                    target: opts.target,
                                    category: opts.category,
                                    title: `Choose ${opts.label}`,
                                    selectedId: opts.selectedId ?? null,
                                  })
                                }
                                className="min-h-[36px] flex-1 rounded-lg border border-[#065F46] bg-white px-3 py-1.5 text-xs font-medium text-[#065F46] hover:bg-emerald-50"
                              >
                                Choose
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPickerState({
                                    open: true,
                                    target: opts.target,
                                    category: opts.category,
                                    title: opts.label,
                                    selectedId: opts.selectedId ?? null,
                                    initialCustomerView: true,
                                  })
                                }
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E4DFD5] bg-white text-[#1C1917] hover:bg-[#F2EFE9]"
                                title={`Show ${opts.category} options to customer`}
                                aria-label={`Show ${opts.category} options to customer`}
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );

                    return (
                      <>
                        {/* Pipe / Rod Picker */}
                        {renderPickerCard({
                          label: 'Pipe / Rod',
                          target: 'pipe',
                          category: 'Pipe / Rod',
                          selectedItem: pipeItem,
                          fallbackName: editingDraft.pipeName,
                          defaultPlaceholder: 'Default Curtain Pipe / Rod',
                          selectedId: editingDraft.pipeCatalogueItemId,
                          onClear: () => {
                            updateDraftField('pipeCatalogueItemId', null);
                            updateDraftField('pipeName', null);
                          },
                        })}

                        {/* Bracket Picker & Qty */}
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          {renderPickerCard({
                            label: 'Bracket Type',
                            target: 'bracket',
                            category: 'Bracket',
                            selectedItem: bracketItem,
                            fallbackName: editingDraft.bracketType,
                            defaultPlaceholder: 'Standard Bracket',
                            selectedId: editingDraft.bracketCatalogueItemId,
                            onClear: () => {
                              updateDraftField('bracketCatalogueItemId', null);
                              updateDraftField('bracketType', '');
                            },
                          })}

                          <div>
                            <label className="block text-sm font-medium text-[#1C1917]">
                              No. of Brackets
                            </label>
                            <input
                              type="number"
                              min={0}
                              disabled={!canEdit}
                              value={editingDraft.bracketQty}
                              onChange={(e) =>
                                updateDraftField('bracketQty', Math.max(0, Number(e.target.value) || 0))
                              }
                              className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 font-mono text-sm min-h-[46px] disabled:opacity-60"
                            />
                            {canCreate && (
                              <button
                                type="button"
                                onClick={() => setShowBracketAdd((v) => !v)}
                                className="mt-1 text-[11px] font-medium text-[#065F46] hover:underline"
                              >
                                + Quick add bracket type
                              </button>
                            )}
                          </div>
                        </div>

                        {showBracketAdd && canCreate && (
                          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                            <input
                              type="text"
                              value={newBracketName}
                              onChange={(e) => setNewBracketName(e.target.value)}
                              placeholder="Custom bracket type (e.g. Heavy L-Bracket)"
                              className="flex-1 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm min-h-[40px]"
                            />
                            <button
                              type="button"
                              onClick={() => void handleAddBracketType()}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#065F46] px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Add</span>
                            </button>
                          </div>
                        )}

                        <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-sm font-medium text-[#1C1917]">
                              Extra Pipe Allowance (in)
                            </label>
                            <span className="font-mono text-xs font-semibold text-[#065F46] tabular-nums">
                              {(() => {
                                const singleRodM = round2(livePipe.pipeIn * 0.0254);
                                return isDoubleCurtain
                                  ? `Pipe: ${livePipe.pipeIn} in (${singleRodM} m × 2 rods = ${round2(singleRodM * 2)} m total)`
                                  : `Pipe: ${livePipe.pipeIn} in (${singleRodM} m)`;
                              })()}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="number"
                              min={0}
                              step="0.5"
                              disabled={!canEdit}
                              value={editingDraft.pipeExtraInches ?? 10}
                              onChange={(e) =>
                                updateDraftField(
                                  'pipeExtraInches',
                                  Math.max(0, Number(e.target.value) || 0)
                                )
                              }
                              className="w-24 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 font-mono text-sm min-h-[42px] disabled:opacity-60"
                            />
                            {[10, 5, 0].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                disabled={!canEdit}
                                onClick={() => updateDraftField('pipeExtraInches', preset)}
                                className={`rounded-lg border px-3 py-2 font-mono text-xs font-semibold min-h-[42px] disabled:opacity-60 ${
                                  Number(editingDraft.pipeExtraInches) === preset
                                    ? 'border-[#065F46] bg-[#065F46] text-white'
                                    : 'border-[#E4DFD5] bg-white text-[#1C1917] hover:bg-[#F2EFE9]'
                                }`}
                              >
                                +{preset}&quot;
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div>
                            <label className="block text-sm font-medium text-[#1C1917]">
                              Belt Required
                            </label>
                            <select
                              disabled={!canEdit}
                              value={editingDraft.beltRequired ? 'yes' : 'no'}
                              onChange={(e) => updateDraftField('beltRequired', e.target.value === 'yes')}
                              className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm min-h-[46px] disabled:opacity-60"
                            >
                              <option value="no">No</option>
                              <option value="yes">Yes</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-sm font-medium text-[#1C1917]">
                              Side Hook Qty
                            </label>
                            <input
                              type="number"
                              min={0}
                              disabled={!canEdit}
                              value={editingDraft.sideHookQty}
                              onChange={(e) =>
                                updateDraftField('sideHookQty', Math.max(0, Number(e.target.value) || 0))
                              }
                              className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 font-mono text-sm min-h-[46px] disabled:opacity-60"
                            />
                          </div>

                          {renderPickerCard({
                            label: 'End Cap Type',
                            target: 'end_cap',
                            category: 'End Cap',
                            selectedItem: endCapItem,
                            fallbackName: editingDraft.endCapType,
                            defaultPlaceholder: isWallOrGlass ? 'Wall Socket / Flange' : 'Standard End Cap',
                            selectedId: editingDraft.endCapCatalogueItemId,
                            onClear: () => {
                              updateDraftField('endCapCatalogueItemId', null);
                              updateDraftField('endCapType', '');
                            },
                          })}

                          <div>
                            <label className="block text-sm font-medium text-[#1C1917]">
                              End Cap Qty
                            </label>
                            <input
                              type="number"
                              min={0}
                              disabled={!canEdit}
                              value={editingDraft.endCapQty}
                              onChange={(e) =>
                                updateDraftField('endCapQty', Math.max(0, Number(e.target.value) || 0))
                              }
                              className="mt-1.5 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 font-mono text-sm min-h-[46px] disabled:opacity-60"
                            />
                          </div>
                        </div>

                        {/* Other Materials */}
                        <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-medium text-[#1C1917]">Other materials</p>
                              <p className="text-[11px] text-[#57534E]">
                                Extra hooks, tie-backs, runners, or any item from the catalogue.
                              </p>
                            </div>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPickerState({
                                    open: true,
                                    target: 'other',
                                    category: 'All',
                                    title: 'Add Other Material',
                                    selectedId: null,
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#047857]"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Add item</span>
                              </button>
                            )}
                          </div>

                          {otherMaterials.length > 0 && (
                            <div className="space-y-2">
                              {otherMaterials.map((om, idx) => {
                                const catRow = catalogueItems.find((c) => c.id === om.catalogueItemId);
                                return (
                                  <div
                                    key={`${om.catalogueItemId}-${idx}`}
                                    className="flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate font-medium text-[#1C1917]">
                                        {om.itemName}
                                        {catRow && !catRow.isActive && (
                                          <span className="ml-1.5 rounded bg-stone-200 px-1.5 py-0.5 text-[10px] font-medium text-stone-700">
                                            Inactive
                                          </span>
                                        )}
                                      </p>
                                      <p className="text-[11px] text-[#57534E]">
                                        {om.category} · {om.unit}
                                      </p>
                                    </div>
                                    <input
                                      type="number"
                                      min={0.1}
                                      step="any"
                                      disabled={!canEdit}
                                      value={om.qty}
                                      onChange={(e) => {
                                        const nextQty = Math.max(0.1, Number(e.target.value) || 0.1);
                                        const nextList = otherMaterials.map((row, i) =>
                                          i === idx ? { ...row, qty: nextQty } : row
                                        );
                                        updateDraftField('otherMaterialsJson', nextList);
                                      }}
                                      className="w-20 rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2 py-1 font-mono text-xs text-right"
                                      aria-label={`Quantity for ${om.itemName}`}
                                    />
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextList = otherMaterials.filter((_, i) => i !== idx);
                                          updateDraftField('otherMaterialsJson', nextList);
                                        }}
                                        className="rounded p-1.5 text-red-700 hover:bg-red-50"
                                        aria-label={`Remove ${om.itemName}`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </section>

                {/* 2B. RINGS & RUNNERS PER LAYER */}
                <section className="space-y-3 border-t border-[#E4DFD5] pt-5">
                  <div>
                    <h4 className="font-display text-base font-semibold text-[#1C1917]">
                      Rings &amp; Runners
                    </h4>
                    <p className="text-xs text-[#57534E]">
                      Count rings or runners per cloth piece for each layer. Type it yourself or
                      pick a preset.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <RingRunnerLayerEditor
                      layerKey="front"
                      layerLabel={isDoubleCurtain ? 'Front Layer' : 'Curtain Layer'}
                      heading={typeMeta.frontHeading}
                      windowUnit={normalizeUnit(editingDraft.unit)}
                      suggestedClothWidthIn={
                        editingDraft.liveCalculation?.suggestedClothWidthInches ?? null
                      }
                      suggestedClothLengthIn={
                        editingDraft.liveCalculation?.suggestedClothLengthInches ?? null
                      }
                      config={
                        editingDraft.hardwareConfigJson?.front || {
                          heading: typeMeta.frontHeading,
                          mode: 'manual',
                          pieces: null,
                        }
                      }
                      resolvedCount={editingDraft.liveCalculation?.hardwareCounts?.find(
                        (c) => c.layer === 'front'
                      )}
                      presets={presetsList}
                      canEdit={canEdit}
                      canSavePreset={canRecalculate}
                      onChange={(nextFront: HardwareLayerConfig) =>
                        setEditingDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                hardwareConfigJson: {
                                  ...(prev.hardwareConfigJson || {}),
                                  front: nextFront,
                                },
                              }
                            : prev
                        )
                      }
                      onOpenCataloguePicker={(cat, layerKey) => {
                        const existing = editingDraft.hardwareConfigJson?.[layerKey];
                        const targetKey =
                          cat === 'Ring'
                            ? layerKey === 'front'
                              ? 'ring_front'
                              : 'ring_back'
                            : layerKey === 'front'
                              ? 'runner_front'
                              : 'runner_back';
                        setPickerState({
                          open: true,
                          target: targetKey,
                          category: cat,
                          title: `Choose ${cat} (${layerKey === 'front' ? 'Front' : 'Back'})`,
                          selectedId:
                            cat === 'Ring'
                              ? existing?.ringCatalogueItemId ?? null
                              : existing?.runnerCatalogueItemId ?? null,
                        });
                      }}
                      onPresetSaved={(nextPresets) => setPresetsList(nextPresets)}
                    />

                    {isDoubleCurtain && typeMeta.backHeading && (
                      <RingRunnerLayerEditor
                        layerKey="back"
                        layerLabel="Back Layer"
                        heading={typeMeta.backHeading}
                        windowUnit={normalizeUnit(editingDraft.unit)}
                        suggestedClothWidthIn={
                          editingDraft.liveCalculation?.suggestedClothWidthInches ?? null
                        }
                        suggestedClothLengthIn={
                          editingDraft.liveCalculation?.suggestedClothLengthInches ?? null
                        }
                        config={
                          editingDraft.hardwareConfigJson?.back || {
                            heading: typeMeta.backHeading,
                            mode: 'manual',
                            pieces: null,
                          }
                        }
                        resolvedCount={editingDraft.liveCalculation?.hardwareCounts?.find(
                          (c) => c.layer === 'back'
                        )}
                        presets={presetsList}
                        canEdit={canEdit}
                        canSavePreset={canRecalculate}
                        onChange={(nextBack: HardwareLayerConfig) =>
                          setEditingDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  hardwareConfigJson: {
                                    ...(prev.hardwareConfigJson || {}),
                                    back: nextBack,
                                  },
                                }
                              : prev
                          )
                        }
                        onOpenCataloguePicker={(cat, layerKey) => {
                          const existing = editingDraft.hardwareConfigJson?.[layerKey];
                          const targetKey =
                            cat === 'Ring'
                              ? layerKey === 'front'
                                ? 'ring_front'
                                : 'ring_back'
                              : layerKey === 'front'
                                ? 'runner_front'
                                : 'runner_back';
                          setPickerState({
                            open: true,
                            target: targetKey,
                            category: cat,
                            title: `Choose ${cat} (${layerKey === 'front' ? 'Front' : 'Back'})`,
                            selectedId:
                              cat === 'Ring'
                                ? existing?.ringCatalogueItemId ?? null
                                : existing?.runnerCatalogueItemId ?? null,
                          });
                        }}
                        onPresetSaved={(nextPresets) => setPresetsList(nextPresets)}
                      />
                    )}
                  </div>
                </section>

                {/* 3. CLOTH NAME / PHOTO */}
                <section className="space-y-3 border-t border-[#E4DFD5] pt-5">
                  <h4 className="font-display text-base font-semibold text-[#1C1917]">
                    3. Cloth Name / Photo
                  </h4>
                  <p className="text-xs text-[#57534E]">
                    {isDoubleCurtain
                      ? 'Double Curtain uses Front and Back cloth. Pick from catalogue or type/upload a swatch.'
                      : 'Pick from catalogue, enter cloth names, or attach swatch photos.'}
                  </p>

                  {isDoubleCurtain ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <ClothFieldWithPicture
                        label="Front Curtain Cloth"
                        textValue={editingDraft.frontCloth}
                        imageValue={editingDraft.frontClothImageUrl}
                        disabled={!canEdit}
                        isInactiveSelected={Boolean(
                          editingDraft.frontClothCatalogueItemId &&
                            catalogueItems.find((i) => i.id === editingDraft.frontClothCatalogueItemId)?.isActive === false
                        )}
                        onTextChange={(val) => updateDraftField('frontCloth', val)}
                        onImageChange={(val) => updateDraftField('frontClothImageUrl', val)}
                        onPreviewImage={(src, title) => setLightbox({ src, title })}
                        onPickFromCatalogue={() =>
                          setPickerState({
                            open: true,
                            target: 'frontCloth',
                            category: 'Cloth',
                            title: 'Choose Front Cloth',
                            selectedId: editingDraft.frontClothCatalogueItemId ?? null,
                          })
                        }
                        onShowToCustomer={() =>
                          setPickerState({
                            open: true,
                            target: 'frontCloth',
                            category: 'Cloth',
                            title: 'Front Cloth',
                            selectedId: editingDraft.frontClothCatalogueItemId ?? null,
                            initialCustomerView: true,
                          })
                        }
                      />
                      <ClothFieldWithPicture
                        label="Back Curtain Cloth"
                        textValue={editingDraft.backCloth}
                        imageValue={editingDraft.backClothImageUrl}
                        disabled={!canEdit}
                        isInactiveSelected={Boolean(
                          editingDraft.backClothCatalogueItemId &&
                            catalogueItems.find((i) => i.id === editingDraft.backClothCatalogueItemId)?.isActive === false
                        )}
                        onTextChange={(val) => updateDraftField('backCloth', val)}
                        onImageChange={(val) => updateDraftField('backClothImageUrl', val)}
                        onPreviewImage={(src, title) => setLightbox({ src, title })}
                        onPickFromCatalogue={() =>
                          setPickerState({
                            open: true,
                            target: 'backCloth',
                            category: 'Cloth',
                            title: 'Choose Back Cloth',
                            selectedId: editingDraft.backClothCatalogueItemId ?? null,
                          })
                        }
                        onShowToCustomer={() =>
                          setPickerState({
                            open: true,
                            target: 'backCloth',
                            category: 'Cloth',
                            title: 'Back Cloth',
                            selectedId: editingDraft.backClothCatalogueItemId ?? null,
                            initialCustomerView: true,
                          })
                        }
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <ClothFieldWithPicture
                        label="Cloth 1"
                        textValue={editingDraft.cloth1}
                        imageValue={editingDraft.cloth1ImageUrl}
                        disabled={!canEdit}
                        isInactiveSelected={Boolean(
                          editingDraft.cloth1CatalogueItemId &&
                            catalogueItems.find((i) => i.id === editingDraft.cloth1CatalogueItemId)?.isActive === false
                        )}
                        onTextChange={(val) => updateDraftField('cloth1', val)}
                        onImageChange={(val) => updateDraftField('cloth1ImageUrl', val)}
                        onPreviewImage={(src, title) => setLightbox({ src, title })}
                        onPickFromCatalogue={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth1',
                            category: 'Cloth',
                            title: 'Choose Cloth 1',
                            selectedId: editingDraft.cloth1CatalogueItemId ?? null,
                          })
                        }
                        onShowToCustomer={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth1',
                            category: 'Cloth',
                            title: 'Cloth 1',
                            selectedId: editingDraft.cloth1CatalogueItemId ?? null,
                            initialCustomerView: true,
                          })
                        }
                      />
                      <ClothFieldWithPicture
                        label="Cloth 2"
                        textValue={editingDraft.cloth2}
                        imageValue={editingDraft.cloth2ImageUrl}
                        disabled={!canEdit}
                        isInactiveSelected={Boolean(
                          editingDraft.cloth2CatalogueItemId &&
                            catalogueItems.find((i) => i.id === editingDraft.cloth2CatalogueItemId)?.isActive === false
                        )}
                        onTextChange={(val) => updateDraftField('cloth2', val)}
                        onImageChange={(val) => updateDraftField('cloth2ImageUrl', val)}
                        onPreviewImage={(src, title) => setLightbox({ src, title })}
                        onPickFromCatalogue={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth2',
                            category: 'Cloth',
                            title: 'Choose Cloth 2',
                            selectedId: editingDraft.cloth2CatalogueItemId ?? null,
                          })
                        }
                        onShowToCustomer={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth2',
                            category: 'Cloth',
                            title: 'Cloth 2',
                            selectedId: editingDraft.cloth2CatalogueItemId ?? null,
                            initialCustomerView: true,
                          })
                        }
                      />
                      <ClothFieldWithPicture
                        label="Cloth 3"
                        textValue={editingDraft.cloth3}
                        imageValue={editingDraft.cloth3ImageUrl}
                        disabled={!canEdit}
                        isInactiveSelected={Boolean(
                          editingDraft.cloth3CatalogueItemId &&
                            catalogueItems.find((i) => i.id === editingDraft.cloth3CatalogueItemId)?.isActive === false
                        )}
                        onTextChange={(val) => updateDraftField('cloth3', val)}
                        onImageChange={(val) => updateDraftField('cloth3ImageUrl', val)}
                        onPreviewImage={(src, title) => setLightbox({ src, title })}
                        onPickFromCatalogue={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth3',
                            category: 'Cloth',
                            title: 'Choose Cloth 3',
                            selectedId: editingDraft.cloth3CatalogueItemId ?? null,
                          })
                        }
                        onShowToCustomer={() =>
                          setPickerState({
                            open: true,
                            target: 'cloth3',
                            category: 'Cloth',
                            title: 'Cloth 3',
                            selectedId: editingDraft.cloth3CatalogueItemId ?? null,
                            initialCustomerView: true,
                          })
                        }
                      />
                    </div>
                  )}
                </section>

                {/* 4. NOTES */}
                <section className="space-y-2 border-t border-[#E4DFD5] pt-5">
                  <h4 className="font-display text-base font-semibold text-[#1C1917]">
                    4. Notes
                  </h4>
                  <textarea
                    rows={3}
                    disabled={!canEdit}
                    value={editingDraft.notes || ''}
                    onChange={(e) => updateDraftField('notes', e.target.value)}
                    placeholder="Pelmet clearance, arch detail, wall-to-wall partition notes..."
                    className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2.5 text-sm disabled:opacity-60"
                  />
                </section>

                {/* 5. WINDOW PHOTOS */}
                <section className="border-t border-[#E4DFD5] pt-5">
                  <WindowPhotosPanel
                    windowId={editingDraft.id}
                    canEdit={canEdit}
                    onOpenLightbox={(src, title) => setLightbox({ src, title })}
                    onSummaryChange={({ photoCount, firstPhotoThumbUrl }) => {
                      setWindowsList((prev) =>
                        prev.map((w) =>
                          w.id === editingDraft.id
                            ? { ...w, photoCount, firstPhotoThumbUrl }
                            : w
                        )
                      );
                      setEditingDraft((prev) =>
                        prev && prev.id === editingDraft.id
                          ? { ...prev, photoCount, firstPhotoThumbUrl }
                          : prev
                      );
                    }}
                  />
                </section>

                {/* Bottom Action Buttons */}
                <div className="flex flex-col-reverse gap-2.5 border-t border-[#E4DFD5] pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      guardUnsaved(() => {
                        setActiveWindowId(null);
                        setEditingDraft(null);
                        setStep('all_windows');
                      })
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-5 py-3 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[48px]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Back to all windows</span>
                  </button>

                  {canEdit && (
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <button
                        type="button"
                        disabled={savingWindow}
                        onClick={() => void saveWindowDraft(editingDraft, 'stay')}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#065F46]/40 bg-white px-5 py-3 text-sm font-semibold text-[#065F46] hover:bg-emerald-50/50 disabled:opacity-50 min-h-[48px]"
                      >
                        <Save className="h-4 w-4" />
                        <span>{savingWindow ? 'Saving...' : 'Save'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={savingWindow}
                        onClick={() => void saveWindowDraft(editingDraft, 'next_pending')}
                        className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#065F46] px-6 py-3 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50 min-h-[48px]"
                      >
                        <span>{savingWindow ? 'Saving...' : 'Save & Next Window'}</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            </div>
          );
        })()
      )}

      {/* ================================================================= */}
      {/* ADD MORE WINDOWS MODAL                                            */}
      {/* ================================================================= */}
      {addMoreOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-[#E4DFD5] bg-white p-5 sm:p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
              <div>
                <h4 className="font-display text-lg font-bold text-[#1C1917]">
                  Add more windows
                </h4>
                <p className="text-xs text-[#57534E]">
                  Existing windows are kept untouched. New windows use the order&apos;s common
                  details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddMoreOpen(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
              <span className="text-sm font-medium text-[#1C1917]">How many to add?</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, addMoreCount - 1);
                    setAddMoreCount(next);
                    setAddMoreSlots((prev) => resizeRoomSlots(prev, next));
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4DFD5] bg-white hover:bg-[#F2EFE9]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-10 text-center font-mono text-lg font-bold tabular-nums">
                  {addMoreCount}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.min(30, addMoreCount + 1);
                    setAddMoreCount(next);
                    setAddMoreSlots((prev) => resizeRoomSlots(prev, next));
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4DFD5] bg-white hover:bg-[#F2EFE9]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {addMoreCount > 1 && renderQuickAssignBox('addMore')}
            {renderRoomSlotRows('addMore')}

            {addMoreError && (
              <div className="rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                {addMoreError}
              </div>
            )}

            <div className="flex justify-end gap-2.5 border-t border-[#E4DFD5] pt-3">
              <button
                type="button"
                onClick={() => setAddMoreOpen(false)}
                className="rounded-lg border border-[#E4DFD5] px-4 py-2.5 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={addingMore}
                onClick={() => void handleAddMoreWindows()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                <span>
                  {addingMore ? 'Adding...' : `Add ${addMoreCount} window${addMoreCount === 1 ? '' : 's'}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* UNSAVED EDITS CONFIRMATION MODAL                                  */}
      {/* ================================================================= */}
      {unsavedPrompt && editingDraft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl space-y-4">
            <h4 className="font-display text-base font-bold text-[#1C1917]">
              Save your changes?
            </h4>
            <p className="text-sm text-[#57534E]">
              You have unsaved edits on{' '}
              <span className="font-mono font-semibold text-[#1C1917]">
                {editingDraft.windowCode}
              </span>
              . Leaving now will lose them.
            </p>
            <div className="flex flex-col gap-2 pt-1">
              {canEdit && (
                <button
                  type="button"
                  disabled={savingWindow}
                  onClick={() => {
                    const nextAction = unsavedPrompt.onProceed;
                    void saveWindowDraft(editingDraft, 'stay').then((ok) => {
                      if (ok) {
                        setUnsavedPrompt(null);
                        nextAction();
                      }
                    });
                  }}
                  className="w-full rounded-lg bg-[#065F46] py-2.5 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                >
                  {savingWindow ? 'Saving...' : 'Save changes & leave'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const nextAction = unsavedPrompt.onProceed;
                  setUnsavedPrompt(null);
                  nextAction();
                }}
                className="w-full rounded-lg border border-red-200 bg-white py-2.5 text-sm font-medium text-red-700 hover:bg-red-50"
              >
                Discard changes
              </button>
              <button
                type="button"
                onClick={() => setUnsavedPrompt(null)}
                className="w-full rounded-lg border border-[#E4DFD5] bg-white py-2.5 text-sm font-medium text-[#1C1917] hover:bg-[#F2EFE9]"
              >
                Keep editing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy & Match Across Windows Modal */}
      {copyModalOpen && copySourceWin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
              <div>
                <h4 className="font-display text-lg font-bold text-[#1C1917]">
                  Copy &amp; Match Across Windows
                </h4>
                <p className="text-xs text-[#57534E]">
                  Copy identical cloth, dimensions, pipe allowance, or hardware from one window to
                  multiple matching windows at once.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCopyModalOpen(false)}
                className="rounded-lg p-1.5 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block font-semibold text-[#1C1917]">1. Source Window</label>
              <select
                value={copySourceWin.id}
                onChange={(e) => {
                  const newSrc = Number(e.target.value);
                  setCopySourceId(newSrc);
                  setCopyTargetIds((prev) => prev.filter((id) => id !== newSrc));
                }}
                className="w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {windowsList.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.windowCode} · {w.roomCategory} ({w.width} × {w.height} {UNIT_SHORT_LABEL[w.unit] || w.unit} · {w.curtainType})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block font-semibold text-[#1C1917]">2. Details to Copy</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { key: 'copyDimensions', label: 'Dimensions, Unit & Pipe Allowance' },
                  { key: 'copyCloth', label: 'Cloth Names & Attached Cloth Pictures' },
                  { key: 'copyTypeAndMount', label: 'Curtain Type & Wall/Glass Mount Option' },
                  { key: 'copyHardware', label: 'Pipe / Rod, Brackets, Belt, Hooks, End Caps & Other Materials' },
                ].map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={copyOpts[opt.key as keyof typeof copyOpts]}
                      onChange={(e) =>
                        setCopyOpts((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                      }
                      className="h-4 w-4 accent-[#065F46]"
                    />
                    <span className="text-[#1C1917]">{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-semibold text-[#1C1917]">
                  3. Select Target Windows ({copyTargetIds.length} selected)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setCopyTargetIds(
                        windowsList
                          .filter(
                            (w) =>
                              w.id !== copySourceWin.id &&
                              w.roomCategory === copySourceWin.roomCategory
                          )
                          .map((w) => w.id)
                      )
                    }
                    className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium hover:bg-[#F2EFE9]"
                  >
                    Same Room ({copySourceWin.roomCategory})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCopyTargetIds(
                        windowsList.filter((w) => w.id !== copySourceWin.id).map((w) => w.id)
                      )
                    }
                    className="rounded border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium hover:bg-[#F2EFE9]"
                  >
                    All Other Windows
                  </button>
                  <button
                    type="button"
                    onClick={() => setCopyTargetIds([])}
                    className="rounded border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] text-[#57534E] hover:bg-[#FAF8F4]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-[#E4DFD5] rounded-lg border border-[#E4DFD5]">
                {windowsList
                  .filter((w) => w.id !== copySourceWin.id)
                  .map((w) => {
                    const checked = copyTargetIds.includes(w.id);
                    const clothSummary =
                      w.frontCloth || w.cloth1 || w.backCloth || 'No cloth set';
                    return (
                      <label
                        key={w.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-[#FAF8F4] cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setCopyTargetIds((prev) => [...prev, w.id]);
                              } else {
                                setCopyTargetIds((prev) => prev.filter((id) => id !== w.id));
                              }
                            }}
                            className="h-4 w-4 accent-[#065F46]"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[#1C1917]">
                              <span className="font-mono text-[#065F46]">{w.windowCode}</span> ·{' '}
                              {w.roomCategory}
                            </p>
                            <p className="truncate text-[11px] text-[#57534E]">
                              {w.width} × {w.height} {UNIT_SHORT_LABEL[w.unit] || w.unit} · {clothSummary}
                            </p>
                          </div>
                        </div>
                        {(w.frontClothImageUrl || w.cloth1ImageUrl) && (
                          <ImageIcon className="h-4 w-4 shrink-0 text-[#065F46]" />
                        )}
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="flex justify-end gap-3 border-t border-[#E4DFD5] pt-3">
              <button
                type="button"
                onClick={() => setCopyModalOpen(false)}
                className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={copyBusy || copyTargetIds.length === 0}
                onClick={() => void handleBulkApplyCopy()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-5 py-2 text-sm font-medium text-white hover:bg-[#047857] disabled:opacity-50"
              >
                <Copy className="h-4 w-4" />
                <span>
                  {copyBusy
                    ? 'Applying...'
                    : `Apply to ${copyTargetIds.length} Window${copyTargetIds.length === 1 ? '' : 's'}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLightbox(null)}
        >
          <div
            className="max-w-lg w-full overflow-hidden rounded-xl border border-[#E4DFD5] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#E4DFD5] px-4 py-3">
              <p className="text-sm font-semibold text-[#1C1917] truncate pr-4">{lightbox.title}</p>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="rounded p-1 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-[#FAF8F4] p-4">
              <img
                src={lightbox.src}
                alt={lightbox.title}
                className="mx-auto max-h-[70vh] rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl">
            <h4 className="font-display text-base font-bold text-[#1C1917]">
              Delete Window?
            </h4>
            <p className="mt-2 text-sm text-[#57534E]">
              This removes the window measurement and updates the consolidated order material list.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteWindow(confirmDeleteId)}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Visual Catalogue Picker & Show to Customer Modal */}
      {pickerState && (
        <CataloguePickerModal
          open={pickerState.open}
          onClose={() => setPickerState(null)}
          title={pickerState.title}
          category={pickerState.category}
          items={catalogueItems}
          selectedId={pickerState.selectedId}
          initialCustomerView={pickerState.initialCustomerView}
          onItemCreated={(created) => {
            setCatalogueItems((prev) => {
              if (prev.some((p) => p.id === created.id)) return prev;
              return [...prev, created];
            });
            if (created.category === 'Bracket') {
              setBracketTypes((prev) =>
                prev.some((b) => b.name.toLowerCase() === created.name.toLowerCase())
                  ? prev
                  : [...prev, { id: created.id, name: created.name }]
              );
            }
          }}
          onSelect={(item) => {
            if (!editingDraft) return;
            if (pickerState.target === 'pipe') {
              setEditingDraft((prev) =>
                prev ? { ...prev, pipeCatalogueItemId: item.id, pipeName: item.name } : prev
              );
            } else if (pickerState.target === 'bracket') {
              setEditingDraft((prev) =>
                prev ? { ...prev, bracketCatalogueItemId: item.id, bracketType: item.name } : prev
              );
            } else if (pickerState.target === 'end_cap') {
              setEditingDraft((prev) =>
                prev ? { ...prev, endCapCatalogueItemId: item.id, endCapType: item.name } : prev
              );
            } else if (pickerState.target === 'frontCloth') {
              setEditingDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      frontClothCatalogueItemId: item.id,
                      frontCloth: item.name,
                      frontClothImageUrl: item.photoUrl || prev.frontClothImageUrl,
                    }
                  : prev
              );
            } else if (pickerState.target === 'backCloth') {
              setEditingDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      backClothCatalogueItemId: item.id,
                      backCloth: item.name,
                      backClothImageUrl: item.photoUrl || prev.backClothImageUrl,
                    }
                  : prev
              );
            } else if (pickerState.target === 'cloth1') {
              setEditingDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      cloth1CatalogueItemId: item.id,
                      cloth1: item.name,
                      cloth1ImageUrl: item.photoUrl || prev.cloth1ImageUrl,
                    }
                  : prev
              );
            } else if (pickerState.target === 'cloth2') {
              setEditingDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      cloth2CatalogueItemId: item.id,
                      cloth2: item.name,
                      cloth2ImageUrl: item.photoUrl || prev.cloth2ImageUrl,
                    }
                  : prev
              );
            } else if (pickerState.target === 'cloth3') {
              setEditingDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      cloth3CatalogueItemId: item.id,
                      cloth3: item.name,
                      cloth3ImageUrl: item.photoUrl || prev.cloth3ImageUrl,
                    }
                  : prev
              );
            } else if (pickerState.target === 'other') {
              setEditingDraft((prev) => {
                if (!prev) return prev;
                const list = Array.isArray(prev.otherMaterialsJson)
                  ? [...prev.otherMaterialsJson]
                  : [];
                const existingIdx = list.findIndex((o) => o.catalogueItemId === item.id);
                if (existingIdx >= 0) {
                  list[existingIdx] = {
                    ...list[existingIdx],
                    qty: round2(list[existingIdx].qty + 1),
                  };
                } else {
                  list.push({
                    catalogueItemId: item.id,
                    itemName: item.name,
                    category: item.category,
                    qty: 1,
                    unit: pricingUnitToCalcUnit(item.unit),
                  });
                }
                return { ...prev, otherMaterialsJson: list };
              });
            } else if (
              pickerState.target === 'ring_front' ||
              pickerState.target === 'ring_back' ||
              pickerState.target === 'runner_front' ||
              pickerState.target === 'runner_back'
            ) {
              const isRingPick = pickerState.target.startsWith('ring_');
              const layerKey: 'front' | 'back' = pickerState.target.endsWith('_back')
                ? 'back'
                : 'front';
              setEditingDraft((prev) => {
                if (!prev) return prev;
                const currentHw = prev.hardwareConfigJson || {};
                const currentLayer: HardwareLayerConfig = currentHw[layerKey] || {
                  mode: 'manual',
                  pieces: null,
                };
                return {
                  ...prev,
                  hardwareConfigJson: {
                    ...currentHw,
                    [layerKey]: {
                      ...currentLayer,
                      ...(isRingPick
                        ? { ringCatalogueItemId: item.id, ringItemName: item.name }
                        : { runnerCatalogueItemId: item.id, runnerItemName: item.name }),
                    },
                  },
                };
              });
            }
          }}
          onClear={
            pickerState.target === 'pipe'
              ? () =>
                  setEditingDraft((prev) =>
                    prev ? { ...prev, pipeCatalogueItemId: null, pipeName: null } : prev
                  )
              : pickerState.target === 'bracket'
                ? () =>
                    setEditingDraft((prev) =>
                      prev ? { ...prev, bracketCatalogueItemId: null, bracketType: '' } : prev
                    )
                : pickerState.target === 'end_cap'
                  ? () =>
                      setEditingDraft((prev) =>
                        prev ? { ...prev, endCapCatalogueItemId: null, endCapType: '' } : prev
                      )
                  : undefined
          }
        />
      )}

      <AddCurtainTypeModal
        open={addTypeModalTarget !== null}
        onClose={() => setAddTypeModalTarget(null)}
        canSaveShared={canRecalculate}
        onCreatedShared={(created) => {
          setCurtainTypesList((prev) => {
            if (prev.some((item) => item.id === created.id)) return prev;
            return [...prev, created];
          });
          if (created.defaultImageUrl) {
            setDefaultImagesByType((prev) => ({
              ...prev,
              [created.curtainType]: created.defaultImageUrl,
            }));
          }
          if (addTypeModalTarget === 'setupCommon') {
            setSetupCommon((prev) => ({ ...prev, curtainType: created.curtainType }));
          } else if (addTypeModalTarget === 'editCommon') {
            setCommonDraft((prev) => ({ ...prev, curtainType: created.curtainType }));
          } else if (addTypeModalTarget === 'override') {
            updateDraftField('curtainType', created.curtainType);
          }
        }}
        onUseOrderOnly={(customName) => {
          if (addTypeModalTarget === 'setupCommon') {
            setSetupCommon((prev) => ({ ...prev, curtainType: customName }));
          } else if (addTypeModalTarget === 'editCommon') {
            setCommonDraft((prev) => ({ ...prev, curtainType: customName }));
          } else if (addTypeModalTarget === 'override') {
            updateDraftField('curtainType', customName);
          }
        }}
      />
    </div>
  );
};
