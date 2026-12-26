import type { Env } from './env.ts';
import { extractAreaFromNominatim, type NominatimAddress } from './geo.ts';
import type { RestaurantRow } from './records.ts';

export const UNPLACED_RESTAURANT_ID = '__unplaced__';

export function isGenericArea(area?: string | null): boolean {
  const norm = (area ?? '').trim().toLowerCase();
  return !norm || norm === 'unknown' || norm === 'other' || norm === 'nearby';
}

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

interface RatingMatch {
  rating: number | null;
  reviewCount: number | null;
  url: string | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
}

const PUBLIC_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function clampRating(value: number): number | null {
  if (!Number.isFinite(value) || value < 1 || value > 5) return null;
  return Math.round(value * 10) / 10;
}

function parseReviewCountInt(raw?: string | number | null): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  }
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  if (/^\d+(?:\.\d+)?k$/i.test(cleaned)) {
    const num = Number(cleaned.slice(0, -1));
    return Number.isFinite(num) ? Math.round(num * 1000) : null;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/** Extracts a Schema.org aggregateRating from JSON-LD script blocks in an HTML page. */
export function parseJsonLdAggregateRating(html: string): { rating: number; reviewCount: number | null } | null {
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw || raw.length > 200_000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        const rec = node as Record<string, unknown>;
        if (rec.aggregateRating && typeof rec.aggregateRating === 'object') {
          const agg = rec.aggregateRating as Record<string, unknown>;
          const rating = clampRating(Number(agg.ratingValue));
          if (rating !== null) {
            const count = parseReviewCountInt(
              (agg.reviewCount as string | number | undefined) ?? (agg.ratingCount as string | number | undefined),
            );
            return { rating, reviewCount: count };
          }
        }
        if (Array.isArray(rec['@graph'])) {
          queue.push(...rec['@graph']);
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return null;
}

/** Extracts Yelp rating and review count from a Yelp business or search HTML page. */
export function parseYelpRatingFromHtml(html: string): { rating: number; reviewCount: number | null } | null {
  const ld = parseJsonLdAggregateRating(html);
  if (ld) return ld;

  const embedded = html.match(/"rating"\s*:\s*([1-5](?:\.[0-9])?)\s*,\s*"reviewCount"\s*:\s*(\d+)/);
  if (embedded) {
    const rating = clampRating(Number(embedded[1]));
    if (rating !== null) {
      return { rating, reviewCount: parseReviewCountInt(embedded[2]) };
    }
  }

  const aria = html.match(/([1-5](?:\.[0-9])?)\s+star rating/i);
  if (aria) {
    const rating = clampRating(Number(aria[1]));
    if (rating !== null) {
      const reviews = html.match(/(\d[\d,]*)\s+reviews?/i);
      return { rating, reviewCount: parseReviewCountInt(reviews?.[1]) };
    }
  }
  return null;
}

/** Extracts Google Maps rating and review count from HTML metadata or embedded app state. */
export function parseGoogleRatingFromHtml(html: string): { rating: number; reviewCount: number | null } | null {
  const ld = parseJsonLdAggregateRating(html);
  if (ld) return ld;

  const metaPatterns = [
    /([1-5]\.[0-9])\s*(?:★|stars?)\s*(?:\(|·|\s)\s*([\d,]+(?:\.\d+)?k?)\s*(?:reviews?|\))/i,
    /Rating\s*:\s*([1-5](?:\.[0-9])?)\s*(?:\/\s*5)?(?:\s*[·•-]\s*([\d,]+)\s*(?:reviews?|votes?))?/i,
    /([1-5]\.[0-9])\s+out of\s+5(?:\s+stars?)?(?:[^0-9]{0,20}([\d,]+)\s+reviews?)?/i,
  ];
  for (const re of metaPatterns) {
    const m = html.match(re);
    if (m) {
      const rating = clampRating(Number(m[1]));
      if (rating !== null) {
        return { rating, reviewCount: parseReviewCountInt(m[2]) };
      }
    }
  }
  return null;
}

/** Extracts an allowlisted Yelp business URL (`https://www.yelp.com/biz/...`) from search HTML. */
export function extractYelpBizUrl(html: string): string | null {
  const decoded = html.replace(/&amp;/g, '&');
  const direct = decoded.match(/https?:\/\/(?:www\.)?yelp\.com\/biz\/([a-z0-9][a-z0-9-]{2,120})/i);
  if (direct?.[1]) {
    return `https://www.yelp.com/biz/${direct[1]}`;
  }
  const encoded = decoded.match(/uddg=(https?%3A%2F%2F(?:www\.)?yelp\.com%2Fbiz%2F[a-z0-9%-]+)/i);
  if (encoded?.[1]) {
    try {
      const candidate = new URL(decodeURIComponent(encoded[1]));
      if (
        (candidate.hostname === 'www.yelp.com' || candidate.hostname === 'yelp.com') &&
        /^\/biz\/[a-z0-9][a-z0-9-]{2,120}$/i.test(candidate.pathname)
      ) {
        return `https://www.yelp.com${candidate.pathname}`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchGoogleRating(
  restaurant: RestaurantRow,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<RatingMatch | null> {
  // Prefer exact Place Details lookup when we already have a Google Place ID.
  if (restaurant.external_place_id?.startsWith('google:')) {
    const placeId = restaurant.external_place_id.slice('google:'.length).trim();
    if (placeId && !placeId.includes(',')) {
      try {
        const res = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
          method: 'GET',
          headers: {
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'rating,userRatingCount,googleMapsUri,location,formattedAddress',
          },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const hit = (await res.json()) as {
            rating?: number;
            userRatingCount?: number;
            googleMapsUri?: string;
            location?: { latitude?: number; longitude?: number };
            formattedAddress?: string;
          };
          if (typeof hit.rating === 'number') {
            return {
              rating: Math.round(hit.rating * 10) / 10,
              reviewCount: typeof hit.userRatingCount === 'number' ? Math.round(hit.userRatingCount) : null,
              url: hit.googleMapsUri?.trim() || null,
              lat: typeof hit.location?.latitude === 'number' ? hit.location.latitude : null,
              lng: typeof hit.location?.longitude === 'number' ? hit.location.longitude : null,
              address: hit.formattedAddress?.trim() || null,
            };
          }
        }
      } catch {
        // Fall through to text search
      }
    }
  }

  const queryParts = [restaurant.name, restaurant.address || (isGenericArea(restaurant.area) ? '' : restaurant.area)].filter(
    Boolean,
  );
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

async function fetchGoogleRatingKeyless(
  restaurant: RestaurantRow,
  fetchImpl: typeof fetch,
): Promise<RatingMatch | null> {
  const locationText = restaurant.address || (isGenericArea(restaurant.area) ? '' : restaurant.area);
  const query = [restaurant.name, locationText].filter(Boolean).join(' ').trim();
  if (!query) return null;

  try {
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
    const res = await fetchImpl(mapsUrl, {
      headers: PUBLIC_FETCH_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const html = (await res.text()).slice(0, 260_000);
      const parsed = parseGoogleRatingFromHtml(html);
      if (parsed) {
        return {
          rating: parsed.rating,
          reviewCount: parsed.reviewCount,
          url: mapsUrl,
          lat: null,
          lng: null,
          address: null,
        };
      }
    }
  } catch {
    // Fall through to public search snippet lookup
  }

  try {
    const ddgQuery = `"${restaurant.name}" ${locationText} google reviews rating`.trim();
    const res = await fetchImpl(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(ddgQuery)}`, {
      headers: PUBLIC_FETCH_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.status !== 200) return null;
    const html = (await res.text()).slice(0, 180_000);
    const parsed = parseGoogleRatingFromHtml(html);
    if (!parsed) return null;
    return {
      rating: parsed.rating,
      reviewCount: parsed.reviewCount,
      url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
      lat: null,
      lng: null,
      address: null,
    };
  } catch {
    return null;
  }
}

async function fetchYelpRating(
  restaurant: RestaurantRow,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<RatingMatch | null> {
  const params = new URLSearchParams({
    term: restaurant.name,
    limit: '3',
  });
  if (typeof restaurant.lat === 'number' && typeof restaurant.lng === 'number') {
    params.set('latitude', String(restaurant.lat));
    params.set('longitude', String(restaurant.lng));
    params.set('radius', '1500');
  } else {
    params.set('location', restaurant.address || (isGenericArea(restaurant.area) ? 'New Jersey' : restaurant.area));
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
        name?: string;
        rating?: number;
        review_count?: number;
        url?: string;
        coordinates?: { latitude?: number; longitude?: number };
        location?: { display_address?: string[] };
      }>;
    };
    const businesses = data.businesses ?? [];
    if (businesses.length === 0) return null;
    const targetLower = restaurant.name.trim().toLowerCase();
    const hit =
      businesses.find((b) => {
        const bName = (b.name ?? '').trim().toLowerCase();
        return bName === targetLower || bName.includes(targetLower) || targetLower.includes(bName);
      }) ?? businesses[0]!;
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

async function fetchYelpRatingKeyless(
  restaurant: RestaurantRow,
  fetchImpl: typeof fetch,
): Promise<RatingMatch | null> {
  const locationText = restaurant.address || (isGenericArea(restaurant.area) ? '' : restaurant.area);
  let bizUrl: string | null = null;

  try {
    const ddgQuery = `site:yelp.com/biz "${restaurant.name}" ${locationText}`.trim();
    const res = await fetchImpl(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(ddgQuery)}`, {
      headers: PUBLIC_FETCH_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.status === 200) {
      const html = (await res.text()).slice(0, 180_000);
      bizUrl = extractYelpBizUrl(html);
      const fromSnippet = parseYelpRatingFromHtml(html) ?? parseGoogleRatingFromHtml(html);
      if (fromSnippet) {
        return {
          rating: fromSnippet.rating,
          reviewCount: fromSnippet.reviewCount,
          url: bizUrl,
          lat: null,
          lng: null,
          address: null,
        };
      }
    }
  } catch {
    // Fall through to direct Yelp page lookup
  }

  // Strictly allowlisted yelp.com/biz URL only (no arbitrary redirects).
  if (bizUrl && /^https:\/\/www\.yelp\.com\/biz\/[a-z0-9-]+$/i.test(bizUrl)) {
    try {
      const res = await fetchImpl(bizUrl, {
        headers: PUBLIC_FETCH_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const html = (await res.text()).slice(0, 260_000);
        const parsed = parseYelpRatingFromHtml(html);
        if (parsed) {
          return {
            rating: parsed.rating,
            reviewCount: parsed.reviewCount,
            url: bizUrl,
            lat: null,
            lng: null,
            address: null,
          };
        }
      }
    } catch {
      // Ignore blocked or timed out biz page
    }
  }

  try {
    const params = new URLSearchParams({
      find_desc: restaurant.name,
      find_loc: locationText || 'New Jersey',
    });
    const searchUrl = `https://www.yelp.com/search?${params.toString()}`;
    const res = await fetchImpl(searchUrl, {
      headers: PUBLIC_FETCH_HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 260_000);
    const parsed = parseYelpRatingFromHtml(html);
    if (!parsed) return null;
    return {
      rating: parsed.rating,
      reviewCount: parsed.reviewCount,
      url: extractYelpBizUrl(html) ?? bizUrl,
      lat: null,
      lng: null,
      address: null,
    };
  } catch {
    return null;
  }
}

async function geocodeViaArcGis(
  restaurantName: string,
  query: string,
  fetchImpl: typeof fetch,
): Promise<{ lat: number; lng: number; address: string | null; area: string | null } | null> {
  try {
    const params = new URLSearchParams({
      f: 'json',
      category: 'Food',
      SingleLine: query,
      maxLocations: '1',
      outFields: 'PlaceName,Place_addr,City,Neighborhood',
    });
    const res = await fetchImpl(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as {
      candidates?: Array<{
        score?: number;
        location?: { x?: number; y?: number };
        attributes?: { PlaceName?: string; Place_addr?: string; City?: string; Neighborhood?: string };
      }>;
    };
    const hit = body.candidates?.[0];
    if (!hit || (typeof hit.score === 'number' && hit.score < 85)) return null;
    const targetNorm = restaurantName.trim().toLowerCase();
    const hitName = (hit.attributes?.PlaceName ?? '').trim().toLowerCase();
    if (hitName && targetNorm && !hitName.includes(targetNorm) && !targetNorm.includes(hitName)) {
      return null;
    }
    const lat = hit.location?.y;
    const lng = hit.location?.x;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }
    return {
      lat,
      lng,
      address: hit.attributes?.Place_addr?.trim() || null,
      area: hit.attributes?.City?.trim() || hit.attributes?.Neighborhood?.trim() || null,
    };
  } catch {
    return null;
  }
}

async function geocodeViaNominatim(
  restaurant: RestaurantRow,
  fetchImpl: typeof fetch,
): Promise<{ lat: number; lng: number; address: string | null; area: string | null } | null> {
  const areaHint = isGenericArea(restaurant.area) ? '' : restaurant.area;
  const locationContext = restaurant.address || areaHint;
  const query = [restaurant.name, locationContext].filter(Boolean).join(', ');
  if (!query) return null;
  try {
    const res = await fetchImpl(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&q=${encodeURIComponent(query)}`,
      {
        headers: { 'User-Agent': 'DishbookFamilyLog/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      },
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: NominatimAddress;
      }>;
      const first = rows[0];
      if (first?.lat && first?.lon) {
        const lat = Number(first.lat);
        const lng = Number(first.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          return {
            lat,
            lng,
            address: first.display_name?.split(',').slice(0, 3).join(',').trim() || null,
            area: extractAreaFromNominatim(first.address),
          };
        }
      }
    }
  } catch {
    // Fall through to ArcGIS geocoder
  }
  if (!locationContext) return null;
  return geocodeViaArcGis(restaurant.name, query, fetchImpl);
}

async function reverseGeocodeViaNominatim(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<{ area: string | null; address: string | null } | null> {
  try {
    const res = await fetchImpl(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat.toFixed(6),
      )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=16&addressdetails=1`,
      {
        headers: { 'User-Agent': 'DishbookFamilyLog/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { display_name?: string; address?: NominatimAddress };
    return {
      area: extractAreaFromNominatim(body.address),
      address: body.display_name?.split(',').slice(0, 3).join(',').trim() || null,
    };
  } catch {
    return null;
  }
}

export interface EnrichmentResult {
  id: string;
  area: string;
  lat: number | null;
  lng: number | null;
  address: string | null;
  ratings: ExternalRatingsDto;
  googleConfigured: boolean;
  yelpConfigured: boolean;
}

/**
 * Fetches and caches Google/Yelp ratings (via official APIs when configured, with keyless fallback)
 * and missing map coordinates/area for a restaurant, storing the results in D1 so subsequent visits work offline.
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

  if (restaurant.id === UNPLACED_RESTAURANT_ID || restaurant.external_place_id === UNPLACED_RESTAURANT_ID) {
    return {
      id: restaurant.id,
      area: restaurant.area,
      lat: restaurant.lat,
      lng: restaurant.lng,
      address: restaurant.address,
      ratings: current,
      googleConfigured: Boolean(googleKey),
      yelpConfigured: Boolean(yelpKey),
    };
  }

  const needGoogle = options.force || current.googleRating === null;
  const needYelp = options.force || current.yelpRating === null;

  const [google, yelp] = await Promise.all([
    needGoogle
      ? (googleKey ? fetchGoogleRating(restaurant, googleKey, fetchImpl) : Promise.resolve(null)).then(
          (res) => res ?? fetchGoogleRatingKeyless(restaurant, fetchImpl),
        )
      : Promise.resolve(null),
    needYelp
      ? (yelpKey ? fetchYelpRating(restaurant, yelpKey, fetchImpl) : Promise.resolve(null)).then(
          (res) => res ?? fetchYelpRatingKeyless(restaurant, fetchImpl),
        )
      : Promise.resolve(null),
  ]);

  let nextLat = restaurant.lat ?? google?.lat ?? yelp?.lat ?? null;
  let nextLng = restaurant.lng ?? google?.lng ?? yelp?.lng ?? null;
  let nextAddress = restaurant.address ?? google?.address ?? yelp?.address ?? null;
  let nextArea = restaurant.area;

  if (nextLat === null || nextLng === null) {
    const geo = await geocodeViaNominatim(restaurant, fetchImpl);
    if (geo) {
      nextLat = geo.lat;
      nextLng = geo.lng;
      if (!nextAddress && geo.address) nextAddress = geo.address;
      if (isGenericArea(nextArea) && geo.area) nextArea = geo.area;
    }
  } else if (isGenericArea(nextArea) || !nextAddress) {
    const rev = await reverseGeocodeViaNominatim(nextLat, nextLng, fetchImpl);
    if (rev) {
      if (isGenericArea(nextArea) && rev.area) nextArea = rev.area;
      if (!nextAddress && rev.address) nextAddress = rev.address;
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
    nextArea !== restaurant.area ||
    nextLat !== restaurant.lat ||
    nextLng !== restaurant.lng ||
    nextAddress !== restaurant.address
  ) {
    await env.DB.prepare('UPDATE restaurants SET area = ?, address = ?, lat = ?, lng = ? WHERE id = ?')
      .bind(nextArea, nextAddress, nextLat, nextLng, restaurant.id)
      .run();
  }

  if (google || yelp || !existing) {
    await saveExternalRating(env, restaurant.id, nextRatings);
  }

  return {
    id: restaurant.id,
    area: nextArea,
    lat: nextLat,
    lng: nextLng,
    address: nextAddress,
    ratings: nextRatings,
    googleConfigured: Boolean(googleKey),
    yelpConfigured: Boolean(yelpKey),
  };
}

