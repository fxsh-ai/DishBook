import type { CreateDishPayload, UpdateDishPayload } from './api';
import type { RestaurantWithDishes } from './types';

const DB_NAME = 'dishbook-offline-v1';
const DB_VERSION = 1;
const KV_STORE = 'kv';
const OUTBOX_STORE = 'outbox';

export type OutboxItem =
  | {
      id: string;
      type: 'createDish';
      createdAt: number;
      tempDishId: string;
      tempRestaurantId: string | null;
      payload: Omit<CreateDishPayload, 'photo'>;
      photoBlob: Blob | null;
      hasPhoto: boolean;
      placeName: string;
    }
  | {
      id: string;
      type: 'updateDish';
      createdAt: number;
      dishId: string;
      restaurantId: string;
      tempTargetRestaurantId?: string | null;
      payload: Omit<UpdateDishPayload, 'photo'>;
      photoBlob: Blob | null;
    }
  | {
      id: string;
      type: 'deleteDish';
      createdAt: number;
      dishId: string;
      restaurantId: string;
    }
  | {
      id: string;
      type: 'updateRestaurant';
      createdAt: number;
      restaurantId: string;
      payload: { name?: string; area?: string; address?: string | null };
    }
  | {
      id: string;
      type: 'deleteRestaurant';
      createdAt: number;
      restaurantId: string;
    };

export interface DishGeoHint {
  lat: number;
  lng: number;
}

const GEO_HINTS_KEY = 'dishGeoHints';
const ID_REMAPS_KEY = 'idRemaps';
const MAX_ID_REMAPS = 200;

type StoredOutboxItem =
  | (Omit<Extract<OutboxItem, { type: 'createDish' }>, 'photoBlob'> & {
      photoBlob?: Blob | null;
      photoBytes?: ArrayBuffer | null;
      photoMime?: string | null;
    })
  | (Omit<Extract<OutboxItem, { type: 'updateDish' }>, 'photoBlob'> & {
      photoBlob?: Blob | null;
      photoBytes?: ArrayBuffer | null;
      photoMime?: string | null;
    })
  | Exclude<OutboxItem, { type: 'createDish' | 'updateDish' }>;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      globalThis.clearTimeout(timer);
      if (!db) dbPromise = null;
      resolve(db);
    };
    const timer = globalThis.setTimeout(() => finish(null), 4000);
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KV_STORE)) {
          db.createObjectStore(KV_STORE);
        }
        if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
          db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  return dbPromise;
}

function txRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(KV_STORE, 'readonly');
    const val = await txRequest<T | undefined>(tx.objectStore(KV_STORE).get(key));
    return val === undefined ? null : val;
  } catch {
    return null;
  }
}

async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(KV_STORE, 'readwrite');
    await txRequest(tx.objectStore(KV_STORE).put(value, key));
  } catch {
    // Ignore storage quota or private-mode errors gracefully.
  }
}

export async function loadCachedRestaurants(): Promise<RestaurantWithDishes[] | null> {
  return kvGet<RestaurantWithDishes[]>('restaurants');
}

export async function saveCachedRestaurants(restaurants: RestaurantWithDishes[]): Promise<void> {
  // Never persist ephemeral blob: URLs in the cached snapshot; pending photos are rehydrated from outbox blobs.
  const sanitized = restaurants.map((r) => ({
    ...r,
    dishes: r.dishes.map((d) => ({
      ...d,
      photoUrl: d.photoUrl?.startsWith('blob:') ? null : d.photoUrl,
    })),
  }));
  await kvSet('restaurants', sanitized);
  await kvSet('lastSyncedAt', Date.now());
}

export async function loadCachedAuth(): Promise<boolean> {
  const val = await kvGet<boolean>('authenticated');
  if (val !== null) return val;
  try {
    return window.localStorage.getItem('dishbook.auth.cached') === '1';
  } catch {
    return false;
  }
}

export async function saveCachedAuth(authenticated: boolean): Promise<void> {
  await kvSet('authenticated', authenticated);
  try {
    if (authenticated) window.localStorage.setItem('dishbook.auth.cached', '1');
    else window.localStorage.removeItem('dishbook.auth.cached');
  } catch {
    // Ignore storage errors.
  }
}

async function serializeOutboxItem(item: OutboxItem): Promise<StoredOutboxItem> {
  if (item.type !== 'createDish' && item.type !== 'updateDish') {
    return item;
  }
  const { photoBlob, ...rest } = item;
  if (!photoBlob) {
    return { ...rest, photoBytes: null, photoMime: null };
  }
  try {
    // Store raw ArrayBuffer + MIME instead of Blob so mobile WebKit/iOS Safari IndexedDB never fails on Blob cloning.
    const photoBytes = await photoBlob.arrayBuffer();
    return { ...rest, photoBytes, photoMime: photoBlob.type || 'image/jpeg' };
  } catch {
    return { ...rest, photoBlob };
  }
}

function deserializeOutboxItem(stored: StoredOutboxItem): OutboxItem {
  if (stored.type !== 'createDish' && stored.type !== 'updateDish') {
    return stored as OutboxItem;
  }
  let photoBlob: Blob | null = null;
  if (stored.photoBytes instanceof ArrayBuffer && stored.photoBytes.byteLength > 0) {
    photoBlob = new Blob([stored.photoBytes], { type: stored.photoMime || 'image/jpeg' });
  } else if (stored.photoBlob instanceof Blob) {
    photoBlob = stored.photoBlob;
  }
  if (stored.type === 'createDish') {
    return {
      id: stored.id,
      type: 'createDish',
      createdAt: stored.createdAt,
      tempDishId: stored.tempDishId,
      tempRestaurantId: stored.tempRestaurantId,
      payload: stored.payload,
      photoBlob,
      hasPhoto: stored.hasPhoto,
      placeName: stored.placeName,
    };
  }
  return {
    id: stored.id,
    type: 'updateDish',
    createdAt: stored.createdAt,
    dishId: stored.dishId,
    restaurantId: stored.restaurantId,
    tempTargetRestaurantId: stored.tempTargetRestaurantId,
    payload: stored.payload,
    photoBlob,
  };
}

export async function loadOutbox(): Promise<OutboxItem[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(OUTBOX_STORE, 'readonly');
    const items = await txRequest<StoredOutboxItem[]>(tx.objectStore(OUTBOX_STORE).getAll());
    return (items ?? []).map(deserializeOutboxItem).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function putOutboxItem(item: OutboxItem): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const stored = await serializeOutboxItem(item);
    const tx = db.transaction(OUTBOX_STORE, 'readwrite');
    await txRequest(tx.objectStore(OUTBOX_STORE).put(stored));
  } catch {
    // Ignore storage errors.
  }
}

export async function removeOutboxItem(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(OUTBOX_STORE, 'readwrite');
    await txRequest(tx.objectStore(OUTBOX_STORE).delete(id));
  } catch {
    // Ignore storage errors.
  }
}

/** Rewrites any queued outbox item referencing an optimistic temp ID to its resolved server ID. */
export function rewriteOutboxItemIds(item: OutboxItem, oldId: string, newId: string): OutboxItem {
  if (!oldId || !newId || oldId === newId) return item;
  if (item.type === 'createDish') {
    const matchesRest = item.payload.restaurantId === oldId || item.tempRestaurantId === oldId;
    if (!matchesRest) return item;
    return {
      ...item,
      tempRestaurantId: item.tempRestaurantId === oldId ? null : item.tempRestaurantId,
      payload: {
        ...item.payload,
        restaurantId: item.payload.restaurantId === oldId ? newId : item.payload.restaurantId,
        restaurantName: item.payload.restaurantId === oldId ? undefined : item.payload.restaurantName,
      },
    };
  }
  if (item.type === 'updateDish') {
    const dishChanged = item.dishId === oldId;
    const restChanged = item.restaurantId === oldId;
    const targetChanged = item.payload.restaurantId === oldId || item.tempTargetRestaurantId === oldId;
    if (!dishChanged && !restChanged && !targetChanged) return item;
    return {
      ...item,
      dishId: dishChanged ? newId : item.dishId,
      restaurantId: restChanged ? newId : item.restaurantId,
      tempTargetRestaurantId: item.tempTargetRestaurantId === oldId ? null : item.tempTargetRestaurantId,
      payload: targetChanged
        ? {
            ...item.payload,
            restaurantId: newId,
            restaurantName: undefined,
            restaurantArea: undefined,
            restaurantAddress: undefined,
            lat: undefined,
            lng: undefined,
            externalPlaceId: undefined,
          }
        : item.payload,
    };
  }
  if (item.type === 'deleteDish') {
    if (item.dishId !== oldId && item.restaurantId !== oldId) return item;
    return {
      ...item,
      dishId: item.dishId === oldId ? newId : item.dishId,
      restaurantId: item.restaurantId === oldId ? newId : item.restaurantId,
    };
  }
  if (item.type === 'updateRestaurant' || item.type === 'deleteRestaurant') {
    if (item.restaurantId !== oldId) return item;
    return { ...item, restaurantId: newId };
  }
  return item;
}

export async function rewriteStoredOutboxIds(oldId: string, newId: string): Promise<void> {
  await rewriteStoredOutboxIdsBatch([[oldId, newId]]);
}

export async function rewriteStoredOutboxIdsBatch(entries: ReadonlyArray<readonly [string, string]>): Promise<void> {
  const valid = entries.filter(([oldId, newId]) => Boolean(oldId && newId && oldId !== newId));
  if (valid.length === 0) return;
  const items = await loadOutbox();
  for (const item of items) {
    let rewritten = item;
    for (const [oldId, newId] of valid) {
      rewritten = rewriteOutboxItemIds(rewritten, oldId, newId);
    }
    if (rewritten !== item) {
      await putOutboxItem(rewritten);
    }
  }
}

function readLocalIdRemaps(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(`dishbook.${ID_REMAPS_KEY}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeLocalIdRemaps(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(`dishbook.${ID_REMAPS_KEY}`, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export async function loadIdRemaps(): Promise<Record<string, string>> {
  const stored = await kvGet<Record<string, string>>(ID_REMAPS_KEY);
  return { ...readLocalIdRemaps(), ...(stored ?? {}) };
}

export async function saveIdRemaps(entries: ReadonlyArray<readonly [string, string]>): Promise<void> {
  const valid = entries.filter(([oldId, newId]) => Boolean(oldId && newId && oldId !== newId));
  if (valid.length === 0) return;
  const current = await loadIdRemaps();
  const next: Record<string, string> = { ...current };
  for (const [oldId, newId] of valid) {
    next[oldId] = newId;
  }
  const keys = Object.keys(next);
  if (keys.length > MAX_ID_REMAPS) {
    for (const k of keys.slice(0, keys.length - MAX_ID_REMAPS)) {
      delete next[k];
    }
  }
  writeLocalIdRemaps(next);
  await kvSet(ID_REMAPS_KEY, next);
}

export async function saveIdRemap(oldId: string, newId: string): Promise<void> {
  await saveIdRemaps([[oldId, newId]]);
}

function readLocalGeoHints(): Record<string, DishGeoHint> {
  try {
    const raw = window.localStorage.getItem(`dishbook.${GEO_HINTS_KEY}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, DishGeoHint>) : {};
  } catch {
    return {};
  }
}

function writeLocalGeoHints(map: Record<string, DishGeoHint>): void {
  try {
    window.localStorage.setItem(`dishbook.${GEO_HINTS_KEY}`, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export async function saveDishGeoHint(dishId: string, coords: DishGeoHint): Promise<void> {
  const current = (await kvGet<Record<string, DishGeoHint>>(GEO_HINTS_KEY)) ?? readLocalGeoHints();
  const next = { ...current, [dishId]: coords };
  writeLocalGeoHints(next);
  await kvSet(GEO_HINTS_KEY, next);
}

export async function loadDishGeoHint(dishId: string): Promise<DishGeoHint | null> {
  const map = (await kvGet<Record<string, DishGeoHint>>(GEO_HINTS_KEY)) ?? readLocalGeoHints();
  return map[dishId] ?? null;
}

export async function remapDishGeoHint(oldDishId: string, newDishId: string): Promise<void> {
  if (oldDishId === newDishId) return;
  const current = (await kvGet<Record<string, DishGeoHint>>(GEO_HINTS_KEY)) ?? readLocalGeoHints();
  const hint = current[oldDishId];
  if (!hint) return;
  const next = { ...current, [newDishId]: hint };
  delete next[oldDishId];
  writeLocalGeoHints(next);
  await kvSet(GEO_HINTS_KEY, next);
}

export async function removeDishGeoHint(dishId: string): Promise<void> {
  const current = (await kvGet<Record<string, DishGeoHint>>(GEO_HINTS_KEY)) ?? readLocalGeoHints();
  if (!(dishId in current)) return;
  const next = { ...current };
  delete next[dishId];
  writeLocalGeoHints(next);
  await kvSet(GEO_HINTS_KEY, next);
}


