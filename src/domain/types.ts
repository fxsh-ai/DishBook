export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  rating: number | null;
  notes: string | null;
  photoUrl: string | null;
  loggedBy: string | null;
  eatenAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface Restaurant {
  id: string;
  name: string;
  area: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  externalPlaceId: string | null;
  googleRating?: number | null;
  googleReviewCount?: number | null;
  googleUrl?: string | null;
  yelpRating?: number | null;
  yelpReviewCount?: number | null;
  yelpUrl?: string | null;
  createdAt: number;
  updatedAt: number;
}

export const UNPLACED_RESTAURANT_ID = '__unplaced__';
export const UNPLACED_RESTAURANT_NAME = 'Needs a place';
export const UNPLACED_RESTAURANT_AREA = 'Unplaced';

export function isUnplacedRestaurant(
  restaurant: Pick<Restaurant, 'id' | 'externalPlaceId'> | null | undefined,
): boolean {
  if (!restaurant) return false;
  return restaurant.id === UNPLACED_RESTAURANT_ID || restaurant.externalPlaceId === UNPLACED_RESTAURANT_ID;
}

export function isGenericArea(area?: string | null): boolean {
  const norm = (area ?? '').trim().toLowerCase();
  return !norm || norm === 'unknown' || norm === 'other' || norm === 'nearby';
}

export interface RestaurantWithDishes extends Restaurant {
  dishCount: number;
  avgRating: number | null;
  topRating: number | null;
  lastEatenAt: number | null;
  dishes: Dish[];
}

export interface AreaSummary {
  area: string;
  restaurantCount: number;
  dishCount: number;
}

export interface RestaurantsResponse {
  restaurants: RestaurantWithDishes[];
  areas: AreaSummary[];
  totalRestaurants: number;
  totalDishes: number;
}

export interface LoggedNearbyRestaurant extends Restaurant {
  distanceMeters: number;
}

export interface ExternalNearbyPlace {
  externalPlaceId: string;
  name: string;
  area: string;
  address: string | null;
  lat: number;
  lng: number;
  distanceMeters: number;
}

export interface NearbyResponse {
  currentArea: string | null;
  loggedNearby: LoggedNearbyRestaurant[];
  externalNearby: ExternalNearbyPlace[];
  source: 'google' | 'osm' | 'local-only';
}

export type RatingTone = 'success' | 'accent' | 'neutral' | 'warning' | 'danger';

export interface RatingDefinition {
  value: 1 | 2 | 3 | 4 | 5;
  shortLabel: string;
  tone: RatingTone;
}

export const RATING_DEFINITIONS: readonly RatingDefinition[] = [
  { value: 1, shortLabel: 'Awful', tone: 'danger' },
  { value: 2, shortLabel: 'Skip', tone: 'warning' },
  { value: 3, shortLabel: 'Okay', tone: 'neutral' },
  { value: 4, shortLabel: 'Good', tone: 'neutral' },
  { value: 5, shortLabel: 'Get again', tone: 'success' },
] as const;

export function getRatingDefinition(rating: number): RatingDefinition {
  const rounded = Math.min(5, Math.max(1, Math.round(rating)));
  const found = RATING_DEFINITIONS.find((r) => r.value === rounded);
  return found ?? RATING_DEFINITIONS[2]!;
}

/** Drive-time chips on the list; Other lets the user set their own minutes. */
export const DRIVE_MINUTE_OPTIONS = [10, 20, 30] as const;

const METERS_PER_MILE = 1609.34;
/** Suburban driving at about 2.2 minutes a mile, the same model the cards use for "~X min". */
const DRIVE_MINUTES_PER_MILE = 2.2;

export function driveMinutesToMeters(minutes: number): number {
  return (minutes / DRIVE_MINUTES_PER_MILE) * METERS_PER_MILE;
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

export function formatDriveEstimate(meters: number): string {
  const miles = meters / METERS_PER_MILE;
  if (miles < 0.2) return 'Here';
  const mins = Math.max(1, Math.round(miles * DRIVE_MINUTES_PER_MILE));
  return `~${mins} min (${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi)`;
}

export function formatDistanceMeters(meters: number): string {
  if (meters < 120) return 'Here';
  const miles = meters / 1609.34;
  if (miles < 0.25) return `${Math.round(meters / 10) * 10}m`;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function formatShortDate(timestampMs: number): string {
  const diffDays = Math.floor((Date.now() - timestampMs) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(timestampMs));
}
