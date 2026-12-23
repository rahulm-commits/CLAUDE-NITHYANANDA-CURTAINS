import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  CopyPlus,
  CreditCard,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { compressImageFile } from '../lib/image-upload';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';
import {
  round2,
  toInches,
  type OrderCalculationSummary,
  type WindowCalculationResult,
  type WindowMountType,
} from '../shared/calculation-engine';
import { CURTAIN_TYPES, DEFAULT_ROOM_CATEGORIES } from '../shared/rbac';

interface WindowRow {
  id: number;
  orderId: number;
  roomCategory: string;
  windowCode: string;
  curtainType: string;
  mountType: string;
  width: number;
  height: number;
  unit: string;
  pipeExtraInches: number;
  bracketType: string | null;
  bracketQty: number;
  beltRequired: boolean;
  sideHookQty: number;
  endCapType: string | null;
  endCapQty: number;
  frontCloth: string | null;
  frontClothImageUrl: string | null;
  backCloth: string | null;
  backClothImageUrl: string | null;
  cloth1: string | null;
  cloth1ImageUrl: string | null;
  cloth2: string | null;
  cloth2ImageUrl: string | null;
  cloth3: string | null;
  cloth3ImageUrl: string | null;
  notes: string | null;
  liveCalculation: WindowCalculationResult;
}

interface OrderOption {
  id: number;
  orderNumber: string;
  customerName: string;
  advanceTotalInr: number;
  totalPaidInr: number;
  totalOrderValueInr: number;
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

const MOUNT_TYPE_OPTIONS: Array<{ value: WindowMountType; label: string; shortLabel: string }> = [
  { value: 'window', label: 'Standard Window (+10" / +5" Pipe)', shortLabel: 'Standard Window' },
  {
    value: 'wall_curtain',
    label: 'Wall Curtain (Wall-to-Wall Ends / Partition)',
    shortLabel: 'Wall Curtain (End-to-End)',
  },
  {
    value: 'glass_curtain',
    label: 'Glass Curtain / Partition (Wall-to-Wall Ends)',
    shortLabel: 'Glass Curtain / Partition',
  },
];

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

const WindowDiagramSVG: React.FC<{ win: WindowRow }> = ({ win }) => {
  const isDouble = win.curtainType.startsWith('Double Curtain');
  const isInside = win.curtainType.includes('Inside the Window');
  const isWall = win.mountType === 'wall_curtain';
  const isGlass = win.mountType === 'glass_curtain';
  const isPartition = isWall || isGlass;
  const isRing = win.curtainType.includes('Ring');
  const isRipple = win.curtainType.includes('Ripple');
  const livePipe = computeLivePipeInches(win);

  return (
    <svg
      viewBox="0 0 220 154"
      className="h-36 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]"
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
        {win.width || 0} × {win.height || 0} {win.unit} · Pipe{' '}
        {livePipe.pipeIn > 0 ? `${livePipe.pipeIn} in` : '—'}
      </text>
    </svg>
  );
};

interface ClothFieldWithPictureProps {
  label: string;
  textValue: string | null;
  imageValue: string | null;
  onTextChange: (val: string) => void;
  onImageChange: (val: string | null) => void;
  onPreviewImage: (src: string, title: string) => void;
}

const ClothFieldWithPicture: React.FC<ClothFieldWithPictureProps> = ({
  label,
  textValue,
  imageValue,
  onTextChange,
  onImageChange,
  onPreviewImage,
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
    <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block font-medium text-[#1C1917]">{label}</label>
        <div className="flex items-center gap-1.5">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#E4DFD5] bg-white px-2 py-1 text-[11px] font-medium text-[#065F46] hover:bg-[#F2EFE9]">
            <Camera className="h-3 w-3" />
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
              className="rounded border border-red-200 bg-white p-1 text-red-700 hover:bg-red-50"
              title="Remove cloth picture"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {imageValue && (
          <button
            type="button"
            onClick={() => onPreviewImage(imageValue, `${label}${textValue ? ` — ${textValue}` : ''}`)}
            className="shrink-0 overflow-hidden rounded border border-[#E4DFD5] bg-white"
            title="View full cloth picture"
          >
            <img src={imageValue} alt={label} className="h-10 w-10 object-cover" />
          </button>
        )}
        <input
          type="text"
          value={textValue || ''}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder="Cloth name / shade code (or attach photo)"
          className="w-full rounded-lg border border-[#E4DFD5] bg-white px-2.5 py-1.5 text-sm"
        />
      </div>
    </div>
  );
};

interface MeasurementsViewProps {
  initialOrderId?: number | null;
}

export const MeasurementsView: React.FC<MeasurementsViewProps> = ({ initialOrderId }) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(initialOrderId ?? null);
  const [windowsList, setWindowsList] = useState<WindowRow[]>([]);
  const [summary, setSummary] = useState<OrderCalculationSummary | null>(null);
  const [defaultImagesByType, setDefaultImagesByType] = useState<Record<string, string | null>>({});
  const [bracketTypes, setBracketTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [paymentsList, setPaymentsList] = useState<PaymentRow[]>([]);

  const [roomCounts, setRoomCounts] = useState<Record<string, number>>({
    'Centre Hall': 0,
    Hall: 0,
    Bedroom: 0,
    Upstairs: 0,
    'Other Rooms': 0,
    Doors: 0,
  });
  const [customRoomName, setCustomRoomName] = useState('');
  const [customRoomCount, setCustomRoomCount] = useState(1);
  const [defaultCurtainType, setDefaultCurtainType] = useState<string>(CURTAIN_TYPES[0]);
  const [defaultMountType, setDefaultMountType] = useState<WindowMountType>('window');
  const [defaultUnit, setDefaultUnit] = useState<'inches' | 'cm' | 'feet'>('inches');

  const [newBracketName, setNewBracketName] = useState('');
  const [showBracketAdd, setShowBracketAdd] = useState(false);

  const [advAmount, setAdvAmount] = useState('');
  const [advMethod, setAdvMethod] = useState('UPI');
  const [advDate, setAdvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [advRef, setAdvRef] = useState('');

  // Per-card visual preview mode override ('picture' | 'diagram')
  const [previewModeByWindow, setPreviewModeByWindow] = useState<Record<number, 'picture' | 'diagram'>>({});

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
  const [savingId, setSavingId] = useState<number | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadOrderContext = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [ordersRes, bracketsRes] = await Promise.all([
        fetch('/api/customers-orders', { headers }),
        fetch('/api/bracket-types', { headers }),
      ]);
      const ordersBody = await ordersRes.json();
      const bracketsBody = await bracketsRes.json();

      const loadedOrders: OrderOption[] = ordersBody.orders || [];
      setOrders(loadedOrders);
      setBracketTypes(bracketsBody.bracketTypes || []);

      const targetId =
        selectedOrderId || initialOrderId || (loadedOrders[0] ? loadedOrders[0].id : null);
      if (targetId) {
        setSelectedOrderId(targetId);
        const [winRes, payRes] = await Promise.all([
          fetch(`/api/orders/${targetId}/windows`, { headers }),
          fetch(`/api/orders/${targetId}/payments`, { headers }).catch(() => null),
        ]);
        const winBody = await winRes.json();
        if (winRes.ok) {
          setWindowsList(winBody.windows || []);
          setSummary(winBody.summary || null);
          setDefaultImagesByType(winBody.defaultImagesByType || {});
          await cacheRecords(`measurements:${targetId}`, winBody);
        }
        if (payRes && payRes.ok) {
          const payBody = await payRes.json();
          setPaymentsList(payBody.payments || []);
        }
      }
    } catch {
      if (selectedOrderId) {
        const cached = await getCachedRecords<{
          windows: WindowRow[];
          summary: OrderCalculationSummary;
          defaultImagesByType?: Record<string, string | null>;
        }>(`measurements:${selectedOrderId}`);
        if (cached?.data) {
          setWindowsList(cached.data.windows || []);
          setSummary(cached.data.summary || null);
          setDefaultImagesByType(cached.data.defaultImagesByType || {});
        }
      }
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, initialOrderId, selectedOrderId]);

  useEffect(() => {
    void loadOrderContext();
  }, [loadOrderContext]);

  const handleGenerateWindows = async () => {
    if (!selectedOrderId) return;
    const defaultExtra =
      defaultMountType === 'window' && !defaultCurtainType.includes('Inside the Window') ? 10 : 0;

    const rooms = Object.entries(roomCounts)
      .filter(([, count]) => count > 0)
      .map(([roomCategory, count]) => ({
        roomCategory,
        count,
        defaultCurtainType,
        mountType: defaultMountType,
        pipeExtraInches: defaultExtra,
        unit: defaultUnit,
      }));
    if (customRoomName.trim() && customRoomCount > 0) {
      rooms.push({
        roomCategory: customRoomName.trim(),
        count: customRoomCount,
        defaultCurtainType,
        mountType: defaultMountType,
        pipeExtraInches: defaultExtra,
        unit: defaultUnit,
      });
    }
    if (rooms.length === 0) return;

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}/windows/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rooms }),
    });
    if (res.ok) {
      setRoomCounts({
        'Centre Hall': 0,
        Hall: 0,
        Bedroom: 0,
        Upstairs: 0,
        'Other Rooms': 0,
        Doors: 0,
      });
      setCustomRoomName('');
      setFeedback('Generated window measurement cards.');
      await loadOrderContext();
    }
  };

  const handleFieldChange = (id: number, field: keyof WindowRow, value: unknown) => {
    setWindowsList((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const next: WindowRow = { ...w, [field]: value };

        // Auto-adjust pipe extra allowance cleanly when switching mountType or Inside-the-Window type
        if (field === 'mountType') {
          if (value === 'wall_curtain' || value === 'glass_curtain') {
            next.pipeExtraInches = 0;
          } else if (value === 'window' && !next.curtainType.includes('Inside the Window')) {
            next.pipeExtraInches = next.pipeExtraInches === 0 ? 10 : next.pipeExtraInches;
          }
        }
        if (field === 'curtainType' && typeof value === 'string') {
          if (value.includes('Inside the Window')) {
            next.pipeExtraInches = 0;
          } else if (next.mountType === 'window' && next.pipeExtraInches === 0) {
            next.pipeExtraInches = 10;
          }
        }
        return next;
      })
    );
  };

  const buildWindowPayload = (win: WindowRow) => ({
    roomCategory: win.roomCategory,
    windowCode: win.windowCode,
    curtainType: win.curtainType,
    mountType: win.mountType || 'window',
    width: Number(win.width),
    height: Number(win.height),
    unit: win.unit,
    pipeExtraInches: Math.max(0, Number(win.pipeExtraInches) || 0),
    bracketType: win.bracketType,
    bracketQty: Number(win.bracketQty),
    beltRequired: win.beltRequired,
    sideHookQty: Number(win.sideHookQty),
    endCapType: win.endCapType,
    endCapQty: Number(win.endCapQty),
    frontCloth: win.frontCloth,
    frontClothImageUrl: win.frontClothImageUrl,
    backCloth: win.backCloth,
    backClothImageUrl: win.backClothImageUrl,
    cloth1: win.cloth1,
    cloth1ImageUrl: win.cloth1ImageUrl,
    cloth2: win.cloth2,
    cloth2ImageUrl: win.cloth2ImageUrl,
    cloth3: win.cloth3,
    cloth3ImageUrl: win.cloth3ImageUrl,
    notes: win.notes,
  });

  const handleSaveWindow = async (win: WindowRow) => {
    setSavingId(win.id);
    setFeedback(null);

    if (!navigator.onLine) {
      await enqueueOfflineMutation({
        type: 'save_window_measurement',
        label: `Save window ${win.roomCategory} · ${win.windowCode}`,
        endpoint: `/api/windows/${win.id}`,
        method: 'PATCH',
        payload: buildWindowPayload(win),
      });
      setSavingId(null);
      setFeedback(`Saved ${win.windowCode} to offline queue.`);
      return;
    }

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/windows/${win.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(buildWindowPayload(win)),
      });
      if (res.ok) {
        setFeedback(`Saved ${win.windowCode} and recalculated materials.`);
        await loadOrderContext();
      } else {
        const body = await res.json().catch(() => ({}));
        setFeedback(body.error || 'Could not save window card.');
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleDuplicateWindow = async (win: WindowRow) => {
    setDuplicatingId(win.id);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      // Persist any unsaved local edits on source window first so the clone matches exactly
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
        setFeedback(`Duplicated ${win.windowCode} as ${body.window?.windowCode || 'new window'}.`);
        await loadOrderContext();
      } else {
        setFeedback(body.error || 'Unable to duplicate window.');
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
      const sourceWin = windowsList.find((w) => w.id === copySourceId);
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
        setFeedback(`Copied matching specifications to ${body.updatedCount} window(s).`);
        await loadOrderContext();
      } else {
        setFeedback(body.error || 'Unable to copy specifications.');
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
      setFeedback('Window card deleted.');
      await loadOrderContext();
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
      setNewBracketName('');
      setShowBracketAdd(false);
      await loadOrderContext();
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
      setFeedback('Advance payment recorded.');
      await loadOrderContext();
    } else {
      setFeedback(body.error || 'Could not record advance.');
    }
  };

  const handleRecalculateSnapshot = async () => {
    if (!selectedOrderId) return;
    const headers = await getAuthHeaders();
    await fetch(`/api/orders/${selectedOrderId}/recalculate`, { method: 'POST', headers });
    setFeedback('Recalculated order calculation snapshot from current settings.');
    await loadOrderContext();
  };

  const currentOrder = orders.find((o) => o.id === selectedOrderId);
  const copySourceWin = windowsList.find((w) => w.id === copySourceId) || windowsList[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            Curtain Measurement &amp; Calculation Sheet
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Enter window or wall-to-wall partition dimensions, attach cloth photos, copy matching
            windows, and review live pipe &amp; material totals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedOrderId ?? ''}
            onChange={(e) => setSelectedOrderId(Number(e.target.value))}
            className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm font-medium text-[#1C1917] min-h-[42px]"
          >
            {orders.length === 0 && <option value="">No orders available</option>}
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber} — {o.customerName}
              </option>
            ))}
          </select>

          {canAccess('measurements', 'canEdit') && windowsList.length > 1 && (
            <button
              type="button"
              onClick={() => openCopyModalFrom(windowsList[0])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#065F46]/40 bg-white px-3 py-2 text-xs font-medium text-[#065F46] hover:bg-[#FAF8F4] min-h-[42px] whitespace-nowrap shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copy &amp; Match Windows</span>
            </button>
          )}

          {canAccess('settings', 'canEdit') && selectedOrderId && (
            <button
              type="button"
              onClick={() => void handleRecalculateSnapshot()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[42px] whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Recalculate Snapshot</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      {!selectedOrderId ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center text-sm text-[#57534E]">
          Create a customer order first to enter room and window measurements.
        </div>
      ) : (
        <>
          {/* Room & Window Count Generator */}
          {canAccess('measurements', 'canCreate') && (
            <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3">
                <h3 className="font-display text-base font-semibold text-[#1C1917]">
                  Room &amp; Window Generator
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={defaultCurtainType}
                    onChange={(e) => setDefaultCurtainType(e.target.value)}
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                  >
                    {CURTAIN_TYPES.map((ct) => (
                      <option key={ct} value={ct}>
                        Default: {ct}
                      </option>
                    ))}
                  </select>
                  <select
                    value={defaultMountType}
                    onChange={(e) => setDefaultMountType(e.target.value as WindowMountType)}
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                  >
                    {MOUNT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        Mount: {opt.shortLabel}
                      </option>
                    ))}
                  </select>
                  <select
                    value={defaultUnit}
                    onChange={(e) =>
                      setDefaultUnit(e.target.value as 'inches' | 'cm' | 'feet')
                    }
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                  >
                    <option value="inches">Unit: Inches</option>
                    <option value="cm">Unit: Centimetres</option>
                    <option value="feet">Unit: Feet</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {DEFAULT_ROOM_CATEGORIES.map((cat) => (
                  <div key={cat} className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                    <label className="block text-xs font-medium text-[#1C1917]">{cat}</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={roomCounts[cat] ?? 0}
                      onChange={(e) =>
                        setRoomCounts((prev) => ({
                          ...prev,
                          [cat]: Math.max(0, Number(e.target.value)),
                        }))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-xs text-[#57534E]">
                      Custom Room (e.g. Bedroom 1)
                    </label>
                    <input
                      type="text"
                      value={customRoomName}
                      onChange={(e) => setCustomRoomName(e.target.value)}
                      placeholder="Bedroom 1"
                      className="mt-1 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#57534E]">Count</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={customRoomCount}
                      onChange={(e) => setCustomRoomCount(Math.max(1, Number(e.target.value)))}
                      className="mt-1 w-20 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleGenerateWindows()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#047857] min-h-[44px]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Generate Window Cards</span>
                </button>
              </div>
            </section>
          )}

          {/* Individual Window Measurement Cards */}
          {loading ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Loading window cards...
            </div>
          ) : windowsList.length === 0 ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Enter counts above to generate window measurement cards for this order.
            </div>
          ) : (
            <div className="space-y-5">
              {windowsList.map((win) => {
                const isDoubleCurtain = win.curtainType.startsWith('Double Curtain');
                const isWallOrGlass =
                  win.mountType === 'wall_curtain' || win.mountType === 'glass_curtain';
                const defaultCurtainImg = defaultImagesByType[win.curtainType] || null;
                const activePreviewMode =
                  previewModeByWindow[win.id] ?? (defaultCurtainImg ? 'picture' : 'diagram');
                const livePipe = computeLivePipeInches(win);

                return (
                  <article
                    key={win.id}
                    className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#065F46]">
                          {win.windowCode}
                        </span>
                        <span className="text-xs text-[#57534E]">·</span>
                        <span className="text-sm font-semibold text-[#1C1917]">
                          {win.roomCategory}
                        </span>
                        {isWallOrGlass && (
                          <span className="text-xs font-medium text-[#57534E]">
                            ·{' '}
                            {win.mountType === 'glass_curtain'
                              ? 'Glass Partition (Wall-to-Wall)'
                              : 'Wall Curtain (Wall-to-Wall)'}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canAccess('measurements', 'canCreate') && (
                          <button
                            type="button"
                            disabled={duplicatingId === win.id}
                            onClick={() => void handleDuplicateWindow(win)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[36px] whitespace-nowrap shrink-0"
                          >
                            <CopyPlus className="h-3.5 w-3.5 text-[#065F46]" />
                            <span>{duplicatingId === win.id ? 'Cloning...' : 'Duplicate'}</span>
                          </button>
                        )}
                        {canAccess('measurements', 'canEdit') && windowsList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => openCopyModalFrom(win)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[36px] whitespace-nowrap shrink-0"
                          >
                            <Copy className="h-3.5 w-3.5 text-[#065F46]" />
                            <span>Copy to Others</span>
                          </button>
                        )}
                        {canAccess('measurements', 'canEdit') && (
                          <>
                            <button
                              type="button"
                              disabled={savingId === win.id}
                              onClick={() => void handleSaveWindow(win)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#047857] min-h-[36px] whitespace-nowrap shrink-0"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>{savingId === win.id ? 'Saving...' : 'Save Card'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(win.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 min-h-[36px] whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                      {/* Left: Default Curtain Type Picture / Diagram + Calculated Output */}
                      <div className="lg:col-span-4 space-y-3">
                        <div className="space-y-2">
                          {defaultCurtainImg && (
                            <div className="flex rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-0.5 text-[11px] font-medium">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewModeByWindow((prev) => ({ ...prev, [win.id]: 'picture' }))
                                }
                                className={`flex-1 rounded-md py-1 transition-colors ${
                                  activePreviewMode === 'picture'
                                    ? 'bg-white text-[#065F46] shadow-xs'
                                    : 'text-[#57534E]'
                                }`}
                              >
                                Curtain Type Picture
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewModeByWindow((prev) => ({ ...prev, [win.id]: 'diagram' }))
                                }
                                className={`flex-1 rounded-md py-1 transition-colors ${
                                  activePreviewMode === 'diagram'
                                    ? 'bg-white text-[#065F46] shadow-xs'
                                    : 'text-[#57534E]'
                                }`}
                              >
                                Dimension Diagram
                              </button>
                            </div>
                          )}

                          {activePreviewMode === 'picture' && defaultCurtainImg ? (
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: defaultCurtainImg, title: win.curtainType })}
                              className="block w-full overflow-hidden rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] text-left"
                              title="Click to enlarge default curtain picture"
                            >
                              <img
                                src={defaultCurtainImg}
                                alt={win.curtainType}
                                className="h-36 w-full object-cover"
                              />
                              <div className="border-t border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] text-[#57534E] truncate">
                                Default: {win.curtainType}
                              </div>
                            </button>
                          ) : (
                            <WindowDiagramSVG win={win} />
                          )}
                        </div>

                        <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 text-xs space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="font-semibold text-[#1C1917]">Auto Pipe &amp; Materials</p>
                            <span className="font-mono font-semibold text-[#065F46] tabular-nums">
                              Pipe: {livePipe.pipeIn} in ({livePipe.pipeFt} ft)
                            </span>
                          </div>
                          <p className="text-[11px] text-[#57534E] font-mono tabular-nums">
                            {livePipe.widthIn} in {isWallOrGlass ? 'end-to-end' : 'width'} +{' '}
                            {livePipe.extraIn} in extra = {livePipe.pipeIn} in
                          </p>

                          {!win.liveCalculation?.configured ? (
                            <div className="flex items-start gap-2 border-t border-[#E4DFD5] pt-2 text-amber-900">
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                              <div>
                                <p className="font-medium">Needs Management Input</p>
                                <p className="mt-0.5 text-[11px] text-amber-800">
                                  {win.liveCalculation?.message}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1 border-t border-[#E4DFD5] pt-2">
                              {win.liveCalculation.materials.map((m, idx) => (
                                <div
                                  key={`${m.category}-${idx}`}
                                  className="flex items-center justify-between text-[#57534E]"
                                >
                                  <span className="truncate pr-2">{m.itemName}</span>
                                  <span className="font-mono font-semibold text-[#1C1917] tabular-nums">
                                    {m.qty} {m.unit}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right: Measurement Inputs */}
                      <div className="lg:col-span-8 space-y-4 text-xs">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="sm:col-span-2">
                            <label className="block font-medium text-[#1C1917]">Curtain Type</label>
                            <select
                              value={win.curtainType}
                              onChange={(e) => handleFieldChange(win.id, 'curtainType', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            >
                              {CURTAIN_TYPES.map((ct) => (
                                <option key={ct} value={ct}>
                                  {ct}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">Unit</label>
                            <select
                              value={win.unit}
                              onChange={(e) => handleFieldChange(win.id, 'unit', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            >
                              <option value="inches">Inches</option>
                              <option value="cm">Centimetres</option>
                              <option value="feet">Feet</option>
                            </select>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block font-medium text-[#1C1917]">
                              Mount / Wall Ends Option
                            </label>
                            <select
                              value={win.mountType || 'window'}
                              onChange={(e) => handleFieldChange(win.id, 'mountType', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            >
                              {MOUNT_TYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            {isWallOrGlass && (
                              <p className="mt-1 text-[11px] text-[#065F46]">
                                Ends terminate at walls — measure exact end-to-end partition span.
                              </p>
                            )}
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">Window Code</label>
                            <input
                              type="text"
                              value={win.windowCode}
                              onChange={(e) => handleFieldChange(win.id, 'windowCode', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">
                              {isWallOrGlass ? 'End-to-End Width' : 'Window Width / Length'}
                            </label>
                            <input
                              type="number"
                              step="0.1"
                              value={win.width}
                              onChange={(e) => handleFieldChange(win.id, 'width', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">Height</label>
                            <input
                              type="number"
                              step="0.1"
                              value={win.height}
                              onChange={(e) => handleFieldChange(win.id, 'height', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">
                              Extra Pipe Allowance (in)
                            </label>
                            <div className="mt-1 flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={win.pipeExtraInches ?? 10}
                                onChange={(e) =>
                                  handleFieldChange(win.id, 'pipeExtraInches', e.target.value)
                                }
                                className="w-20 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                              />
                              <div className="flex flex-wrap gap-1">
                                {[10, 5, 0].map((preset) => (
                                  <button
                                    key={preset}
                                    type="button"
                                    onClick={() =>
                                      handleFieldChange(win.id, 'pipeExtraInches', preset)
                                    }
                                    className={`rounded border px-2 py-1 font-mono text-[11px] font-medium ${
                                      Number(win.pipeExtraInches) === preset
                                        ? 'border-[#065F46] bg-[#065F46] text-white'
                                        : 'border-[#E4DFD5] bg-[#FAF8F4] text-[#1C1917] hover:bg-[#F2EFE9]'
                                    }`}
                                  >
                                    +{preset}&quot;
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Hardware Row */}
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <div className="flex items-center justify-between">
                              <label className="font-medium text-[#1C1917]">Bracket Type</label>
                              <button
                                type="button"
                                onClick={() => setShowBracketAdd((v) => !v)}
                                className="text-[11px] font-medium text-[#065F46] hover:underline"
                              >
                                + New Type
                              </button>
                            </div>
                            <select
                              value={win.bracketType || ''}
                              onChange={(e) => handleFieldChange(win.id, 'bracketType', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            >
                              <option value="">Standard Bracket</option>
                              {bracketTypes.map((bt) => (
                                <option key={bt.id} value={bt.name}>
                                  {bt.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">No. of Brackets</label>
                            <input
                              type="number"
                              min={0}
                              value={win.bracketQty}
                              onChange={(e) => handleFieldChange(win.id, 'bracketQty', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">Belt Required</label>
                            <select
                              value={win.beltRequired ? 'yes' : 'no'}
                              onChange={(e) =>
                                handleFieldChange(win.id, 'beltRequired', e.target.value === 'yes')
                              }
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            >
                              <option value="no">No</option>
                              <option value="yes">Yes</option>
                            </select>
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">Side Hook Qty</label>
                            <input
                              type="number"
                              min={0}
                              value={win.sideHookQty}
                              onChange={(e) => handleFieldChange(win.id, 'sideHookQty', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">End Cap Type</label>
                            <input
                              type="text"
                              value={win.endCapType || ''}
                              onChange={(e) => handleFieldChange(win.id, 'endCapType', e.target.value)}
                              placeholder={isWallOrGlass ? 'Wall Socket / Flange' : 'e.g. Ball / Finial'}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                            />
                          </div>

                          <div>
                            <label className="block font-medium text-[#1C1917]">End Cap Qty</label>
                            <input
                              type="number"
                              min={0}
                              value={win.endCapQty}
                              onChange={(e) => handleFieldChange(win.id, 'endCapQty', e.target.value)}
                              className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                            />
                          </div>
                        </div>

                        {/* Cloth Selection: Double Curtain => ONLY Front & Back Cloth; Single => Cloth 1, 2, 3 */}
                        <div className="border-t border-[#E4DFD5] pt-3 space-y-2.5">
                          <p className="text-xs font-semibold text-[#57534E]">
                            {isDoubleCurtain
                              ? 'Double Curtain Cloths (Front & Back Only)'
                              : 'Curtain Cloth Selection (Name or Picture)'}
                          </p>
                          {isDoubleCurtain ? (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <ClothFieldWithPicture
                                label="Front Curtain Cloth"
                                textValue={win.frontCloth}
                                imageValue={win.frontClothImageUrl}
                                onTextChange={(val) => handleFieldChange(win.id, 'frontCloth', val)}
                                onImageChange={(val) =>
                                  handleFieldChange(win.id, 'frontClothImageUrl', val)
                                }
                                onPreviewImage={(src, title) => setLightbox({ src, title })}
                              />
                              <ClothFieldWithPicture
                                label="Back Curtain Cloth"
                                textValue={win.backCloth}
                                imageValue={win.backClothImageUrl}
                                onTextChange={(val) => handleFieldChange(win.id, 'backCloth', val)}
                                onImageChange={(val) =>
                                  handleFieldChange(win.id, 'backClothImageUrl', val)
                                }
                                onPreviewImage={(src, title) => setLightbox({ src, title })}
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                              <ClothFieldWithPicture
                                label="Cloth 1"
                                textValue={win.cloth1}
                                imageValue={win.cloth1ImageUrl}
                                onTextChange={(val) => handleFieldChange(win.id, 'cloth1', val)}
                                onImageChange={(val) =>
                                  handleFieldChange(win.id, 'cloth1ImageUrl', val)
                                }
                                onPreviewImage={(src, title) => setLightbox({ src, title })}
                              />
                              <ClothFieldWithPicture
                                label="Cloth 2"
                                textValue={win.cloth2}
                                imageValue={win.cloth2ImageUrl}
                                onTextChange={(val) => handleFieldChange(win.id, 'cloth2', val)}
                                onImageChange={(val) =>
                                  handleFieldChange(win.id, 'cloth2ImageUrl', val)
                                }
                                onPreviewImage={(src, title) => setLightbox({ src, title })}
                              />
                              <ClothFieldWithPicture
                                label="Cloth 3"
                                textValue={win.cloth3}
                                imageValue={win.cloth3ImageUrl}
                                onTextChange={(val) => handleFieldChange(win.id, 'cloth3', val)}
                                onImageChange={(val) =>
                                  handleFieldChange(win.id, 'cloth3ImageUrl', val)
                                }
                                onPreviewImage={(src, title) => setLightbox({ src, title })}
                              />
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="block font-medium text-[#1C1917]">Additional Notes</label>
                          <input
                            type="text"
                            value={win.notes || ''}
                            onChange={(e) => handleFieldChange(win.id, 'notes', e.target.value)}
                            placeholder="Pelmet clearance, arch detail, wall-to-wall partition details..."
                            className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                          />
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Add Bracket Type Bar */}
          {showBracketAdd && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E4DFD5] bg-white p-4">
              <input
                type="text"
                value={newBracketName}
                onChange={(e) => setNewBracketName(e.target.value)}
                placeholder="Enter custom bracket type (e.g. Heavy L-Bracket)"
                className="flex-1 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => void handleAddBracketType()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white"
              >
                <Check className="h-4 w-4" />
                <span>Save Bracket Type</span>
              </button>
            </div>
          )}

          {/* Per-Room & Total Order Material Summary + Advance Payment */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="lg:col-span-7 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <h3 className="font-display text-base font-semibold text-[#1C1917] border-b border-[#E4DFD5] pb-3">
                Order Material Summary (Per Room &amp; Total)
              </h3>
              {!summary || summary.totalWindows === 0 ? (
                <p className="text-sm text-[#57534E]">No measurements entered yet.</p>
              ) : (
                <div className="space-y-4 text-sm">
                  {summary.byRoom.map((room) => (
                    <div
                      key={room.roomCategory}
                      className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5"
                    >
                      <div className="flex items-center justify-between font-medium text-[#1C1917]">
                        <span>
                          {room.roomCategory} ({room.windowCount} windows)
                        </span>
                        <span className="font-mono text-xs">
                          Cloth: {room.totalClothMetres} m · Pipe: {room.totalPipeFeet} ft
                        </span>
                      </div>
                    </div>
                  ))}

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
            </section>

            {/* Order-Level Advance Payment */}
            <section className="lg:col-span-5 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-[#065F46]" />
                  <h3 className="font-display text-base font-semibold text-[#1C1917]">
                    Advance Payment
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold text-[#065F46]">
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
                      <span className="font-mono font-semibold">₹{p.amountInr}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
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
                    {w.windowCode} · {w.roomCategory} ({w.width} × {w.height} {w.unit} · {w.curtainType})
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
                  { key: 'copyHardware', label: 'Brackets, Belt, Side Hooks & End Caps' },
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
                              {w.width} × {w.height} {w.unit} · {clothSummary}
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
              Delete Window Card?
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
    </div>
  );
};
