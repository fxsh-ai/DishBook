import { z } from 'zod';
import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { deleteExternalRating, readExternalRating } from '../_lib/externalRatings.ts';
import { normalizeRestaurantName } from '../_lib/geo.ts';
import { errorResponse, jsonResponse, readJsonBody, verifySameOrigin } from '../_lib/http.ts';
import { deletePhotosForRestaurant } from '../_lib/photoStore.ts';
import { applyUnratedMask, clearUnratedForRestaurant, readUnratedDishIds } from '../_lib/unratedStore.ts';
import {
  attachDishesToRestaurant,
  mapRestaurantRow,
  type DishRow,
  type RestaurantRow,
} from '../_lib/records.ts';

const patchRestaurantSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  area: z.string().trim().min(1).max(80).optional(),
  address: z.string().trim().max(240).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
});

function getParamId(params: Record<string, string | string[] | undefined>): string | null {
  const raw = params.id;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  return raw.trim();
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Restaurant ID is required', 400);

  const row = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?').bind(id).first<RestaurantRow>();
  if (!row) return errorResponse('Restaurant not found', 404);

  const [dishRes, extRating, unratedIds] = await Promise.all([
    env.DB.prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, eaten_at DESC')
      .bind(id)
      .all<DishRow>(),
    readExternalRating(env, id),
    readUnratedDishIds(env),
  ]);

  const dishes = applyUnratedMask(dishRes.results ?? [], unratedIds);
  return jsonResponse({ restaurant: attachDishesToRestaurant(row, dishes, extRating) });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Restaurant ID is required', 400);

  const existing = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?')
    .bind(id)
    .first<RestaurantRow>();
  if (!existing) return errorResponse('Restaurant not found', 404);

  const parsed = await readJsonBody(request, patchRestaurantSchema);
  if (!parsed.ok) return parsed.response;

  const nextName = parsed.data.name ?? existing.name;
  const nextNormalized = normalizeRestaurantName(nextName);
  const nameChanged = nextNormalized !== existing.normalized_name;
  const nextArea = parsed.data.area ?? existing.area;
  const nextAddress = parsed.data.address !== undefined ? parsed.data.address || null : existing.address;
  const nextLat = parsed.data.lat !== undefined ? parsed.data.lat : existing.lat;
  const nextLng = parsed.data.lng !== undefined ? parsed.data.lng : existing.lng;
  const nextExternalPlaceId = nameChanged ? null : existing.external_place_id;
  const now = Date.now();

  await env.DB.prepare(
    `UPDATE restaurants
     SET name = ?, normalized_name = ?, area = ?, address = ?, lat = ?, lng = ?, external_place_id = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(nextName, nextNormalized, nextArea, nextAddress, nextLat, nextLng, nextExternalPlaceId, now, id)
    .run();

  if (nameChanged) {
    await deleteExternalRating(env, id);
    try {
      await env.DB.prepare('DELETE FROM restaurant_menus WHERE cache_key = ?').bind(`id:${id}`).run();
    } catch (err) {
      if (!(err instanceof Error && /no such table/i.test(err.message))) throw err;
    }
  }

  const updated: RestaurantRow = {
    ...existing,
    name: nextName,
    normalized_name: nextNormalized,
    area: nextArea,
    address: nextAddress,
    lat: nextLat,
    lng: nextLng,
    external_place_id: nextExternalPlaceId,
    updated_at: now,
  };

  const extRating = nameChanged ? null : await readExternalRating(env, id);
  return jsonResponse({ restaurant: mapRestaurantRow(updated, extRating) });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Restaurant ID is required', 400);

  const existing = await env.DB.prepare('SELECT id FROM restaurants WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return errorResponse('Restaurant not found', 404);

  await deletePhotosForRestaurant(env, id);
  await clearUnratedForRestaurant(env, id);
  await deleteExternalRating(env, id);
  await env.DB.prepare('DELETE FROM dishes WHERE restaurant_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM restaurants WHERE id = ?').bind(id).run();

  return jsonResponse({ deleted: true, id });
};
