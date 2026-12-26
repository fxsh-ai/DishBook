import type { EnrichedRestaurantPatch } from './api';
import { getDishDisplayRating } from './family';
import type { OutboxItem } from './offlineStore';
import {
  isGenericArea,
  isUnplacedRestaurant,
  UNPLACED_RESTAURANT_AREA,
  UNPLACED_RESTAURANT_ID,
  UNPLACED_RESTAURANT_NAME,
  type Dish,
  type Restaurant,
  type RestaurantWithDishes,
} from './types';

function sortDishes(dishes: Dish[]): Dish[] {
  return [...dishes].sort((a, b) => {
    const aRating = getDishDisplayRating(a) ?? -1;
    const bRating = getDishDisplayRating(b) ?? -1;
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
    const score = getDishDisplayRating(d);
    if (score !== null) {
      sum += score;
      ratedCount += 1;
      if (topRating === null || score > topRating) topRating = score;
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

function isTempRestaurantId(id: string): boolean {
  return id.startsWith('temp-');
}

/** Merges a newly created dish and its restaurant into the in-memory list, replacing any optimistic temp IDs. */
export function mergeCreatedDish(
  restaurants: RestaurantWithDishes[],
  created: { dish: Dish; restaurant: Restaurant },
  tempIds?: { tempDishId?: string; tempRestaurantId?: string | null },
): RestaurantWithDishes[] {
  const tempDishId = tempIds?.tempDishId;
  const tempRestaurantId = tempIds?.tempRestaurantId;

  // Strip the temporary placeholder dish (and any emptied temporary restaurant) before merging the synced record.
  let base = restaurants;
  if (tempDishId || (tempRestaurantId && tempRestaurantId !== created.restaurant.id)) {
    base = restaurants
      .map((r) => {
        const isTempTarget = Boolean(tempRestaurantId && r.id === tempRestaurantId && r.id !== created.restaurant.id);
        const hasTempDish = Boolean(tempDishId && r.dishes.some((d) => d.id === tempDishId));
        if (!isTempTarget && !hasTempDish) return r;
        const remaining = tempDishId ? r.dishes.filter((d) => d.id !== tempDishId) : r.dishes;
        if (remaining.length === 0 && (isTempTarget || isTempRestaurantId(r.id) || isUnplacedRestaurant(r))) {
          return null;
        }
        return withComputedStats(r, remaining);
      })
      .filter((r): r is RestaurantWithDishes => r !== null);
  }

  const idx = base.findIndex((r) => r.id === created.restaurant.id);
  if (idx === -1) {
    return [withComputedStats(created.restaurant, [created.dish]), ...base];
  }
  const existing = base[idx];
  if (!existing) {
    return [withComputedStats(created.restaurant, [created.dish]), ...base];
  }
  const nextDishes = [
    created.dish,
    ...existing.dishes.filter((d) => d.id !== created.dish.id && (!tempDishId || d.id !== tempDishId)),
  ];
  const mergedRestaurant: Restaurant = {
    ...existing,
    ...created.restaurant,
    googleRating: created.restaurant.googleRating ?? existing.googleRating,
    googleReviewCount: created.restaurant.googleReviewCount ?? existing.googleReviewCount,
    googleUrl: created.restaurant.googleUrl ?? existing.googleUrl,
    yelpRating: created.restaurant.yelpRating ?? existing.yelpRating,
    yelpReviewCount: created.restaurant.yelpReviewCount ?? existing.yelpReviewCount,
    yelpUrl: created.restaurant.yelpUrl ?? existing.yelpUrl,
  };
  const merged = withComputedStats(mergedRestaurant, nextDishes);
  return base.map((r, i) => (i === idx ? merged : r));
}

/** Merges an updated dish into the in-memory list without a full refetch, handling restaurant moves and temp cleanup. */
export function mergeUpdatedDish(
  restaurants: RestaurantWithDishes[],
  updatedDish: Dish,
  movedToRestaurant?: Restaurant,
  tempIds?: { tempTargetRestaurantId?: string | null },
): RestaurantWithDishes[] {
  const tempTargetId = tempIds?.tempTargetRestaurantId ?? null;
  const sourceIdx = restaurants.findIndex((r) => r.dishes.some((d) => d.id === updatedDish.id));
  const sourceRestaurant = sourceIdx >= 0 ? restaurants[sourceIdx] ?? null : null;

  // Same restaurant update (normal case).
  if (sourceRestaurant && sourceRestaurant.id === updatedDish.restaurantId && !tempTargetId) {
    const nextDishes = sourceRestaurant.dishes.map((d) => (d.id === updatedDish.id ? updatedDish : d));
    const nextRestaurant: Restaurant = {
      ...sourceRestaurant,
      updatedAt: Math.max(sourceRestaurant.updatedAt, updatedDish.updatedAt),
    };
    const merged = withComputedStats(nextRestaurant, nextDishes);
    return restaurants.map((r, i) => (i === sourceIdx ? merged : r));
  }

  // Cross-restaurant move (e.g., assigning a place to an unplaced photo or resolving a temp target restaurant).
  const afterRemoval = restaurants
    .map((r) => {
      const isTempGhost =
        (tempTargetId !== null && r.id === tempTargetId && r.id !== updatedDish.restaurantId) ||
        (isTempRestaurantId(r.id) && r.id !== updatedDish.restaurantId);
      const hasDish = r.dishes.some((d) => d.id === updatedDish.id);
      if (!hasDish && !isTempGhost) return r;
      const remaining = hasDish ? r.dishes.filter((d) => d.id !== updatedDish.id) : r.dishes;
      if (remaining.length === 0 && (isUnplacedRestaurant(r) || isTempGhost)) return null;
      return withComputedStats(r, remaining);
    })
    .filter((r): r is RestaurantWithDishes => r !== null);

  const targetIdx = afterRemoval.findIndex((r) => r.id === updatedDish.restaurantId);
  const target = targetIdx >= 0 ? afterRemoval[targetIdx] : undefined;
  if (target) {
    const mergedTarget: Restaurant = movedToRestaurant
      ? {
          ...target,
          ...movedToRestaurant,
          googleRating: movedToRestaurant.googleRating ?? target.googleRating,
          googleReviewCount: movedToRestaurant.googleReviewCount ?? target.googleReviewCount,
          googleUrl: movedToRestaurant.googleUrl ?? target.googleUrl,
          yelpRating: movedToRestaurant.yelpRating ?? target.yelpRating,
          yelpReviewCount: movedToRestaurant.yelpReviewCount ?? target.yelpReviewCount,
          yelpUrl: movedToRestaurant.yelpUrl ?? target.yelpUrl,
          updatedAt: Math.max(target.updatedAt, movedToRestaurant.updatedAt, updatedDish.updatedAt),
        }
      : { ...target, updatedAt: Math.max(target.updatedAt, updatedDish.updatedAt) };
    const nextDishes = [updatedDish, ...target.dishes.filter((d) => d.id !== updatedDish.id)];
    const merged = withComputedStats(mergedTarget, nextDishes);
    return afterRemoval.map((r, i) => (i === targetIdx ? merged : r));
  }

  if (movedToRestaurant) {
    return [withComputedStats(movedToRestaurant, [updatedDish]), ...afterRemoval];
  }

  return afterRemoval;
}

/** Removes a deleted dish locally without a full refetch. */
export function mergeDeletedDish(
  restaurants: RestaurantWithDishes[],
  restaurantId: string,
  dishId: string,
): RestaurantWithDishes[] {
  return restaurants
    .map((r) => {
      if (r.id !== restaurantId) return r;
      const remaining = r.dishes.filter((d) => d.id !== dishId);
      if (remaining.length === 0 && isUnplacedRestaurant(r)) return null;
      return withComputedStats(r, remaining);
    })
    .filter((r): r is RestaurantWithDishes => r !== null);
}

/** Merges updated restaurant metadata locally without a full refetch. */
export function mergeUpdatedRestaurant(
  restaurants: RestaurantWithDishes[],
  restaurantId: string,
  patch: Partial<Restaurant>,
): RestaurantWithDishes[] {
  return restaurants.map((r) => {
    if (r.id !== restaurantId) return r;
    return withComputedStats({ ...r, ...patch }, r.dishes);
  });
}

/** Removes a deleted restaurant locally without a full refetch. */
export function mergeDeletedRestaurant(
  restaurants: RestaurantWithDishes[],
  restaurantId: string,
): RestaurantWithDishes[] {
  return restaurants.filter((r) => r.id !== restaurantId);
}

/** Applies enriched coordinates, area, and Google/Yelp ratings to restaurants in memory. */
export function mergeEnrichedRestaurants(
  restaurants: RestaurantWithDishes[],
  patches: EnrichedRestaurantPatch[],
): RestaurantWithDishes[] {
  if (patches.length === 0) return restaurants;
  const byId = new Map(patches.map((p) => [p.id, p]));
  let changed = false;
  const next = restaurants.map((r) => {
    const p = byId.get(r.id);
    if (!p) return r;
    changed = true;
    const nextArea = p.area && (isGenericArea(r.area) || !isGenericArea(p.area)) ? p.area : r.area;
    return {
      ...r,
      area: nextArea,
      lat: p.lat ?? r.lat,
      lng: p.lng ?? r.lng,
      address: p.address ?? r.address,
      googleRating: p.replaceRatings ? p.googleRating : (p.googleRating ?? r.googleRating ?? null),
      googleReviewCount: p.replaceRatings ? p.googleReviewCount : (p.googleReviewCount ?? r.googleReviewCount ?? null),
      googleUrl: p.googleUrl ?? r.googleUrl ?? null,
      yelpRating: p.replaceRatings ? p.yelpRating : (p.yelpRating ?? r.yelpRating ?? null),
      yelpReviewCount: p.replaceRatings ? p.yelpReviewCount : (p.yelpReviewCount ?? r.yelpReviewCount ?? null),
      yelpUrl: p.yelpUrl ?? r.yelpUrl ?? null,
    };
  });
  return changed ? next : restaurants;
}

/** Replays pending offline outbox items onto a restaurant list so offline edits survive reloads. */
export function applyOutboxToRestaurants(
  restaurants: RestaurantWithDishes[],
  items: OutboxItem[],
  createBlobUrl: (blob: Blob) => string = (blob) =>
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : '',
): RestaurantWithDishes[] {
  let state = restaurants;
  for (const item of items) {
    if (item.type === 'createDish') {
      const isUnplaced =
        item.payload.restaurantId === UNPLACED_RESTAURANT_ID ||
        (!item.payload.restaurantId && !item.payload.restaurantName);
      const targetId = isUnplaced
        ? UNPLACED_RESTAURANT_ID
        : (item.payload.restaurantId ?? item.tempRestaurantId ?? `temp-place-${item.id}`);
      const existingPlace = state.find((r) => r.id === targetId);
      const place: Restaurant = existingPlace
        ? { ...existingPlace, updatedAt: Math.max(existingPlace.updatedAt, item.createdAt) }
        : isUnplaced
          ? {
              id: UNPLACED_RESTAURANT_ID,
              name: UNPLACED_RESTAURANT_NAME,
              area: UNPLACED_RESTAURANT_AREA,
              address: null,
              lat: null,
              lng: null,
              externalPlaceId: UNPLACED_RESTAURANT_ID,
              createdAt: item.createdAt,
              updatedAt: item.createdAt,
            }
          : {
              id: targetId,
              name: item.payload.restaurantName || item.placeName,
              area: item.payload.restaurantArea || 'Unknown',
              address: item.payload.restaurantAddress ?? null,
              lat: item.payload.lat ?? null,
              lng: item.payload.lng ?? null,
              externalPlaceId: item.payload.externalPlaceId ?? null,
              createdAt: item.createdAt,
              updatedAt: item.createdAt,
            };
      const dish: Dish = {
        id: item.tempDishId,
        restaurantId: place.id,
        name: item.payload.name,
        rating: item.payload.rating,
        notes: item.payload.notes ?? null,
        photoUrl: item.photoBlob ? createBlobUrl(item.photoBlob) || null : null,
        loggedBy: item.payload.loggedBy ?? null,
        eatenAt: item.payload.eatenAt ?? item.createdAt,
        createdAt: item.createdAt,
        updatedAt: item.createdAt,
      };
      state = mergeCreatedDish(state, { dish, restaurant: place });
    } else if (item.type === 'updateDish') {
      const place = state.find((r) => r.id === item.restaurantId) ?? state.find((r) => r.dishes.some((d) => d.id === item.dishId));
      const existingDish = place?.dishes.find((d) => d.id === item.dishId);
      if (existingDish) {
        const nextPhotoUrl = item.photoBlob
          ? createBlobUrl(item.photoBlob) || existingDish.photoUrl
          : item.payload.removePhoto
            ? null
            : existingDish.photoUrl;

        let targetRestaurantId = existingDish.restaurantId;
        let movedRestaurant: Restaurant | undefined;
        if (item.payload.restaurantId && item.payload.restaurantId !== existingDish.restaurantId) {
          targetRestaurantId = item.payload.restaurantId;
        } else if (!item.payload.restaurantId && item.payload.restaurantName) {
          const tempTargetId = item.tempTargetRestaurantId ?? `temp-place-${item.id}`;
          targetRestaurantId = tempTargetId;
          movedRestaurant = {
            id: tempTargetId,
            name: item.payload.restaurantName,
            area: item.payload.restaurantArea || 'Unknown',
            address: item.payload.restaurantAddress ?? null,
            lat: item.payload.lat ?? null,
            lng: item.payload.lng ?? null,
            externalPlaceId: item.payload.externalPlaceId ?? null,
            createdAt: item.createdAt,
            updatedAt: item.createdAt,
          };
        }

        state = mergeUpdatedDish(
          state,
          {
            ...existingDish,
            restaurantId: targetRestaurantId,
            name: item.payload.name !== undefined ? item.payload.name : existingDish.name,
            rating: item.payload.rating !== undefined ? item.payload.rating : existingDish.rating,
            notes: item.payload.notes !== undefined ? item.payload.notes : existingDish.notes,
            loggedBy: item.payload.loggedBy !== undefined ? item.payload.loggedBy : existingDish.loggedBy,
            photoUrl: nextPhotoUrl,
            updatedAt: item.createdAt,
          },
          movedRestaurant,
        );
      }
    } else if (item.type === 'deleteDish') {
      state = mergeDeletedDish(state, item.restaurantId, item.dishId);
    } else if (item.type === 'updateRestaurant') {
      state = mergeUpdatedRestaurant(state, item.restaurantId, {
        ...item.payload,
        updatedAt: item.createdAt,
      });
    } else if (item.type === 'deleteRestaurant') {
      state = mergeDeletedRestaurant(state, item.restaurantId);
    }
  }
  return state;
}

