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

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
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

export async function loadOutbox(): Promise<OutboxItem[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(OUTBOX_STORE, 'readonly');
    const items = await txRequest<OutboxItem[]>(tx.objectStore(OUTBOX_STORE).getAll());
    return (items ?? []).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function putOutboxItem(item: OutboxItem): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(OUTBOX_STORE, 'readwrite');
    await txRequest(tx.objectStore(OUTBOX_STORE).put(item));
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

