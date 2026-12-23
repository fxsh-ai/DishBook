import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import {
  enrichRestaurantMetadata,
  isGenericArea,
  readAllExternalRatings,
  UNPLACED_RESTAURANT_ID,
} from '../_lib/externalRatings.ts';
import { jsonResponse, verifySameOrigin } from '../_lib/http.ts';
import type { RestaurantRow } from '../_lib/records.ts';

const MAX_BATCH = 4;
const RATING_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * Lazily enriches restaurants that are missing map coordinates, real area names, or external
 * Google/Yelp ratings in small batches so initial page loads stay fast and within Worker limits.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const [restaurantsRes, ratingsMap] = await Promise.all([
    env.DB.prepare('SELECT * FROM restaurants ORDER BY updated_at DESC').all<RestaurantRow>(),
    readAllExternalRatings(env),
  ]);

  const hasGoogle = Boolean(env.GOOGLE_PLACES_API_KEY?.trim());
  const hasYelp = Boolean(env.YELP_API_KEY?.trim());
  const now = Date.now();

  const candidates = (restaurantsRes.results ?? []).filter((r) => {
    if (r.id === UNPLACED_RESTAURANT_ID || r.external_place_id === UNPLACED_RESTAURANT_ID) {
      return false;
    }
    const ext = ratingsMap.get(r.id);
    const missingCoords = r.lat === null || r.lng === null;
    const missingArea = isGenericArea(r.area);
    const staleMissingRatings =
      !ext ||
      ((ext.google_rating === null || ext.yelp_rating === null) &&
        (now - ext.fetched_at >= RATING_RETRY_COOLDOWN_MS ||
          (hasGoogle && ext.google_rating === null) ||
          (hasYelp && ext.yelp_rating === null)));
    return missingCoords || missingArea || staleMissingRatings;
  });

  const batch = candidates.slice(0, MAX_BATCH);
  const updated = [];
  for (const r of batch) {
    const res = await enrichRestaurantMetadata(env, r);
    updated.push({
      id: res.id,
      area: res.area,
      lat: res.lat,
      lng: res.lng,
      address: res.address,
      ...res.ratings,
    });
  }

  return jsonResponse({
    updated,
    remaining: Math.max(0, candidates.length - batch.length),
    googleConfigured: hasGoogle,
    yelpConfigured: hasYelp,
  });
};

