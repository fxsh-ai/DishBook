import {
  haversineMeters,
  isUnplacedRestaurant,
  type ExternalNearbyPlace,
  type NearbyResponse,
  type Restaurant,
} from './types';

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

export const MAX_SUGGESTIONS = 5;
/** Typed matches show in a small scroll area, so a few more fit. */
export const MAX_TYPED_SUGGESTIONS = 8;
/** Within this the phone is standing in (or at the door of) the place. */
export const AUTO_PICK_METERS = 75;
/** The runner-up must be this much farther before the nearest counts as clearly the one. */
export const AUTO_PICK_MARGIN_METERS = 25;
/** Prefer places genuinely close by (~0.3 mi); widen to 2.5 km only when nothing is that close. */
export const LOGGED_NEARBY_METERS = 400;
export const NEARBY_CUTOFF_METERS = 500;
export const EXTENDED_NEARBY_CUTOFF_METERS = 2500;
/** When the nearest place is this close the user is sitting in it or on its block... */
export const AT_A_PLACE_METERS = 150;
/** ...so nothing farther than this (about 0.1 mi) is worth showing. */
export const AT_A_PLACE_CUTOFF_METERS = 160;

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
  if (typeof a.lat !== 'number' || typeof a.lng !== 'number' || typeof b.lat !== 'number' || typeof b.lng !== 'number')
    return true;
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
 * Restaurant rows for the log sheet. With no query: the closest places around the user from the
 * map, plus logged places when nearby; when the nearest is very close, far places drop out;
 * when nothing is within 500m (such as suburban plazas), widens to 2.5km. With a query:
 * name matches across logged places, nearby map places, and live location-biased text search,
 * nearest first.
 */
export function rankPlaceSuggestions({
  query,
  user,
  nearby,
  textMatches,
  restaurants,
}: SuggestionInput): PlaceSuggestion[] {
  const realRestaurants = restaurants.filter((r) => !isUnplacedRestaurant(r));
  const q = norm(query);
  // Logged places first so dedupe keeps them over a map result with the same name.
  if (q) {
    const logged = realRestaurants
      .filter((r) => norm(r.name).includes(q) || norm(r.area).includes(q))
      .map((r) => fromLogged(r, user));
    const nearbyMatching = (nearby?.externalNearby ?? [])
      .filter((p) => norm(p.name).includes(q) || norm(p.area).includes(q))
      .map((p) => fromExternal(p, user));
    const external = textMatches.map((p) => fromExternal(p, user));
    const matches = dedupe([...logged, ...nearbyMatching, ...external]).sort(byDistance);
    const here = matches.filter((s) => s.distanceMeters !== null && s.distanceMeters <= AT_A_PLACE_CUTOFF_METERS);
    return (here.length ? here : matches).slice(0, MAX_TYPED_SUGGESTIONS);
  }

  // Without a location, show no unasked suggestions so the log sheet stays compact without scrolling.
  if (!user) return [];

  const loggedAll = (nearby?.loggedNearby ?? [])
    .filter((r) => !isUnplacedRestaurant(r))
    .map((r) => ({ ...fromLogged(r, user), distanceMeters: distanceTo(user, r.lat, r.lng) ?? r.distanceMeters }));
  const externalAll = (nearby?.externalNearby ?? []).map((p) => fromExternal(p, user));

  const closeLogged = loggedAll.filter((s) => s.distanceMeters <= LOGGED_NEARBY_METERS);
  const closeExternal = externalAll.filter(
    (s) => s.distanceMeters !== null && s.distanceMeters <= NEARBY_CUTOFF_METERS,
  );
  const closeAround = dedupe([...closeLogged, ...closeExternal]).sort(byDistance);

  if (closeAround.length > 0) {
    const nearest = closeAround[0]?.distanceMeters;
    const atAPlace = nearest != null && nearest <= AT_A_PLACE_METERS;
    return closeAround
      .filter((s) => !atAPlace || (s.distanceMeters ?? Infinity) <= AT_A_PLACE_CUTOFF_METERS)
      .slice(0, MAX_SUGGESTIONS);
  }

  // Suburban or coarse GPS fallback: suggest places up to 2.5km when nothing is within 500m.
  const wider = dedupe([...loggedAll, ...externalAll])
    .filter((s) => s.distanceMeters !== null && s.distanceMeters <= EXTENDED_NEARBY_CUTOFF_METERS)
    .sort(byDistance);
  return wider.slice(0, MAX_SUGGESTIONS);
}

/** The suggestion to select without asking: the user is inside it and nothing else is close. */
export function pickObviousPlace(suggestions: PlaceSuggestion[]): PlaceSuggestion | null {
  const [first, second] = suggestions;
  if (!first || first.distanceMeters === null || first.distanceMeters > AUTO_PICK_METERS) return null;
  if (second?.distanceMeters != null && second.distanceMeters - first.distanceMeters < AUTO_PICK_MARGIN_METERS)
    return null;
  return first;
}

