import { requireFamilySession } from './_lib/auth.ts';
import type { Env } from './_lib/env.ts';
import {
  haversineMeters,
  lookupNearbyExternalPlaces,
  normalizeRestaurantName,
} from './_lib/geo.ts';
import { errorResponse, jsonResponse } from './_lib/http.ts';
import { mapRestaurantRow, type RestaurantRow } from './_lib/records.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const url = new URL(request.url);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return errorResponse('Valid lat and lng query parameters are required', 422);
  }

  const [loggedRows, external] = await Promise.all([
    env.DB.prepare('SELECT * FROM restaurants WHERE lat IS NOT NULL AND lng IS NOT NULL').all<RestaurantRow>(),
    lookupNearbyExternalPlaces(lat, lng, env),
  ]);

  const loggedNearby = (loggedRows.results ?? [])
    .map((r) => ({
      ...mapRestaurantRow(r),
      distanceMeters: haversineMeters(lat, lng, r.lat!, r.lng!),
    }))
    .filter((r) => r.distanceMeters <= 1200)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 8);

  const loggedNames = new Set(loggedNearby.map((r) => normalizeRestaurantName(r.name)));
  const loggedExtIds = new Set(loggedNearby.map((r) => r.externalPlaceId).filter(Boolean));

  const externalNearby = external.places.filter(
    (p) => !loggedExtIds.has(p.externalPlaceId) && !loggedNames.has(normalizeRestaurantName(p.name)),
  );

  return jsonResponse({
    currentArea: external.currentArea,
    loggedNearby,
    externalNearby,
    source: external.source,
  });
};
