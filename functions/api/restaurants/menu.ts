import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse, jsonResponse } from '../_lib/http.ts';
import { lookupRestaurantMenu } from '../_lib/menuLookup.ts';
import { UNPLACED_RESTAURANT_ID, type RestaurantRow } from '../_lib/records.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const url = new URL(request.url);
  const restaurantId = url.searchParams.get('restaurantId')?.trim() || null;
  let name = url.searchParams.get('name')?.trim() || '';
  let area = url.searchParams.get('area')?.trim() || null;
  let externalPlaceId = url.searchParams.get('externalPlaceId')?.trim() || null;
  const latRaw = url.searchParams.get('lat');
  const lngRaw = url.searchParams.get('lng');
  let lat = latRaw !== null && latRaw !== '' ? Number(latRaw) : null;
  let lng = lngRaw !== null && lngRaw !== '' ? Number(lngRaw) : null;

  if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
    return errorResponse('Valid lat parameter is required', 422);
  }
  if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
    return errorResponse('Valid lng parameter is required', 422);
  }

  if (restaurantId && restaurantId !== UNPLACED_RESTAURANT_ID) {
    const row = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?')
      .bind(restaurantId)
      .first<RestaurantRow>();
    if (row) {
      if (!name) name = row.name;
      if (!area) area = row.area;
      if (lat === null && row.lat !== null) lat = row.lat;
      if (lng === null && row.lng !== null) lng = row.lng;
      if (!externalPlaceId && row.external_place_id) externalPlaceId = row.external_place_id;
    }
  }

  if (!name || name.length > 120) {
    return errorResponse('Restaurant name is required', 422);
  }

  const result = await lookupRestaurantMenu(env, {
    restaurantId: restaurantId && restaurantId !== UNPLACED_RESTAURANT_ID ? restaurantId : null,
    name,
    area,
    lat,
    lng,
    externalPlaceId,
  });

  return jsonResponse(result);
};
