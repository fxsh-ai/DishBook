import type { Env } from './env.ts';
import type { DishRow } from './records.ts';

/**
 * Fallback storage for unrated dishes on D1 instances where 0003_nullable_rating.sql
 * has not been applied yet (so dishes.rating still has NOT NULL CHECK (rating BETWEEN 1 AND 5)).
 */
export const UNRATED_SENTINEL_RATING = 3;

export function isRatingNotNullConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /NOT NULL constraint failed.*dishes\.rating|NOT NULL constraint failed.*rating|CHECK constraint failed/i.test(
    err.message,
  );
}

export async function ensureDishUnratedTable(env: Env): Promise<void> {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS dish_unrated (dish_id TEXT PRIMARY KEY)').run();
}

export function prepareMarkDishUnratedStatement(env: Env, dishId: string): D1PreparedStatement {
  return env.DB.prepare('INSERT OR REPLACE INTO dish_unrated (dish_id) VALUES (?)').bind(dishId);
}

export function prepareClearDishUnratedStatement(env: Env, dishId: string): D1PreparedStatement {
  return env.DB.prepare('DELETE FROM dish_unrated WHERE dish_id = ?').bind(dishId);
}

export async function readUnratedDishIds(env: Env): Promise<Set<string>> {
  const ids = new Set<string>();
  try {
    const res = await env.DB.prepare('SELECT dish_id FROM dish_unrated').all<{ dish_id: string }>();
    for (const row of res.results ?? []) {
      if (row.dish_id) ids.add(row.dish_id);
    }
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return ids;
    }
    throw err;
  }
  return ids;
}

export async function isDishUnrated(env: Env, dishId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare('SELECT dish_id FROM dish_unrated WHERE dish_id = ?')
      .bind(dishId)
      .first<{ dish_id: string }>();
    return Boolean(row);
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return false;
    }
    throw err;
  }
}

export async function clearDishUnrated(env: Env, dishId: string): Promise<void> {
  try {
    await env.DB.prepare('DELETE FROM dish_unrated WHERE dish_id = ?').bind(dishId).run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) return;
    throw err;
  }
}

export async function clearUnratedForRestaurant(env: Env, restaurantId: string): Promise<void> {
  try {
    await env.DB.prepare('DELETE FROM dish_unrated WHERE dish_id IN (SELECT id FROM dishes WHERE restaurant_id = ?)')
      .bind(restaurantId)
      .run();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) return;
    throw err;
  }
}

export function applyUnratedMask(rows: DishRow[], unratedIds: ReadonlySet<string>): DishRow[] {
  if (unratedIds.size === 0) return rows;
  const masked = rows.map((row) => (unratedIds.has(row.id) ? { ...row, rating: null } : row));
  masked.sort((a, b) => {
    if (a.rating === null && b.rating !== null) return 1;
    if (a.rating !== null && b.rating === null) return -1;
    const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return b.eaten_at - a.eaten_at;
  });
  return masked;
}
