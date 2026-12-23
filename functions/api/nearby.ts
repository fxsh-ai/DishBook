import { requireFamilySession } from './_lib/auth.ts';
import type { Env } from './_lib/env.ts';
import {
  haversineMeters,
  lookupNearbyExternalPlaces,
  normalizeRestaurantName,
  searchExternalPlacesByText,
} from './_lib/geo.ts';
import { errorResponse, jsonResponse } from './_lib/http.ts';
import { mapRestaurantRow, UNPLACED_RESTAURANT_ID, type RestaurantRow } from './_lib/records.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim() ?? '';
  const latRaw = url.searchParams.get('lat');
  const lngRaw = url.searchParams.get('lng');
  const hasCoords = latRaw !== null && lngRaw !== null && latRaw !== '' && lngRaw !== '';
  const lat = hasCoords ? Number(latRaw) : null;
  const lng = hasCoords ? Number(lngRaw) : null;

  if (
    hasCoords &&
    (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180)
  ) {
    return errorResponse('Valid lat and lng query parameters are required', 422);
  }

  if (!hasCoords && q.length < 2) {
    return errorResponse('Provide lat/lng or a search query q', 422);
  }

  // Text autocomplete mode (with optional GPS proximity bias)
  if (q.length >= 2) {
    const externalNearby = await searchExternalPlacesByText(q, lat, lng, env);
    const hasGoogle = Boolean(env.GOOGLE_PLACES_API_KEY?.trim());
    return jsonResponse({
      currentArea: externalNearby[0]?.area ?? null,
      loggedNearby: [],
      externalNearby,
      source: externalNearby.length > 0 ? (hasGoogle && externalNearby[0]?.externalPlaceId.startsWith('google:') ? 'google' : 'osm') : 'local-only',
    });
  }

  // GPS nearby mode
  const [loggedRows, external] = await Promise.all([
    env.DB.prepare('SELECT * FROM restaurants WHERE lat IS NOT NULL AND lng IS NOT NULL').all<RestaurantRow>(),
    lookupNearbyExternalPlaces(lat!, lng!, env),
  ]);

  const loggedNearby = (loggedRows.results ?? [])
    .filter((r) => r.id !== UNPLACED_RESTAURANT_ID && r.external_place_id !== UNPLACED_RESTAURANT_ID)
    .map((r) => ({
      ...mapRestaurantRow(r),
      distanceMeters: haversineMeters(lat!, lng!, r.lat!, r.lng!),
    }))
    .filter((r) => r.distanceMeters <= 3000)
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
