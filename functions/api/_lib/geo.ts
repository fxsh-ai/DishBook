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
}

export function extractAreaFromNominatim(address?: NominatimAddress | null): string | null {
  if (!address) return null;
  const primary =
    address.neighbourhood ||
    address.quarter ||
    address.suburb ||
    address.city_district ||
    address.borough ||
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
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
          radius: 350,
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
      pickType('neighborhood') ||
      pickType('sublocality_level_1') ||
      pickType('sublocality') ||
      pickType('locality') ||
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

async function lookupWithOsm(
  lat: number,
  lng: number,
  fetchImpl: typeof fetch,
): Promise<NearbyLookupResult> {
  const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
    lat.toFixed(6),
  )}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=16&addressdetails=1`;

  const overpassQuery = `[out:json][timeout:6];(node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery|ice_cream|food_court)$"](around:300,${lat.toFixed(
    6,
  )},${lng.toFixed(6)});way["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery|ice_cream|food_court)$"](around:300,${lat.toFixed(
    6,
  )},${lng.toFixed(6)}););out center 25;`;

  const [areaResult, overpassResult] = await Promise.allSettled([
    fetchImpl(nominatimUrl, {
      headers: { 'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)' },
      signal: AbortSignal.timeout(5000),
    }).then(async (r) => {
      if (!r.ok) return null;
      const body = (await r.json()) as { address?: NominatimAddress };
      return extractAreaFromNominatim(body.address);
    }),
    fetchImpl('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
        'User-Agent': 'DishbookFamilyPWA/1.0 (personal family food log)',
      },
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: AbortSignal.timeout(6000),
    }).then(async (r) => {
      if (!r.ok) return [] as Array<{
        type: string;
        id: number;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string | undefined>;
      }>;
      const body = (await r.json()) as {
        elements?: Array<{
          type: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string | undefined>;
        }>;
      };
      return body.elements ?? [];
    }),
  ]);

  const currentArea = areaResult.status === 'fulfilled' ? areaResult.value : null;
  const elements = overpassResult.status === 'fulfilled' ? overpassResult.value : [];

  const seenNames = new Set<string>();
  const places: ExternalNearbyPlace[] = [];

  for (const el of elements) {
    const name = el.tags?.name?.trim();
    const pLat = el.lat ?? el.center?.lat;
    const pLng = el.lon ?? el.center?.lon;
    if (!name || typeof pLat !== 'number' || typeof pLng !== 'number') continue;

    const norm = normalizeRestaurantName(name);
    if (!norm || seenNames.has(norm)) continue;
    seenNames.add(norm);

    const area =
      el.tags?.['addr:suburb']?.trim() ||
      el.tags?.['addr:neighbourhood']?.trim() ||
      currentArea ||
      el.tags?.['addr:city']?.trim() ||
      'Nearby';

    places.push({
      externalPlaceId: `osm:${el.type}/${el.id}`,
      name,
      area,
      address: buildOsmAddress(el.tags ?? {}),
      lat: pLat,
      lng: pLng,
      distanceMeters: haversineMeters(lat, lng, pLat, pLng),
    });
  }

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
