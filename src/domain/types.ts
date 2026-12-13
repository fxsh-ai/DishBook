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
  detailLabel: string;
  tone: RatingTone;
}

export const RATING_DEFINITIONS: readonly RatingDefinition[] = [
  { value: 5, shortLabel: 'Get again', detailLabel: '5: Get it again, loved it', tone: 'success' },
  { value: 4, shortLabel: 'Good', detailLabel: '4: Good, maybe try something else', tone: 'accent' },
  { value: 3, shortLabel: 'Okay', detailLabel: '3: Okay, nothing special', tone: 'neutral' },
  { value: 2, shortLabel: 'Skip', detailLabel: '2: Bad, do not get it', tone: 'warning' },
  { value: 1, shortLabel: 'Awful', detailLabel: '1: Inedible, never again', tone: 'danger' },
] as const;

export function getRatingDefinition(rating: number): RatingDefinition {
  const found = RATING_DEFINITIONS.find((r) => r.value === rating);
  return found ?? RATING_DEFINITIONS[2]!;
}

export function formatDistanceMeters(meters: number): string {
  if (meters < 100) return 'Here';
  if (meters < 1000) return `${Math.round(meters / 10) * 10}m`;
  return `${(meters / 1000).toFixed(1)}km`;
}

export function formatShortDate(timestampMs: number): string {
  const diffDays = Math.floor((Date.now() - timestampMs) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(timestampMs));
}
