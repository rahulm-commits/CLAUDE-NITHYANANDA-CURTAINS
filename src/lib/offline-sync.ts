export type OfflineMutationType =
  | 'create_customer'
  | 'create_order'
  | 'add_sticky_note'
  | 'save_window_measurement'
  | 'update_task_status';

export interface OfflineDraftMutation {
  id: string; // clientMutationId UUID for server-side deduplication
  type: OfflineMutationType;
  label: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'PUT';
  payload: Record<string, unknown>;
  expectedUpdatedAt?: string;
  createdAt: string;
  status: 'pending' | 'syncing' | 'conflict' | 'failed';
  errorMessage?: string;
}

const DB_NAME = 'nithyananda_curtains_offline_v1';
const DB_VERSION = 1;
const CACHE_STORE = 'cached_records';
const QUEUE_STORE = 'sync_queue';

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        db.createObjectStore(CACHE_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed opening IndexedDB'));
  });
}

export async function cacheRecords<T>(key: string, data: T): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).put({
        key,
        data,
        cachedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Gracefully skip if browser restricts IndexedDB
  }
}

export async function getCachedRecords<T>(
  key: string
): Promise<{ data: T; cachedAt: string } | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const req = tx.objectStore(CACHE_STORE).get(key);
      req.onsuccess = () => {
        const res = req.result as { key: string; data: T; cachedAt: string } | undefined;
        resolve(res ? { data: res.data, cachedAt: res.cachedAt } : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listQueuedMutations(): Promise<OfflineDraftMutation[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result as OfflineDraftMutation[]) || [];
        rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function enqueueOfflineMutation(
  mutation: Omit<OfflineDraftMutation, 'id' | 'createdAt' | 'status'>
): Promise<OfflineDraftMutation> {
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `offline-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  const entry: OfflineDraftMutation = {
    ...mutation,
    id,
    createdAt: new Date().toISOString(),
    status: 'pending',
  };

  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  window.dispatchEvent(new CustomEvent('nc-offline-queue-changed'));
  return entry;
}

export async function removeQueuedMutation(id: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  window.dispatchEvent(new CustomEvent('nc-offline-queue-changed'));
}

async function updateQueuedMutation(entry: OfflineDraftMutation): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  window.dispatchEvent(new CustomEvent('nc-offline-queue-changed'));
}

export async function syncQueuedMutations(
  getAuthHeaders: () => Promise<Record<string, string>>
): Promise<{ synced: number; conflicts: number; failed: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, conflicts: 0, failed: 0 };
  }

  const queue = await listQueuedMutations();
  let synced = 0;
  let conflicts = 0;
  let failed = 0;

  for (const item of queue) {
    try {
      await updateQueuedMutation({ ...item, status: 'syncing', errorMessage: undefined });
      const headers = await getAuthHeaders();
      const res = await fetch(item.endpoint, {
        method: item.method,
        headers,
        body: JSON.stringify({
          ...item.payload,
          clientMutationId: item.id,
          expectedUpdatedAt: item.expectedUpdatedAt,
        }),
      });

      if (res.ok) {
        await removeQueuedMutation(item.id);
        synced += 1;
      } else if (res.status === 409) {
        const body = await res.json().catch(() => ({}));
        await updateQueuedMutation({
          ...item,
          status: 'conflict',
          errorMessage:
            body.error ||
            'Conflict detected: this record was updated on the server while you were offline.',
        });
        conflicts += 1;
      } else {
        const body = await res.json().catch(() => ({}));
        await updateQueuedMutation({
          ...item,
          status: 'failed',
          errorMessage: body.error || `Server returned ${res.status}`,
        });
        failed += 1;
      }
    } catch (err: unknown) {
      await updateQueuedMutation({
        ...item,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Network error during sync',
      });
      failed += 1;
    }
  }

  return { synced, conflicts, failed };
}
