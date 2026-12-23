import type { Env } from './env.ts';

const MAX_D1_PHOTO_BYTES = 700 * 1024; // ~700 KB binary -> ~933 KB base64, safely under D1 1 MB row limit

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function ensureDishPhotosTable(env: Env): Promise<void> {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS dish_photos_v2 (dish_id TEXT PRIMARY KEY, mime_type TEXT NOT NULL, data_b64 TEXT NOT NULL)',
  ).run();
}

export function prepareSaveDishPhotoStatement(
  env: Env,
  dishId: string,
  mimeType: string,
  bytes: Uint8Array,
): { ok: true; statement: D1PreparedStatement } | { ok: false; error: string } {
  if (bytes.byteLength > MAX_D1_PHOTO_BYTES) {
    return { ok: false, error: 'Photo is too large after compression (max 700 KB).' };
  }
  const b64 = bytesToBase64(bytes);
  return {
    ok: true,
    statement: env.DB.prepare(
      'INSERT OR REPLACE INTO dish_photos_v2 (dish_id, mime_type, data_b64) VALUES (?, ?, ?)',
    ).bind(dishId, mimeType, b64),
  };
}

export function prepareDeleteDishPhotoStatement(env: Env, dishId: string): D1PreparedStatement {
  return env.DB.prepare('DELETE FROM dish_photos_v2 WHERE dish_id = ?').bind(dishId);
}

/** Runs a D1 write touching dish_photos_v2 without a hot-path DDL round trip, creating the table lazily if absent. */
export async function runWithPhotoTableFallback<T>(env: Env, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureDishPhotosTable(env);
      return await fn();
    }
    throw err;
  }
}

export async function saveDishPhoto(
  env: Env,
  dishId: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const prepared = prepareSaveDishPhotoStatement(env, dishId, mimeType, bytes);
  if (!prepared.ok) return prepared;
  await runWithPhotoTableFallback(env, () => prepared.statement.run());
  return { ok: true };
}

export async function readDishPhoto(
  env: Env,
  dishId: string,
): Promise<{ mimeType: string; bytes: Uint8Array } | null> {
  // Pure SELECT without DDL so concurrent thumbnail loads never contend on a SQLite schema write lock.
  try {
    const row = await env.DB.prepare('SELECT mime_type, data_b64 FROM dish_photos_v2 WHERE dish_id = ?')
      .bind(dishId)
      .first<{ mime_type: string; data_b64: string }>();
    if (!row || !row.data_b64) return null;
    return { mimeType: row.mime_type || 'image/jpeg', bytes: base64ToBytes(row.data_b64) };
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) return null;
    throw err;
  }
}

export async function deleteDishPhoto(env: Env, dishId: string): Promise<void> {
  await runWithPhotoTableFallback(env, () => prepareDeleteDishPhotoStatement(env, dishId).run());
}

export async function deletePhotosForRestaurant(env: Env, restaurantId: string): Promise<void> {
  await ensureDishPhotosTable(env);
  await env.DB.prepare(
    'DELETE FROM dish_photos_v2 WHERE dish_id IN (SELECT id FROM dishes WHERE restaurant_id = ?)',
  )
    .bind(restaurantId)
    .run();
}
