import type { Env } from './env.ts';
import { mapExternalRatingRow, UNPLACED_RESTAURANT_ID, type ExternalRatingRow } from './externalRatings.ts';
import { normalizeRestaurantName } from './geo.ts';

export { UNPLACED_RESTAURANT_ID };

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  rating: number | null;
  notes: string | null;
  photo_key: string | null;
  photo_mime: string | null;
  logged_by: string | null;
  eaten_at: number;
  created_at: number;
  updated_at: number;
}

export interface RestaurantRow {
  id: string;
  name: string;
  normalized_name: string;
  area: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  external_place_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface DishDto {
  id: string;
  restaurantId: string;
  name: string;
  rating: number | null;
  notes: string | null;
  photoUrl: string | null;
  loggedBy: string | null;
  eatenAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface RestaurantDto {
  id: string;
  name: string;
  area: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  externalPlaceId: string | null;
  googleRating?: number | null;
  googleReviewCount?: number | null;
  googleUrl?: string | null;
  yelpRating?: number | null;
  yelpReviewCount?: number | null;
  yelpUrl?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RestaurantWithDishesDto extends RestaurantDto {
  dishCount: number;
  avgRating: number | null;
  topRating: number | null;
  lastEatenAt: number | null;
  dishes: DishDto[];
}

export function mapDishRow(row: DishRow): DishDto {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    rating: row.rating,
    notes: row.notes,
    photoUrl: row.photo_key ? `/api/photos/${encodeURIComponent(row.id)}?v=${row.updated_at}` : null,
    loggedBy: row.logged_by,
    eatenAt: row.eaten_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapRestaurantRow(row: RestaurantRow, ext?: ExternalRatingRow | null): RestaurantDto {
  const ratings = mapExternalRatingRow(ext);
  return {
    id: row.id,
    name: row.name,
    area: row.area,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    externalPlaceId: row.external_place_id,
    ...ratings,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function attachDishesToRestaurant(
  row: RestaurantRow,
  dishRows: DishRow[],
  ext?: ExternalRatingRow | null,
): RestaurantWithDishesDto {
  const dishes = dishRows.map(mapDishRow);
  const dishCount = dishes.length;
  let avgRating: number | null = null;
  let topRating: number | null = null;
  let lastEatenAt: number | null = null;

  if (dishCount > 0) {
    let sum = 0;
    let ratedCount = 0;
    for (const d of dishes) {
      if (d.rating !== null) {
        sum += d.rating;
        ratedCount += 1;
        if (topRating === null || d.rating > topRating) topRating = d.rating;
      }
      if (lastEatenAt === null || d.eatenAt > lastEatenAt) lastEatenAt = d.eatenAt;
    }
    if (ratedCount > 0) {
      avgRating = Math.round((sum / ratedCount) * 10) / 10;
    }
  }

  return {
    ...mapRestaurantRow(row, ext),
    dishCount,
    avgRating,
    topRating,
    lastEatenAt,
    dishes,
  };
}

export async function findOrCreateRestaurant(
  env: Env,
  input: {
    name: string;
    area: string;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
    externalPlaceId?: string | null;
  },
  now = Date.now(),
): Promise<{ restaurant: RestaurantRow; created: boolean }> {
  const cleanName = input.name.trim();
  const cleanArea = input.area.trim() || 'Other';
  const normalized = normalizeRestaurantName(cleanName);
  const extId = input.externalPlaceId?.trim() || null;

  if (extId) {
    const byExt = await env.DB.prepare('SELECT * FROM restaurants WHERE external_place_id = ? LIMIT 1')
      .bind(extId)
      .first<RestaurantRow>();
    if (byExt) return { restaurant: byExt, created: false };
  }

  const byNameAndArea = await env.DB.prepare(
    'SELECT * FROM restaurants WHERE normalized_name = ? AND LOWER(area) = LOWER(?) LIMIT 1',
  )
    .bind(normalized, cleanArea)
    .first<RestaurantRow>();
  if (byNameAndArea) return { restaurant: byNameAndArea, created: false };

  const id = crypto.randomUUID();
  const address = input.address?.trim() || null;
  const lat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null;
  const lng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null;

  await env.DB.prepare(
    `INSERT INTO restaurants (
      id, name, normalized_name, area, address, lat, lng, external_place_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, cleanName, normalized, cleanArea, address, lat, lng, extId, now, now)
    .run();

  const inserted: RestaurantRow = {
    id,
    name: cleanName,
    normalized_name: normalized,
    area: cleanArea,
    address,
    lat,
    lng,
    external_place_id: extId,
    created_at: now,
    updated_at: now,
  };
  return { restaurant: inserted, created: true };
}

export const UNPLACED_RESTAURANT_NAME = 'Needs a place';
export const UNPLACED_RESTAURANT_AREA = 'Unplaced';

export async function ensureUnplacedRestaurant(env: Env, now = Date.now()): Promise<RestaurantRow> {
  const existing = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?')
    .bind(UNPLACED_RESTAURANT_ID)
    .first<RestaurantRow>();
  if (existing) return existing;

  const normalized = normalizeRestaurantName(UNPLACED_RESTAURANT_NAME);
  await env.DB.prepare(
    `INSERT INTO restaurants (
      id, name, normalized_name, area, address, lat, lng, external_place_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      UNPLACED_RESTAURANT_ID,
      UNPLACED_RESTAURANT_NAME,
      normalized,
      UNPLACED_RESTAURANT_AREA,
      null,
      null,
      null,
      UNPLACED_RESTAURANT_ID,
      now,
      now,
    )
    .run();

  return {
    id: UNPLACED_RESTAURANT_ID,
    name: UNPLACED_RESTAURANT_NAME,
    normalized_name: normalized,
    area: UNPLACED_RESTAURANT_AREA,
    address: null,
    lat: null,
    lng: null,
    external_place_id: UNPLACED_RESTAURANT_ID,
    created_at: now,
    updated_at: now,
  };
}

