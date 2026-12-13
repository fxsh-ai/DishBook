export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  rating: number;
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
  createdAt: number;
  updatedAt: number;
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
  const found = RATING_DEFINITIONS.find((r) => r.value === rating);
  return found ?? RATING_DEFINITIONS[2]!;
}

export interface DriveRadiusOption {
  value: '5' | '10' | '20' | '30';
  label: string;
  maxMeters: number;
}

// Suburban driving speed approximations (~25-35 mph)
export const DRIVE_RADIUS_OPTIONS: readonly DriveRadiusOption[] = [
  { value: '5', label: '5 min', maxMeters: 3_500 },
  { value: '10', label: '10 min', maxMeters: 8_500 },
  { value: '20', label: '20 min', maxMeters: 19_000 },
  { value: '30', label: '30 min', maxMeters: 32_000 },
] as const;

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
  const miles = meters / 1609.34;
  if (miles < 0.2) return 'Here';
  const mins = Math.max(1, Math.round(miles * 2.2));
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
