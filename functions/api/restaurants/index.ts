import { z } from 'zod';
import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { readAllExternalRatings } from '../_lib/externalRatings.ts';
import { jsonResponse, readJsonBody, verifySameOrigin } from '../_lib/http.ts';
import { ensureNoteDatesBackfilled } from '../_lib/noteDateBackfill.ts';
import { applyUnratedMask, readUnratedDishIds } from '../_lib/unratedStore.ts';
import {
  attachDishesToRestaurant,
  findOrCreateRestaurant,
  mapRestaurantRow,
  UNPLACED_RESTAURANT_ID,
  type DishRow,
  type RestaurantRow,
} from '../_lib/records.ts';

const createRestaurantSchema = z.object({
  name: z.string().trim().min(1, 'Restaurant name is required').max(120),
  area: z.string().trim().min(1, 'Area is required').max(80),
  address: z.string().trim().max(240).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  externalPlaceId: z.string().trim().max(200).optional().nullable(),
});

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  await ensureNoteDatesBackfilled(env);

  const url = new URL(request.url);
  const query = url.searchParams.get('q')?.trim().toLowerCase() ?? '';
  const areaFilter = url.searchParams.get('area')?.trim().toLowerCase() ?? '';
  const sort = url.searchParams.get('sort') === 'rating' ? 'rating' : 'recent';
  const minRatingRaw = Number(url.searchParams.get('minRating') ?? '0');
  const minRating = Number.isInteger(minRatingRaw) && minRatingRaw >= 1 && minRatingRaw <= 5 ? minRatingRaw : 0;

  const [restaurantResult, dishResult, ratingsMap, unratedIds] = await Promise.all([
    env.DB.prepare('SELECT * FROM restaurants ORDER BY updated_at DESC').all<RestaurantRow>(),
    env.DB.prepare('SELECT * FROM dishes ORDER BY rating DESC, eaten_at DESC').all<DishRow>(),
    readAllExternalRatings(env),
    readUnratedDishIds(env),
  ]);

  const allRestaurants = restaurantResult.results ?? [];
  const allDishes = applyUnratedMask(dishResult.results ?? [], unratedIds);

  const dishesByRestaurant = new Map<string, DishRow[]>();
  for (const dish of allDishes) {
    const bucket = dishesByRestaurant.get(dish.restaurant_id);
    if (bucket) bucket.push(dish);
    else dishesByRestaurant.set(dish.restaurant_id, [dish]);
  }

  // Compute area counts across all logged restaurants so area filter chips always show full options.
  const areaCounts = new Map<string, { area: string; restaurantCount: number; dishCount: number }>();
  let totalRealRestaurants = 0;
  for (const r of allRestaurants) {
    if (r.id === UNPLACED_RESTAURANT_ID || r.external_place_id === UNPLACED_RESTAURANT_ID) continue;
    totalRealRestaurants += 1;
    const key = r.area.toLowerCase();
    const countDishes = dishesByRestaurant.get(r.id)?.length ?? 0;
    const existing = areaCounts.get(key);
    if (existing) {
      existing.restaurantCount += 1;
      existing.dishCount += countDishes;
    } else {
      areaCounts.set(key, { area: r.area, restaurantCount: 1, dishCount: countDishes });
    }
  }

  let hydrated = allRestaurants
    .filter((r) => {
      if (r.id === UNPLACED_RESTAURANT_ID || r.external_place_id === UNPLACED_RESTAURANT_ID) {
        return (dishesByRestaurant.get(r.id)?.length ?? 0) > 0;
      }
      return true;
    })
    .map((r) => attachDishesToRestaurant(r, dishesByRestaurant.get(r.id) ?? [], ratingsMap.get(r.id)));

  if (areaFilter) {
    hydrated = hydrated.filter((r) => r.area.toLowerCase() === areaFilter);
  }

  if (minRating > 0) {
    hydrated = hydrated
      .map((r) => ({
        ...r,
        dishes: r.dishes.filter((d) => d.rating !== null && d.rating >= minRating),
      }))
      .filter((r) => r.dishes.length > 0);
  }

  if (query) {
    hydrated = hydrated.filter((r) => {
      if (r.name.toLowerCase().includes(query)) return true;
      if (r.area.toLowerCase().includes(query)) return true;
      if (r.address && r.address.toLowerCase().includes(query)) return true;
      return r.dishes.some(
        (d) =>
          d.name.toLowerCase().includes(query) ||
          (d.notes && d.notes.toLowerCase().includes(query)),
      );
    });
  }

  if (sort === 'rating') {
    hydrated.sort((a, b) => {
      const topDiff = (b.topRating ?? 0) - (a.topRating ?? 0);
      if (topDiff !== 0) return topDiff;
      const avgDiff = (b.avgRating ?? 0) - (a.avgRating ?? 0);
      if (avgDiff !== 0) return avgDiff;
      return (b.lastEatenAt ?? b.updatedAt) - (a.lastEatenAt ?? a.updatedAt);
    });
  } else {
    hydrated.sort((a, b) => (b.lastEatenAt ?? b.updatedAt) - (a.lastEatenAt ?? a.updatedAt));
  }

  const areas = [...areaCounts.values()].sort(
    (a, b) => b.restaurantCount - a.restaurantCount || a.area.localeCompare(b.area),
  );

  return jsonResponse({
    restaurants: hydrated,
    areas,
    totalRestaurants: totalRealRestaurants,
    totalDishes: allDishes.length,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const parsed = await readJsonBody(request, createRestaurantSchema);
  if (!parsed.ok) return parsed.response;

  const { restaurant, created } = await findOrCreateRestaurant(env, parsed.data);
  return jsonResponse({ restaurant: mapRestaurantRow(restaurant), created }, created ? 201 : 200);
};
