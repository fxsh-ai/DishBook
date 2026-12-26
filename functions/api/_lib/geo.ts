import type { Env } from './env.ts';

export interface ExternalNearbyPlace {
  externalPlaceId: string;
  name: string;
  area: string;
  address: string | null;
  lat: number;
  lng: number;
  distanceMeters: number;
}

export interface NearbyLookupResult {
  currentArea: string | null;
  places: ExternalNearbyPlace[];
  source: 'google' | 'osm' | 'local-only';
}

const EARTH_RADIUS_METERS = 6_371_000;

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function normalizeRestaurantName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface NominatimAddress {
  neighbourhood?: string;
  suburb?: string;
  quarter?: string;
  borough?: string;
  city_district?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
}

/**
 * Picks the clearest city/town label (e.g. "Paramus", "Fort Lee", "Ridgewood", or NYC neighborhood).
 */
export function extractAreaFromNominatim(address?: NominatimAddress | null): string | null {
  if (!address) return null;
  // For big cities like New York, neighborhood/suburb is more useful than "New York".
  if (address.city && /new york/i.test(address.city)) {
    const hood = address.neighbourhood || address.suburb || address.quarter || address.borough;
    if (hood) return hood.trim();
  }
  const primary =
    address.town ||
    address.city ||
    address.village ||
    address.municipality ||
    address.suburb ||
    address.neighbourhood ||
    address.borough ||
    address.county;
  return primary ? primary.trim() : null;
}

function buildOsmAddress(tags: Record<string, string | undefined>): string | null {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
  const city = tags['addr:city']?.trim();
  if (street && city) return `${street}, ${city}`;
  return street || city || null;
}

async function lookupWithGooglePlaces(
  lat: number,
  lng: number,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<NearbyLookupResult> {
  const res = await fetchImpl('https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'places.id,places.displayName,places.formattedAddress,places.location,places.addressComponents',
    },
    body: JSON.stringify({
      includedTypes: ['restaurant', 'cafe', 'bakery', 'bar', 'meal_takeaway', 'ice_cream_shop'],
      maxResultCount: 12,
      rankPreference: 'DISTANCE',
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 200,
        },
      },
    }),
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) {
    return { currentArea: null, places: [], source: 'local-only' };
  }

  const data = (await res.json()) as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      location?: { latitude?: number; longitude?: number };
      addressComponents?: Array<{ longText?: string; types?: string[] }>;
    }>;
  };

  let detectedArea: string | null = null;
  const places: ExternalNearbyPlace[] = [];

  for (const item of data.places ?? []) {
    const name = item.displayName?.text?.trim();
    const pLat = item.location?.latitude;
    const pLng = item.location?.longitude;
    if (!name || typeof pLat !== 'number' || typeof pLng !== 'number') continue;

    const components = item.addressComponents ?? [];
    const pickType = (target: string) =>
      components.find((c) => c.types?.includes(target))?.longText?.trim();
    const area =
      pickType('locality') ||
      pickType('sublocality_level_1') ||
      pickType('neighborhood') ||
      'Nearby';

    if (!detectedArea && area !== 'Nearby') {
      detectedArea = area;
    }

    places.push({
      externalPlaceId: `google:${item.id ?? `${pLat},${pLng}`}`,
      name,
      area,
      address: item.formattedAddress?.trim() || null,
      lat: pLat,
      lng: pLng,
      distanceMeters: haversineMeters(lat, lng, pLat, pLng),
    });
  }

  places.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return { currentArea: detectedArea, places, source: 'google' };
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string | undefined>;
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
] as const;

const NEARBY_SEARCH_RADIUS_METERS = 200;
const TEXT_SEARCH_MAX_METERS = 80_000;

function buildLocalExtent(lat: number, lng: number, dLat = 0.4, dLng = 0.5): string {
  return `${(lng - dLng).toFixed(4)},${(lat - dLat).toFixed(4)},${(lng + dLng).toFixed(4)},${(lat + dLat).toFixed(4)}`;
}

async function fetchOverpassPlaces(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<OverpassElement[]> {
  const query = `[out:json][timeout:5];(node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery|ice_cream|food_court)$"](around:${NEARBY_SEARCH_RADIUS_METERS},${lat.toFixed(
    6,
  )},${lng.toFixed(6)});way["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery|ice_cream|food_court)$"](around:${NEARBY_SEARCH_RADIUS_METERS},${lat.toFixed(
    6,
  )},${lng.toFixed(6)}););out center 20;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(body.elements) && body.elements.length > 0) {
        return body.elements;
      }
    } catch {
      // Try next Overpass mirror
    }
  }
  return [];
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    city?: string;
    town?: string;
    village?: string;
    district?: string;
    locality?: string;
    street?: string;
    housenumber?: string;
    osm_key?: string;
    osm_value?: string;
  };
}

const FOOD_OSM_TAGS = [
  'amenity:restaurant',
  'amenity:cafe',
  'amenity:fast_food',
  'amenity:bar',
  'amenity:pub',
  'amenity:ice_cream',
  'amenity:food_court',
  'shop:bakery',
  'shop:coffee',
  'shop:tea',
  'shop:pastry',
  'shop:deli',
] as const;

const ADMIN_OSM_VALUES = new Set([
  'country',
  'state',
  'county',
  'city',
  'town',
  'village',
  'municipality',
  'administrative',
  'residential',
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'suburb',
  'neighbourhood',
  'hamlet',
]);

interface ArcGisCandidate {
  address?: string;
  location?: { x?: number; y?: number };
  attributes?: {
    PlaceName?: string;
    Place_addr?: string;
    City?: string;
    Neighborhood?: string;
    Type?: string;
  };
}

function mapArcGisCandidates(
  candidates: ArcGisCandidate[],
  lat: number | null,
  lng: number | null,
  fallbackArea?: string | null,
): ExternalNearbyPlace[] {
  const out: ExternalNearbyPlace[] = [];
  for (const c of candidates) {
    const name = (c.attributes?.PlaceName || c.address || '').trim();
    const pLat = c.location?.y;
    const pLng = c.location?.x;
    if (!name || typeof pLat !== 'number' || typeof pLng !== 'number' || !Number.isFinite(pLat) || !Number.isFinite(pLng)) {
      continue;
    }
    const area =
      c.attributes?.City?.trim() ||
      c.attributes?.Neighborhood?.trim() ||
      fallbackArea ||
      'Nearby';
    const address = c.attributes?.Place_addr?.trim() || null;
    const dist = lat !== null && lng !== null ? haversineMeters(lat, lng, pLat, pLng) : 0;
    out.push({
      externalPlaceId: `arcgis:${pLat.toFixed(5)},${pLng.toFixed(5)}:${normalizeRestaurantName(name)}`,
      name,
      area,
      address,
      lat: pLat,
      lng: pLng,
      distanceMeters: dist,
    });
  }
  return out;
}

const ARCGIS_FOOD_CATEGORIES = 'Food,Bar or Pub';

async function fetchArcGisNearbyPlaces(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const params = new URLSearchParams({
    f: 'json',
    category: ARCGIS_FOOD_CATEGORIES,
    location: `${lng.toFixed(6)},${lat.toFixed(6)}`,
    maxLocations: '25',
    outFields: 'PlaceName,Place_addr,City,Neighborhood,Type',
  });
  try {
    const res = await fetchImpl(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { candidates?: ArcGisCandidate[] };
    return mapArcGisCandidates(data.candidates ?? [], lat, lng).filter(
      (p) => p.distanceMeters <= NEARBY_SEARCH_RADIUS_METERS,
    );
  } catch {
    return [];
  }
}

async function searchSuggestWithArcGis(
  query: string,
  lat: number | null,
  lng: number | null,
  fetchImpl: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const params = new URLSearchParams({
    f: 'json',
    category: ARCGIS_FOOD_CATEGORIES,
    text: query,
    maxSuggestions: '6',
  });
  const hasCoords = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
  if (hasCoords) {
    params.set('location', `${lng.toFixed(5)},${lat.toFixed(5)}`);
    params.set('searchExtent', buildLocalExtent(lat, lng));
  }
  try {
    const res = await fetchImpl(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?${params.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      suggestions?: Array<{ text?: string; magicKey?: string; isCollection?: boolean }>;
    };
    const items = (data.suggestions ?? []).filter((s) => s.text && s.magicKey && !s.isCollection).slice(0, 3);
    if (items.length === 0) return [];
    const resolved = await Promise.all(
      items.map(async (s) => {
        const cParams = new URLSearchParams({
          f: 'json',
          SingleLine: s.text!,
          magicKey: s.magicKey!,
          maxLocations: '1',
          outFields: 'PlaceName,Place_addr,City,Neighborhood,Type',
        });
        try {
          const cr = await fetchImpl(
            `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${cParams.toString()}`,
            {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(2500),
            },
          );
          if (!cr.ok) return [];
          const cj = (await cr.json()) as { candidates?: ArcGisCandidate[] };
          return mapArcGisCandidates(cj.candidates ?? [], lat, lng);
        } catch {
          return [];
        }
      }),
    );
    return resolved.flat();
  } catch {
    return [];
  }
}

async function searchTextWithArcGis(
  query: string,
  lat: number | null,
  lng: number | null,
  fetchImpl: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const params = new URLSearchParams({
    f: 'json',
    category: ARCGIS_FOOD_CATEGORIES,
    SingleLine: query,
    maxLocations: '8',
    outFields: 'PlaceName,Place_addr,City,Neighborhood,Type',
  });
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('location', `${lng.toFixed(5)},${lat.toFixed(5)}`);
    params.set('searchExtent', buildLocalExtent(lat, lng));
  }
  try {
    const res = await fetchImpl(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { candidates?: ArcGisCandidate[] };
    return mapArcGisCandidates(data.candidates ?? [], lat, lng);
  } catch {
    return [];
  }
}

async function fetchPhotonNearbyPlaces(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<PhotonFeature[]> {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lng.toFixed(6),
    radius: (NEARBY_SEARCH_RADIUS_METERS / 1000).toFixed(2),
    limit: '15',
    lang: 'en',
  });
  for (const tag of FOOD_OSM_TAGS) {
    params.append('osm_tag', tag);
  }
  try {
    const res = await fetchImpl(`https://photon.komoot.io/reverse?${params.toString()}`, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: PhotonFeature[] };
    return data.features ?? [];
  } catch {
    return [];
  }
}

async function searchTextWithGooglePlaces(
  query: string,
  lat: number | null,
  lng: number | null,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const body: Record<string, unknown> = {
    textQuery: query,
    includedType: 'restaurant',
    maxResultCount: 8,
  };
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    body.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 25_000,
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
          'places.id,places.displayName,places.formattedAddress,places.location,places.addressComponents',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      places?: Array<{
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        addressComponents?: Array<{ longText?: string; types?: string[] }>;
      }>;
    };
    const out: ExternalNearbyPlace[] = [];
    for (const item of data.places ?? []) {
      const name = item.displayName?.text?.trim();
      const pLat = item.location?.latitude;
      const pLng = item.location?.longitude;
      if (!name || typeof pLat !== 'number' || typeof pLng !== 'number') continue;
      const components = item.addressComponents ?? [];
      const pickType = (target: string) =>
        components.find((c) => c.types?.includes(target))?.longText?.trim();
      const area =
        pickType('locality') || pickType('sublocality_level_1') || pickType('neighborhood') || 'Nearby';
      out.push({
        externalPlaceId: `google:${item.id ?? `${pLat},${pLng}`}`,
        name,
        area,
        address: item.formattedAddress?.trim() || null,
        lat: pLat,
        lng: pLng,
        distanceMeters: lat !== null && lng !== null ? haversineMeters(lat, lng, pLat, pLng) : 0,
      });
    }
    if (lat !== null && lng !== null) {
      out.sort((a, b) => a.distanceMeters - b.distanceMeters);
    }
    return out.slice(0, 8);
  } catch {
    return [];
  }
}

function mapPhotonFeatures(
  features: PhotonFeature[],
  lat: number | null,
  lng: number | null,
  seen: Set<string>,
  skipAdmin: boolean,
  fallbackArea?: string | null,
): ExternalNearbyPlace[] {
  const out: ExternalNearbyPlace[] = [];
  for (const f of features) {
    const p = f.properties;
    const coords = f.geometry?.coordinates;
    const name = p?.name?.trim();
    if (!name || !coords || coords.length < 2) continue;
    if (skipAdmin && p?.osm_value && ADMIN_OSM_VALUES.has(p.osm_value)) continue;
    const [pLng, pLat] = coords;
    if (typeof pLat !== 'number' || typeof pLng !== 'number') continue;

    const area = p?.city || p?.town || p?.village || p?.locality || p?.district || fallbackArea || 'Nearby';
    const dedupeKey = `${normalizeRestaurantName(name)}|${area.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const street = [p?.housenumber, p?.street].filter(Boolean).join(' ').trim();
    const address = street && area ? `${street}, ${area}` : street || null;
    const dist = lat !== null && lng !== null ? haversineMeters(lat, lng, pLat, pLng) : 0;

    out.push({
      externalPlaceId: `osm:${p?.osm_type ?? 'N'}/${p?.osm_id ?? `${pLat},${pLng}`}`,
      name,
      area,
      address,
      lat: pLat,
      lng: pLng,
      distanceMeters: dist,
    });
  }
  return out;
}

async function queryPhoton(
  query: string,
  lat: number | null,
  lng: number | null,
  foodOnly: boolean,
  fetchImpl: typeof fetch,
): Promise<PhotonFeature[]> {
  const params = new URLSearchParams({ q: query, limit: '10', lang: 'en' });
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('lat', lat.toFixed(5));
    params.set('lon', lng.toFixed(5));
    params.set('location_bias_scale', '0.5');
    params.set('bbox', buildLocalExtent(lat, lng));
  }
  if (foodOnly) {
    for (const tag of FOOD_OSM_TAGS) {
      params.append('osm_tag', tag);
    }
  }
  try {
    const res = await fetchImpl(`https://photon.komoot.io/api/?${params.toString()}`, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: PhotonFeature[] };
    return data.features ?? [];
  } catch {
    return [];
  }
}

async function searchTextWithNominatim(
  query: string,
  lat: number | null,
  lng: number | null,
  seen: Set<string>,
  fetchImpl: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '8',
  });
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    const dLat = 0.25;
    const dLng = 0.32;
    params.set('viewbox', `${(lng - dLng).toFixed(4)},${(lat + dLat).toFixed(4)},${(lng + dLng).toFixed(4)},${(lat - dLat).toFixed(4)}`);
    params.set('bounded', '1');
  }
  try {
    const res = await fetchImpl(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)', Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      osm_type?: string;
      osm_id?: number;
      name?: string;
      type?: string;
      category?: string;
      lat?: string;
      lon?: string;
      display_name?: string;
      address?: NominatimAddress;
    }>;
    const out: ExternalNearbyPlace[] = [];
    for (const row of rows) {
      const name = row.name?.trim();
      const pLat = row.lat ? Number(row.lat) : NaN;
      const pLng = row.lon ? Number(row.lon) : NaN;
      if (!name || !Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
      if (row.type && ADMIN_OSM_VALUES.has(row.type)) continue;
      if (row.category === 'boundary' || row.category === 'highway') continue;
      const area = extractAreaFromNominatim(row.address) ?? 'Nearby';
      const dedupeKey = `${normalizeRestaurantName(name)}|${area.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const osmPrefix = row.osm_type === 'way' ? 'W' : row.osm_type === 'relation' ? 'R' : 'N';
      out.push({
        externalPlaceId: `osm:${osmPrefix}/${row.osm_id ?? `${pLat},${pLng}`}`,
        name,
        area,
        address: row.display_name?.split(',').slice(0, 3).join(',').trim() || null,
        lat: pLat,
        lng: pLng,
        distanceMeters: lat !== null && lng !== null ? haversineMeters(lat, lng, pLat, pLng) : 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Location-biased restaurant text autocomplete. Uses Google Places when configured,
 * otherwise locally bounded ArcGIS Food suggest/search + Photon + Nominatim.
 */
export async function searchExternalPlacesByText(
  query: string,
  lat: number | null,
  lng: number | null,
  envOrFetch?: Env | typeof fetch,
  fetchImplArg?: typeof fetch,
): Promise<ExternalNearbyPlace[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  const env = typeof envOrFetch === 'function' ? undefined : envOrFetch;
  const fetchImpl = typeof envOrFetch === 'function' ? envOrFetch : (fetchImplArg ?? fetch);

  const googleKey = env?.GOOGLE_PLACES_API_KEY?.trim();
  if (googleKey) {
    const googleHits = await searchTextWithGooglePlaces(clean, lat, lng, googleKey, fetchImpl);
    if (googleHits.length > 0) return googleHits;
  }

  try {
    const seen = new Set<string>();
    const hasCoords = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
    const [foodFeatures, arcSuggestHits, arcHits] = await Promise.all([
      queryPhoton(clean, lat, lng, true, fetchImpl),
      searchSuggestWithArcGis(clean, lat, lng, fetchImpl),
      searchTextWithArcGis(clean, lat, lng, fetchImpl),
    ]);
    const out = mapPhotonFeatures(foodFeatures, lat, lng, seen, false);
    for (const hit of [...arcSuggestHits, ...arcHits]) {
      const dedupeKey = `${normalizeRestaurantName(hit.name)}|${hit.area.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(hit);
    }

    if (out.length < 3) {
      const broadFeatures = await queryPhoton(clean, lat, lng, false, fetchImpl);
      out.push(...mapPhotonFeatures(broadFeatures, lat, lng, seen, true));
    }

    if (out.length < 3) {
      const nomHits = await searchTextWithNominatim(clean, lat, lng, seen, fetchImpl);
      out.push(...nomHits);
    }

    const bounded = hasCoords ? out.filter((p) => p.distanceMeters <= TEXT_SEARCH_MAX_METERS) : out;
    const finalList = bounded.length > 0 ? bounded : hasCoords ? [] : out;
    if (hasCoords) {
      finalList.sort((a, b) => a.distanceMeters - b.distanceMeters);
    }
    return finalList.slice(0, 8);
  } catch {
    return [];
  }
}

async function lookupWithOsm(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<NearbyLookupResult> {
  const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    lat.toFixed(6),
  )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=16&addressdetails=1`;

  const [areaResult, arcGisResult, photonResult] = await Promise.allSettled([
    fetchImpl(nominatimUrl, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(4500),
    }).then(async (r) => {
      if (!r.ok) return null;
      const body = (await r.json()) as { address?: NominatimAddress };
      return extractAreaFromNominatim(body.address);
    }),
    fetchArcGisNearbyPlaces(lat, lng, fetchImpl),
    fetchPhotonNearbyPlaces(lat, lng, fetchImpl),
  ]);

  const arcPlaces = arcGisResult.status === 'fulfilled' ? arcGisResult.value : [];
  const photonFeatures = photonResult.status === 'fulfilled' ? photonResult.value : [];
  const currentArea =
    (areaResult.status === 'fulfilled' ? areaResult.value : null) ??
    arcPlaces.find((p) => p.area && p.area !== 'Nearby')?.area ??
    null;

  const seen = new Set<string>();
  const photonPlaces = mapPhotonFeatures(
    photonFeatures,
    lat,
    lng,
    seen,
    true,
    currentArea,
  ).filter((p) => p.distanceMeters <= NEARBY_SEARCH_RADIUS_METERS);

  // Merge Photon (OSM IDs) and ArcGIS (commercial US restaurant coverage), deduplicating by normalized name.
  const byName = new Map<string, ExternalNearbyPlace>();
  const mergePlace = (p: ExternalNearbyPlace) => {
    const key = normalizeRestaurantName(p.name);
    if (!key) return;
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, p.area === 'Nearby' && currentArea ? { ...p, area: currentArea } : p);
    } else if (p.distanceMeters < existing.distanceMeters) {
      byName.set(key, {
        ...p,
        area: p.area === 'Nearby' && currentArea ? currentArea : p.area,
        externalPlaceId: existing.externalPlaceId.startsWith('osm:') ? existing.externalPlaceId : p.externalPlaceId,
      });
    }
  };
  for (const p of [...photonPlaces, ...arcPlaces]) {
    mergePlace(p);
  }

  // Merge Overpass when ArcGIS and Photon found fewer than 3 nearby venues within 200m.
  if (byName.size < 3) {
    const elements = await fetchOverpassPlaces(lat, lng, fetchImpl);
    for (const el of elements) {
      const name = el.tags?.name?.trim();
      const pLat = el.lat ?? el.center?.lat;
      const pLng = el.lon ?? el.center?.lon;
      if (!name || typeof pLat !== 'number' || typeof pLng !== 'number') continue;

      const dist = haversineMeters(lat, lng, pLat, pLng);
      if (dist > NEARBY_SEARCH_RADIUS_METERS) continue;

      const area =
        el.tags?.['addr:city']?.trim() ||
        currentArea ||
        el.tags?.['addr:suburb']?.trim() ||
        'Nearby';

      mergePlace({
        externalPlaceId: `osm:${el.type}/${el.id}`,
        name,
        area,
        address: buildOsmAddress(el.tags ?? {}),
        lat: pLat,
        lng: pLng,
        distanceMeters: dist,
      });
    }
  }

  const places: ExternalNearbyPlace[] = [...byName.values()];
  places.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return {
    currentArea,
    places: places.slice(0, 12),
    source: places.length > 0 || currentArea ? 'osm' : 'local-only',
  };
}

export async function lookupNearbyExternalPlaces(
  lat: number,
  lng: number,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<NearbyLookupResult> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { currentArea: null, places: [], source: 'local-only' };
  }

  const googleKey = env.GOOGLE_PLACES_API_KEY?.trim();
  if (googleKey) {
    try {
      const googleRes = await lookupWithGooglePlaces(lat, lng, googleKey, fetchImpl);
      if (googleRes.places.length > 0 || googleRes.currentArea) {
        return googleRes;
      }
    } catch {
      // Fall back to OpenStreetMap if Google Places request times out or errors
    }
  }

  try {
    return await lookupWithOsm(lat, lng, fetchImpl);
  } catch {
    return { currentArea: null, places: [], source: 'local-only' };
  }
}
