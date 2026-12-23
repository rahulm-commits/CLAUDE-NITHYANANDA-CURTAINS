import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import {
  listQueuedMutations,
  removeQueuedMutation,
  syncQueuedMutations,
  type OfflineDraftMutation,
} from '../lib/offline-sync';

export const PWAInstallButton: React.FC<{ variant?: 'header' | 'card' }> = ({
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          variant === 'card'
            ? 'inline-flex items-center justify-center gap-2 rounded-lg border border-[#065F46] bg-[#065F46] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#047857] whitespace-nowrap shrink-0 min-h-[44px]'
            : 'inline-flex items-center gap-2 rounded-lg border border-[#065F46] bg-[#065F46] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#047857] whitespace-nowrap shrink-0 min-h-[40px]'
        }
      >
        <Download className="h-4 w-4" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#E4DFD5] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:bg-[#F2EFE9] whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Smartphone className="h-4 w-4 text-[#065F46]" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <h3 className="text-base font-semibold text-[#1C1917]">
                  Install Nithyananda Curtains
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="rounded-lg p-1 text-[#57534E] hover:bg-[#F2EFE9]"
                  aria-label="Close instructions"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-[#57534E]">
                <li>1. Tap the Share button in Safari at the bottom of your screen.</li>
                <li>2. Scroll down and tap Add to Home Screen.</li>
                <li>3. Tap Add to launch Nithyananda Curtains like a native app.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#065F46] py-2.5 text-sm font-medium text-white hover:bg-[#047857] min-h-[44px]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const ConnectivityIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { employee, getAuthHeaders } = useAuth();
  const [queue, setQueue] = useState<OfflineDraftMutation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState<string | null>(null);

  const refreshQueue = useCallback(async () => {
    const items = await listQueuedMutations();
    setQueue(items);
  }, []);

  const runSync = useCallback(async () => {
    if (!employee || !navigator.onLine) return;
    const current = await listQueuedMutations();
    if (current.length === 0) return;

    setSyncing(true);
    try {
      const res = await syncQueuedMutations(getAuthHeaders);
      await refreshQueue();
      if (res.synced > 0) {
        setLastSyncNote(`Synchronised ${res.synced} offline change(s).`);
        setTimeout(() => setLastSyncNote(null), 5000);
      }
      if (res.conflicts > 0 || res.failed > 0) {
        setShowQueue(true);
      }
    } finally {
      setSyncing(false);
    }
  }, [employee, getAuthHeaders, refreshQueue]);

  useEffect(() => {
    void refreshQueue();
    const handler = () => void refreshQueue();
    window.addEventListener('nc-offline-queue-changed', handler);
    return () => window.removeEventListener('nc-offline-queue-changed', handler);
  }, [refreshQueue]);

  useEffect(() => {
    if (isOnline && employee) {
      void runSync();
    }
  }, [employee, isOnline, runSync]);

  if (isOnline && queue.length === 0 && !syncing && !lastSyncNote) {
    return null;
  }

  return (
    <>
      <div className="fixed bottom-16 left-4 z-40 flex items-center gap-2 lg:bottom-4">
        {!isOnline ? (
          <button
            type="button"
            onClick={() => setShowQueue(true)}
            className="flex items-center gap-2 rounded-lg border border-amber-700/30 bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>
              Offline{queue.length > 0 ? ` · ${queue.length} queued` : ''}
            </span>
          </button>
        ) : syncing ? (
          <div className="flex items-center gap-2 rounded-lg bg-[#065F46] px-3.5 py-2 text-xs font-medium text-white shadow-lg">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            <span>Synchronising offline changes...</span>
          </div>
        ) : queue.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowQueue(true)}
            className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 shadow-lg"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            <span>{queue.length} offline item(s) need attention</span>
          </button>
        ) : lastSyncNote ? (
          <div className="flex items-center gap-2 rounded-lg bg-[#065F46] px-3.5 py-2 text-xs font-medium text-white shadow-lg">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{lastSyncNote}</span>
          </div>
        ) : null}
      </div>

      {showQueue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
              <div className="flex items-center gap-2">
                {isOnline ? (
                  <Wifi className="h-4 w-4 text-[#065F46]" />
                ) : (
                  <WifiOff className="h-4 w-4 text-amber-600" />
                )}
                <h3 className="font-display text-base font-bold text-[#1C1917]">
                  Offline Sync Queue ({queue.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowQueue(false)}
                className="rounded-lg p-1 text-[#57534E] hover:bg-[#F2EFE9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {queue.length === 0 ? (
              <p className="text-sm text-[#57534E]">All offline changes are synchronised.</p>
            ) : (
              <div className="max-h-72 space-y-2.5 overflow-y-auto text-xs">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1C1917]">{item.label}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeQueuedMutation(item.id);
                          await refreshQueue();
                        }}
                        className="text-red-700 hover:underline inline-flex items-center gap-1"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Discard</span>
                      </button>
                    </div>
                    <p className="text-[#57534E]">
                      Status: <span className="font-medium capitalize">{item.status}</span> ·{' '}
                      {new Date(item.createdAt).toLocaleTimeString()}
                    </p>
                    {item.errorMessage && (
                      <p className="text-red-700 font-medium">{item.errorMessage}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-[#E4DFD5] pt-3">
              <button
                type="button"
                onClick={() => setShowQueue(false)}
                className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-xs font-medium"
              >
                Close
              </button>
              {isOnline && queue.length > 0 && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void runSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white hover:bg-[#047857]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Retry Sync Now</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
