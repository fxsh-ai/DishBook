import type { Dish, NearbyResponse, Restaurant, RestaurantsResponse } from './types';

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 25_000;
const UPLOAD_TIMEOUT_MS = 45_000;

async function requestJson<T>(url: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? globalThis.setTimeout(() => controller.abort(), timeoutMs) : null;

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller?.signal,
      ...init,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out. Check your connection and retry.', 408);
    }
    throw err;
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const msg =
      typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }

  return payload as T;
}

export function fetchSession(): Promise<{ authenticated: boolean; configured: boolean }> {
  return requestJson('/api/auth/session');
}

export function loginWithPasscode(passcode: string): Promise<{ authenticated: boolean }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
}

export function logoutFamily(): Promise<{ authenticated: boolean }> {
  return requestJson('/api/auth/logout', { method: 'POST' });
}

export function fetchRestaurants(): Promise<RestaurantsResponse> {
  return requestJson('/api/restaurants');
}

export function fetchNearby(params: { lat?: number | null; lng?: number | null; q?: string }): Promise<NearbyResponse> {
  const search = new URLSearchParams();
  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    search.set('lat', String(params.lat));
    search.set('lng', String(params.lng));
  }
  if (params.q && params.q.trim().length > 0) {
    search.set('q', params.q.trim());
  }
  return requestJson(`/api/nearby?${search.toString()}`);
}

export interface CreateDishPayload {
  restaurantId?: string;
  restaurantName?: string;
  restaurantArea?: string;
  restaurantAddress?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
  name: string;
  rating: number | null;
  notes?: string | null;
  loggedBy?: string | null;
  eatenAt?: number;
  photo?: Blob | null;
}

function photoFilename(blob: Blob): string {
  if (blob.type === 'image/webp') return 'dish.webp';
  if (blob.type === 'image/png') return 'dish.png';
  return 'dish.jpg';
}

export function createDish(payload: CreateDishPayload): Promise<{ dish: Dish; restaurant: Restaurant }> {
  const form = new FormData();
  if (payload.restaurantId) form.set('restaurantId', payload.restaurantId);
  if (payload.restaurantName) form.set('restaurantName', payload.restaurantName);
  if (payload.restaurantArea) form.set('restaurantArea', payload.restaurantArea);
  if (payload.restaurantAddress) form.set('restaurantAddress', payload.restaurantAddress);
  if (typeof payload.lat === 'number') form.set('lat', String(payload.lat));
  if (typeof payload.lng === 'number') form.set('lng', String(payload.lng));
  if (payload.externalPlaceId) form.set('externalPlaceId', payload.externalPlaceId);
  form.set('name', payload.name);
  if (payload.rating !== null) form.set('rating', String(payload.rating));
  if (payload.notes) form.set('notes', payload.notes);
  if (payload.loggedBy) form.set('loggedBy', payload.loggedBy);
  if (payload.eatenAt) form.set('eatenAt', String(payload.eatenAt));
  if (payload.photo) form.set('photo', payload.photo, photoFilename(payload.photo));

  return requestJson(
    '/api/dishes',
    {
      method: 'POST',
      body: form,
    },
    payload.photo ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS,
  );
}

export interface UpdateDishPayload {
  restaurantId?: string;
  restaurantName?: string;
  restaurantArea?: string;
  restaurantAddress?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
  name?: string;
  rating?: number | null;
  notes?: string | null;
  loggedBy?: string | null;
  photo?: Blob | null;
  removePhoto?: boolean;
}

export function updateDish(id: string, payload: UpdateDishPayload): Promise<{ dish: Dish; restaurant?: Restaurant }> {
  if (payload.photo) {
    const form = new FormData();
    if (payload.restaurantId !== undefined) form.set('restaurantId', payload.restaurantId);
    if (payload.restaurantName !== undefined) form.set('restaurantName', payload.restaurantName);
    if (payload.restaurantArea !== undefined) form.set('restaurantArea', payload.restaurantArea);
    if (payload.restaurantAddress !== undefined) form.set('restaurantAddress', payload.restaurantAddress ?? '');
    if (typeof payload.lat === 'number') form.set('lat', String(payload.lat));
    if (typeof payload.lng === 'number') form.set('lng', String(payload.lng));
    if (payload.externalPlaceId !== undefined) form.set('externalPlaceId', payload.externalPlaceId ?? '');
    if (payload.name !== undefined) form.set('name', payload.name);
    if (payload.rating !== undefined) form.set('rating', payload.rating === null ? '' : String(payload.rating));
    if (payload.notes !== undefined) form.set('notes', payload.notes ?? '');
    if (payload.loggedBy !== undefined) form.set('loggedBy', payload.loggedBy ?? '');
    form.set('photo', payload.photo, photoFilename(payload.photo));
    return requestJson(`/api/dishes/${encodeURIComponent(id)}`, { method: 'PATCH', body: form }, UPLOAD_TIMEOUT_MS);
  }

  return requestJson(`/api/dishes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function deleteDish(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson(`/api/dishes/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function updateRestaurant(
  id: string,
  payload: { name?: string; area?: string; address?: string | null },
): Promise<{ restaurant: Restaurant }> {
  return requestJson(`/api/restaurants/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function deleteRestaurant(id: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson(`/api/restaurants/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface EnrichedRestaurantPatch {
  id: string;
  area?: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  googleRating: number | null;
  googleReviewCount: number | null;
  googleUrl: string | null;
  yelpRating: number | null;
  yelpReviewCount: number | null;
  yelpUrl: string | null;
  replaceRatings?: boolean;
}

export function enrichRestaurantRatings(
  id: string,
  force = false,
): Promise<EnrichedRestaurantPatch & { googleConfigured: boolean; yelpConfigured: boolean }> {
  return requestJson(`/api/restaurants/${encodeURIComponent(id)}/ratings${force ? '?force=1' : ''}`, {
    method: 'POST',
  });
}

export function saveRestaurantRatings(
  id: string,
  payload: { googleRating?: number | null; yelpRating?: number | null },
): Promise<{ id: string; googleRating: number | null; yelpRating: number | null }> {
  return requestJson(`/api/restaurants/${encodeURIComponent(id)}/ratings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function enrichRestaurantsBatch(): Promise<{
  updated: EnrichedRestaurantPatch[];
  remaining: number;
  googleConfigured: boolean;
  yelpConfigured: boolean;
}> {
  return requestJson('/api/restaurants/enrich', { method: 'POST' });
}

export interface RestaurantMenuResponse {
  items: string[];
  source: 'menu' | 'cuisine' | 'none';
  cuisine?: string | null;
  menuUrl?: string | null;
}

export function fetchRestaurantMenu(params: {
  restaurantId?: string;
  name: string;
  area?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
}): Promise<RestaurantMenuResponse> {
  const search = new URLSearchParams();
  if (params.restaurantId) search.set('restaurantId', params.restaurantId);
  search.set('name', params.name.trim());
  if (params.area) search.set('area', params.area.trim());
  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    search.set('lat', String(params.lat));
    search.set('lng', String(params.lng));
  }
  if (params.externalPlaceId) search.set('externalPlaceId', params.externalPlaceId.trim());
  return requestJson(`/api/restaurants/menu?${search.toString()}`);
}

