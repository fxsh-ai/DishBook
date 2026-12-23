import type { Dish, Restaurant, RestaurantWithDishes } from './types';

function sortDishes(dishes: Dish[]): Dish[] {
  return [...dishes].sort((a, b) => {
    const aRating = a.rating ?? -1;
    const bRating = b.rating ?? -1;
    return bRating - aRating || b.eatenAt - a.eatenAt;
  });
}

function withComputedStats(restaurant: Restaurant, dishes: Dish[]): RestaurantWithDishes {
  const ordered = sortDishes(dishes);
  let sum = 0;
  let ratedCount = 0;
  let topRating: number | null = null;
  let lastEatenAt: number | null = null;

  for (const d of ordered) {
    if (d.rating !== null) {
      sum += d.rating;
      ratedCount += 1;
      if (topRating === null || d.rating > topRating) topRating = d.rating;
    }
    if (lastEatenAt === null || d.eatenAt > lastEatenAt) lastEatenAt = d.eatenAt;
  }

  return {
    ...restaurant,
    dishCount: ordered.length,
    avgRating: ratedCount > 0 ? Math.round((sum / ratedCount) * 10) / 10 : null,
    topRating,
    lastEatenAt,
    dishes: ordered,
  };
}

/** Merges a newly created dish and its restaurant into the in-memory list without a full refetch. */
export function mergeCreatedDish(
  restaurants: RestaurantWithDishes[],
  created: { dish: Dish; restaurant: Restaurant },
): RestaurantWithDishes[] {
  const idx = restaurants.findIndex((r) => r.id === created.restaurant.id);
  if (idx === -1) {
    return [withComputedStats(created.restaurant, [created.dish]), ...restaurants];
  }
  const existing = restaurants[idx]!;
  const nextDishes = [created.dish, ...existing.dishes.filter((d) => d.id !== created.dish.id)];
  const merged = withComputedStats(created.restaurant, nextDishes);
  return restaurants.map((r, i) => (i === idx ? merged : r));
}

/** Merges an updated dish into the in-memory list without a full refetch. */
export function mergeUpdatedDish(restaurants: RestaurantWithDishes[], updatedDish: Dish): RestaurantWithDishes[] {
  const idx = restaurants.findIndex((r) => r.id === updatedDish.restaurantId);
  if (idx === -1) return restaurants;
  const existing = restaurants[idx]!;
  const nextDishes = existing.dishes.map((d) => (d.id === updatedDish.id ? updatedDish : d));
  const nextRestaurant: Restaurant = {
    id: existing.id,
    name: existing.name,
    area: existing.area,
    address: existing.address,
    lat: existing.lat,
    lng: existing.lng,
    externalPlaceId: existing.externalPlaceId,
    createdAt: existing.createdAt,
    updatedAt: Math.max(existing.updatedAt, updatedDish.updatedAt),
  };
  const merged = withComputedStats(nextRestaurant, nextDishes);
  return restaurants.map((r, i) => (i === idx ? merged : r));
}
