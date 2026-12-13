import { haversineMeters, type ExternalNearbyPlace, type NearbyResponse, type Restaurant } from './types';

export interface SelectedRestaurantTarget {
  id?: string;
  name: string;
  area: string;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  externalPlaceId?: string | null;
}

export interface PlaceSuggestion {
  key: string;
  target: SelectedRestaurantTarget;
  /** Null when either side has no location. */
  distanceMeters: number | null;
  /** Already in the family log. */
  logged: boolean;
}

export interface SuggestionInput {
  query: string;
  user: { lat: number; lng: number } | null;
  nearby: NearbyResponse | null;
  /** Typed-name search results from the places API. */
  textMatches: ExternalNearbyPlace[];
  /** The family log, most recent first. */
  restaurants: Restaurant[];
}

export const MAX_SUGGESTIONS = 4;
/** Within this the phone is standing in (or at the door of) the place. */
export const AUTO_PICK_METERS = 50;
/** The runner-up must be this much farther before the nearest counts as clearly the one. */
export const AUTO_PICK_MARGIN_METERS = 40;

const norm = (s: string) => s.trim().toLowerCase();

function distanceTo(user: SuggestionInput['user'], lat?: number | null, lng?: number | null): number | null {
  if (!user || typeof lat !== 'number' || typeof lng !== 'number') return null;
  return haversineMeters(user.lat, user.lng, lat, lng);
}

function fromLogged(r: Restaurant, user: SuggestionInput['user']): PlaceSuggestion {
  return {
    key: `logged-${r.id}`,
    target: { id: r.id, name: r.name, area: r.area, address: r.address, lat: r.lat, lng: r.lng },
    distanceMeters: distanceTo(user, r.lat, r.lng),
    logged: true,
  };
}

function fromExternal(p: ExternalNearbyPlace, user: SuggestionInput['user']): PlaceSuggestion {
  return {
    key: `ext-${p.externalPlaceId}`,
    target: {
      name: p.name,
      area: p.area,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      externalPlaceId: p.externalPlaceId,
    },
    distanceMeters: distanceTo(user, p.lat, p.lng) ?? p.distanceMeters,
    logged: false,
  };
}

/** Nearest first; unknown distances last; on a tie a logged place wins. Stable otherwise. */
function byDistance(a: PlaceSuggestion, b: PlaceSuggestion): number {
  const da = a.distanceMeters ?? Number.POSITIVE_INFINITY;
  const db = b.distanceMeters ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  return Number(b.logged) - Number(a.logged);
}

/** Two entries farther apart than this are different branches, even with the same name. */
const SAME_PLACE_METERS = 150;

function samePlace(a: SelectedRestaurantTarget, b: SelectedRestaurantTarget): boolean {
  if (norm(a.name) !== norm(b.name)) return false;
  if (typeof a.lat !== 'number' || typeof a.lng !== 'number' || typeof b.lat !== 'number' || typeof b.lng !== 'number') return true;
  return haversineMeters(a.lat, a.lng, b.lat, b.lng) <= SAME_PLACE_METERS;
}

/** Drops later entries that repeat an earlier place, so a logged place hides its map twin. */
function dedupe(list: PlaceSuggestion[]): PlaceSuggestion[] {
  const kept: PlaceSuggestion[] = [];
  for (const s of list) {
    if (!kept.some((k) => samePlace(k.target, s.target))) kept.push(s);
  }
  return kept;
}

/**
 * Restaurant rows for the log sheet. With no query: the closest places around the user, logged
 * ones first on a tie, falling back to recent places when location is unknown. With a query:
 * every name match (logged and from the map), nearest first, so the matching place you are
 * standing in leads even when another branch was logged before.
 */
export function rankPlaceSuggestions({ query, user, nearby, textMatches, restaurants }: SuggestionInput): PlaceSuggestion[] {
  const q = norm(query);
  // Logged places first so dedupe keeps them over a map result with the same name.
  if (q) {
    const logged = restaurants.filter((r) => norm(r.name).includes(q)).map((r) => fromLogged(r, user));
    const external = textMatches.map((p) => fromExternal(p, user));
    return dedupe([...logged, ...external]).sort(byDistance).slice(0, MAX_SUGGESTIONS);
  }

  const logged = (nearby?.loggedNearby ?? []).map((r) => ({ ...fromLogged(r, user), distanceMeters: distanceTo(user, r.lat, r.lng) ?? r.distanceMeters }));
  const external = (nearby?.externalNearby ?? []).map((p) => fromExternal(p, user));
  const around = dedupe([...logged, ...external]).sort(byDistance);
  if (around.length > 0) return around.slice(0, MAX_SUGGESTIONS);

  return restaurants.slice(0, MAX_SUGGESTIONS).map((r) => fromLogged(r, user));
}

/** The suggestion to select without asking: the user is inside it and nothing else is close. */
export function pickObviousPlace(suggestions: PlaceSuggestion[]): PlaceSuggestion | null {
  const [first, second] = suggestions;
  if (!first || first.distanceMeters === null || first.distanceMeters > AUTO_PICK_METERS) return null;
  if (second?.distanceMeters != null && second.distanceMeters - first.distanceMeters < AUTO_PICK_MARGIN_METERS) return null;
  return first;
}
