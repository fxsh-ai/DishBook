import type { Env } from './env.ts';
import type { RestaurantRow } from './records.ts';

export interface ExternalRatingRow {
  restaurant_id: string;
  google_rating: number | null;
  google_review_count: number | null;
  google_url: string | null;
  yelp_rating: number | null;
  yelp_review_count: number | null;
  yelp_url: string | null;
  fetched_at: number;
}

export interface ExternalRatingsDto {
  googleRating: number | null;
  googleReviewCount: number | null;
  googleUrl: string | null;
  yelpRating: number | null;
  yelpReviewCount: number | null;
  yelpUrl: string | null;
}

export const EMPTY_EXTERNAL_RATINGS: ExternalRatingsDto = {
  googleRating: null,
  googleReviewCount: null,
  googleUrl: null,
  yelpRating: null,
  yelpReviewCount: null,
  yelpUrl: null,
};

export function mapExternalRatingRow(row?: ExternalRatingRow | null): ExternalRatingsDto {
  if (!row) return { ...EMPTY_EXTERNAL_RATINGS };
  return {
    googleRating: row.google_rating ?? null,
    googleReviewCount: row.google_review_count ?? null,
    googleUrl: row.google_url ?? null,
    yelpRating: row.yelp_rating ?? null,
    yelpReviewCount: row.yelp_review_count ?? null,
    yelpUrl: row.yelp_url ?? null,
  };
}

export async function ensureExternalRatingsTable(env: Env): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS restaurant_external_ratings (
      restaurant_id TEXT PRIMARY KEY,
      google_rating REAL,
      google_review_count INTEGER,
      google_url TEXT,
      yelp_rating REAL,
      yelp_review_count INTEGER,
      yelp_url TEXT,
      fetched_at INTEGER NOT NULL
    )`,
  ).run();
}

export async function readAllExternalRatings(env: Env): Promise<Map<string, ExternalRatingRow>> {
  const map = new Map<string, ExternalRatingRow>();
  try {
    const res = await env.DB.prepare('SELECT * FROM restaurant_external_ratings').all<ExternalRatingRow>();
    for (const row of res.results ?? []) {
      map.set(row.restaurant_id, row);
    }
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return map;
    }
    throw err;
  }
  return map;
}

export async function readExternalRating(env: Env, restaurantId: string): Promise<ExternalRatingRow | null> {
  try {
    return await env.DB.prepare('SELECT * FROM restaurant_external_ratings WHERE restaurant_id = ?')
      .bind(restaurantId)
      .first<ExternalRatingRow>();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return null;
    }
    throw err;
  }
}

export async function saveExternalRating(
  env: Env,
  restaurantId: string,
  data: ExternalRatingsDto,
  fetchedAt = Date.now(),
): Promise<void> {
  const runWrite = () =>
    env.DB.prepare(
      `INSERT OR REPLACE INTO restaurant_external_ratings (
        restaurant_id, google_rating, google_review_count, google_url,
        yelp_rating, yelp_review_count, yelp_url, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        restaurantId,
        data.googleRating,
        data.googleReviewCount,
        data.googleUrl,
        data.yelpRating,
        data.yelpReviewCount,
        data.yelpUrl,
        fetchedAt,
      )
      .run();

  try {
    await runWrite();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureExternalRatingsTable(env);
      await runWrite();
      return;
    }
    throw err;
  }
}

export async function deleteExternalRating(env: Env, restaurantId: string): Promise<void> {
  try {
    await env.DB.prepare('DELETE FROM restaurant_external_ratings WHERE restaurant_id = ?').bind(restaurantId).run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) return;
    throw err;
  }
}

interface GoogleMatch {
  rating: number | null;
  reviewCount: number | null;
  url: string | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
}

async function fetchGoogleRating(
  restaurant: RestaurantRow,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<GoogleMatch | null> {
  const queryParts = [restaurant.name, restaurant.address || restaurant.area].filter(Boolean);
  const body: Record<string, unknown> = {
    textQuery: queryParts.join(' '),
    maxResultCount: 1,
  };
  if (typeof restaurant.lat === 'number' && typeof restaurant.lng === 'number') {
    body.locationBias = {
      circle: {
        center: { latitude: restaurant.lat, longitude: restaurant.lng },
        radius: 5000,
      },
    };
  }

  try {
    const res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'places.rating,places.userRatingCount,places.googleMapsUri,places.location,places.formattedAddress',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      places?: Array<{
        rating?: number;
        userRatingCount?: number;
        googleMapsUri?: string;
        location?: { latitude?: number; longitude?: number };
        formattedAddress?: string;
      }>;
    };
    const hit = data.places?.[0];
    if (!hit) return null;
    return {
      rating: typeof hit.rating === 'number' ? Math.round(hit.rating * 10) / 10 : null,
      reviewCount: typeof hit.userRatingCount === 'number' ? Math.round(hit.userRatingCount) : null,
      url: hit.googleMapsUri?.trim() || null,
      lat: typeof hit.location?.latitude === 'number' ? hit.location.latitude : null,
      lng: typeof hit.location?.longitude === 'number' ? hit.location.longitude : null,
      address: hit.formattedAddress?.trim() || null,
    };
  } catch {
    return null;
  }
}

interface YelpMatch {
  rating: number | null;
  reviewCount: number | null;
  url: string | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
}

async function fetchYelpRating(
  restaurant: RestaurantRow,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<YelpMatch | null> {
  const params = new URLSearchParams({
    term: restaurant.name,
    limit: '1',
  });
  if (typeof restaurant.lat === 'number' && typeof restaurant.lng === 'number') {
    params.set('latitude', String(restaurant.lat));
    params.set('longitude', String(restaurant.lng));
  } else {
    params.set('location', restaurant.address || restaurant.area || 'New Jersey');
  }

  try {
    const res = await fetchImpl(`https://api.yelp.com/v3/businesses/search?${params.toString()}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      businesses?: Array<{
        rating?: number;
        review_count?: number;
        url?: string;
        coordinates?: { latitude?: number; longitude?: number };
        location?: { display_address?: string[] };
      }>;
    };
    const hit = data.businesses?.[0];
    if (!hit) return null;
    return {
      rating: typeof hit.rating === 'number' ? Math.round(hit.rating * 10) / 10 : null,
      reviewCount: typeof hit.review_count === 'number' ? Math.round(hit.review_count) : null,
      url: hit.url?.trim() || null,
      lat: typeof hit.coordinates?.latitude === 'number' ? hit.coordinates.latitude : null,
      lng: typeof hit.coordinates?.longitude === 'number' ? hit.coordinates.longitude : null,
      address: hit.location?.display_address?.join(', ') || null,
    };
  } catch {
    return null;
  }
}

async function geocodeViaNominatim(
  restaurant: RestaurantRow,
  fetchImpl: typeof fetch,
): Promise<{ lat: number; lng: number; address: string | null } | null> {
  const query = [restaurant.name, restaurant.address || restaurant.area].filter(Boolean).join(', ');
  if (!query) return null;
  try {
    const res = await fetchImpl(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
      {
        headers: { 'User-Agent': 'DishbookFamilyLog/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      },
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    const first = rows[0];
    if (!first?.lat || !first?.lon) return null;
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, address: first.display_name?.split(',').slice(0, 3).join(',').trim() || null };
  } catch {
    return null;
  }
}

export interface EnrichmentResult {
  id: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  ratings: ExternalRatingsDto;
  googleConfigured: boolean;
  yelpConfigured: boolean;
}

/**
 * Fetches and caches Google/Yelp ratings (when keys are configured) and missing map coordinates
 * for a restaurant, storing the results in D1 so subsequent visits work offline too.
 */
export async function enrichRestaurantMetadata(
  env: Env,
  restaurant: RestaurantRow,
  options: { force?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<EnrichmentResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const googleKey = env.GOOGLE_PLACES_API_KEY?.trim() || '';
  const yelpKey = env.YELP_API_KEY?.trim() || '';
  const existing = await readExternalRating(env, restaurant.id);
  const current = mapExternalRatingRow(existing);

  const [google, yelp] = await Promise.all([
    googleKey && (options.force || current.googleRating === null)
      ? fetchGoogleRating(restaurant, googleKey, fetchImpl)
      : Promise.resolve(null),
    yelpKey && (options.force || current.yelpRating === null)
      ? fetchYelpRating(restaurant, yelpKey, fetchImpl)
      : Promise.resolve(null),
  ]);

  let nextLat = restaurant.lat ?? google?.lat ?? yelp?.lat ?? null;
  let nextLng = restaurant.lng ?? google?.lng ?? yelp?.lng ?? null;
  let nextAddress = restaurant.address ?? google?.address ?? yelp?.address ?? null;

  if (nextLat === null || nextLng === null) {
    const geo = await geocodeViaNominatim(restaurant, fetchImpl);
    if (geo) {
      nextLat = geo.lat;
      nextLng = geo.lng;
      if (!nextAddress && geo.address) nextAddress = geo.address;
    }
  }

  const nextRatings: ExternalRatingsDto = {
    googleRating: google?.rating ?? current.googleRating,
    googleReviewCount: google?.reviewCount ?? current.googleReviewCount,
    googleUrl: google?.url ?? current.googleUrl,
    yelpRating: yelp?.rating ?? current.yelpRating,
    yelpReviewCount: yelp?.reviewCount ?? current.yelpReviewCount,
    yelpUrl: yelp?.url ?? current.yelpUrl,
  };

  if (
    nextLat !== restaurant.lat ||
    nextLng !== restaurant.lng ||
    nextAddress !== restaurant.address
  ) {
    await env.DB.prepare('UPDATE restaurants SET address = ?, lat = ?, lng = ? WHERE id = ?')
      .bind(nextAddress, nextLat, nextLng, restaurant.id)
      .run();
  }

  if (google || yelp || !existing) {
    await saveExternalRating(env, restaurant.id, nextRatings);
  }

  return {
    id: restaurant.id,
    lat: nextLat,
    lng: nextLng,
    address: nextAddress,
    ratings: nextRatings,
    googleConfigured: Boolean(googleKey),
    yelpConfigured: Boolean(yelpKey),
  };
}
