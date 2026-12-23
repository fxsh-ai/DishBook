import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { enrichRestaurantMetadata, readAllExternalRatings } from '../_lib/externalRatings.ts';
import { jsonResponse, verifySameOrigin } from '../_lib/http.ts';
import type { RestaurantRow } from '../_lib/records.ts';

const MAX_BATCH = 4;

/**
 * Lazily enriches restaurants that are missing map coordinates or external Google/Yelp ratings
 * in small batches so initial page loads stay fast and stay well within Worker limits.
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

  const candidates = (restaurantsRes.results ?? []).filter((r) => {
    const ext = ratingsMap.get(r.id);
    const missingCoords = r.lat === null || r.lng === null;
    const missingRatings =
      !ext || (hasGoogle && ext.google_rating === null) || (hasYelp && ext.yelp_rating === null);
    return missingCoords || missingRatings;
  });

  const batch = candidates.slice(0, MAX_BATCH);
  const updated = [];
  for (const r of batch) {
    const res = await enrichRestaurantMetadata(env, r);
    updated.push({
      id: res.id,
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
