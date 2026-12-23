import { z } from 'zod';
import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse, jsonResponse, verifySameOrigin } from '../_lib/http.ts';
import {
  deleteDishPhoto,
  prepareDeleteDishPhotoStatement,
  prepareSaveDishPhotoStatement,
  runWithPhotoTableFallback,
} from '../_lib/photoStore.ts';
import { mapDishRow, type DishRow } from '../_lib/records.ts';
import { detectVerifiedImageMime, extensionForImageMime, MAX_PHOTO_BYTES } from '../_lib/uploadValidation.ts';

const patchDishSchema = z.object({
  name: z.string().trim().max(120).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  loggedBy: z.string().trim().max(240).nullable().optional(),
  removePhoto: z.boolean().optional(),
});

function getParamId(params: Record<string, string | string[] | undefined>): string | null {
  const raw = params.id;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  return raw.trim();
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Dish ID is required', 400);

  const existing = await env.DB.prepare('SELECT * FROM dishes WHERE id = ?').bind(id).first<DishRow>();
  if (!existing) return errorResponse('Dish not found', 404);

  const contentType = request.headers.get('Content-Type') ?? '';
  let rawFields: Record<string, unknown>;
  let nextPhotoBytes: Uint8Array | null = null;
  let nextPhotoMime: ReturnType<typeof detectVerifiedImageMime> = null;

  if (contentType.includes('multipart/form-data')) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorResponse('Invalid multipart form data', 400);
    }

    const photoEntry = form.get('photo');
    if (photoEntry && typeof photoEntry !== 'string' && photoEntry.size > 0) {
      if (photoEntry.size > MAX_PHOTO_BYTES) {
        return errorResponse('Photo exceeds 5 MB limit', 413);
      }
      const buf = await photoEntry.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const mime = detectVerifiedImageMime(bytes);
      if (!mime) {
        return errorResponse('Unsupported photo format. Use JPEG, PNG, or WebP.', 422);
      }
      nextPhotoBytes = bytes;
      nextPhotoMime = mime;
    }

    const ratingRaw = form.get('rating');
    rawFields = {
      name: typeof form.get('name') === 'string' ? (form.get('name') as string).trim() : undefined,
      rating:
        ratingRaw === null
          ? undefined
          : typeof ratingRaw === 'string' && ratingRaw.trim() === ''
            ? null
            : Number(ratingRaw),
      notes: form.has('notes') ? ((form.get('notes') as string) || '').trim() || null : undefined,
      loggedBy: form.has('loggedBy') ? ((form.get('loggedBy') as string) || '').trim() || null : undefined,
      removePhoto: form.get('removePhoto') === 'true',
    };
  } else {
    try {
      rawFields = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse('Invalid JSON body', 400);
    }
  }

  const parsed = patchDishSchema.safeParse(rawFields);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first ? `${first.path.join('.')}: ${first.message}` : 'Validation failed';
    return errorResponse(detail, 422);
  }

  const now = Date.now();
  let photoKey = existing.photo_key;
  let photoMime = existing.photo_mime;

  let photoStmt: D1PreparedStatement | null = null;
  if (nextPhotoBytes && nextPhotoMime) {
    photoKey = `dishes/${id}-${now}.${extensionForImageMime(nextPhotoMime)}`;
    photoMime = nextPhotoMime;
    const prepared = prepareSaveDishPhotoStatement(env, id, nextPhotoMime, nextPhotoBytes);
    if (!prepared.ok) {
      return errorResponse(prepared.error, 413);
    }
    photoStmt = prepared.statement;
  } else if (parsed.data.removePhoto) {
    photoKey = null;
    photoMime = null;
    photoStmt = prepareDeleteDishPhotoStatement(env, id);
  }

  const nextName = parsed.data.name !== undefined ? parsed.data.name : existing.name;
  const nextRating = parsed.data.rating !== undefined ? parsed.data.rating : existing.rating;
  const nextNotes = parsed.data.notes !== undefined ? parsed.data.notes || null : existing.notes;
  const nextLoggedBy = parsed.data.loggedBy !== undefined ? parsed.data.loggedBy || null : existing.logged_by;

  const updateDishStmt = env.DB.prepare(
    `UPDATE dishes
     SET name = ?, rating = ?, notes = ?, photo_key = ?, photo_mime = ?, logged_by = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(nextName, nextRating, nextNotes, photoKey, photoMime, nextLoggedBy, now, id);

  const updateRestaurantStmt = env.DB.prepare('UPDATE restaurants SET updated_at = ? WHERE id = ?').bind(
    now,
    existing.restaurant_id,
  );

  const batchStmts = photoStmt
    ? [photoStmt, updateDishStmt, updateRestaurantStmt]
    : [updateDishStmt, updateRestaurantStmt];
  if (photoStmt) {
    await runWithPhotoTableFallback(env, () => env.DB.batch(batchStmts));
  } else {
    await env.DB.batch(batchStmts);
  }

  const updated: DishRow = {
    ...existing,
    name: nextName,
    rating: nextRating,
    notes: nextNotes,
    photo_key: photoKey,
    photo_mime: photoMime,
    logged_by: nextLoggedBy,
    updated_at: now,
  };

  return jsonResponse({ dish: mapDishRow(updated) });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Dish ID is required', 400);

  const existing = await env.DB.prepare('SELECT id, photo_key FROM dishes WHERE id = ?')
    .bind(id)
    .first<{ id: string; photo_key: string | null }>();
  if (!existing) return errorResponse('Dish not found', 404);

  await deleteDishPhoto(env, id);
  await env.DB.prepare('DELETE FROM dishes WHERE id = ?').bind(id).run();

  return jsonResponse({ deleted: true, id });
};
