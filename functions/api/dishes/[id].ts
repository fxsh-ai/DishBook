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
import {
  clearDishUnrated,
  ensureDishUnratedTable,
  isDishUnrated,
  isRatingNotNullConstraintError,
  prepareClearDishUnratedStatement,
  prepareMarkDishUnratedStatement,
  UNRATED_SENTINEL_RATING,
} from '../_lib/unratedStore.ts';
import { readExternalRating } from '../_lib/externalRatings.ts';
import {
  findOrCreateRestaurant,
  mapDishRow,
  mapRestaurantRow,
  type DishRow,
  type RestaurantRow,
} from '../_lib/records.ts';
import { detectVerifiedImageMime, extensionForImageMime, MAX_PHOTO_BYTES } from '../_lib/uploadValidation.ts';

const patchDishSchema = z.object({
  restaurantId: z.string().trim().min(1).max(100).optional(),
  restaurantName: z.string().trim().min(1).max(120).optional(),
  restaurantArea: z.string().trim().min(1).max(80).optional(),
  restaurantAddress: z.string().trim().max(240).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  externalPlaceId: z.string().trim().max(200).optional().nullable(),
  name: z.string().trim().max(120).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  loggedBy: z.string().trim().max(240).nullable().optional(),
  removePhoto: z.boolean().optional(),
});

type MultipartEntry = string | File | null;

function parseOptionalFormString(raw: MultipartEntry): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalFormNumber(raw: MultipartEntry): number | null | undefined {
  if (raw === null) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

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
      restaurantId: parseOptionalFormString(form.get('restaurantId')),
      restaurantName: parseOptionalFormString(form.get('restaurantName')),
      restaurantArea: parseOptionalFormString(form.get('restaurantArea')),
      restaurantAddress: form.has('restaurantAddress')
        ? parseOptionalFormString(form.get('restaurantAddress')) ?? null
        : undefined,
      lat: parseOptionalFormNumber(form.get('lat')),
      lng: parseOptionalFormNumber(form.get('lng')),
      externalPlaceId: form.has('externalPlaceId')
        ? parseOptionalFormString(form.get('externalPlaceId')) ?? null
        : undefined,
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
  let nextRestaurantId = existing.restaurant_id;
  let movedRestaurant: RestaurantRow | null = null;

  if (parsed.data.restaurantId && parsed.data.restaurantId !== existing.restaurant_id) {
    const found = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?')
      .bind(parsed.data.restaurantId)
      .first<RestaurantRow>();
    if (!found) return errorResponse('Restaurant not found', 404);
    nextRestaurantId = found.id;
    movedRestaurant = found;
  } else if (!parsed.data.restaurantId && parsed.data.restaurantName) {
    const found = await findOrCreateRestaurant(
      env,
      {
        name: parsed.data.restaurantName,
        area: parsed.data.restaurantArea || 'Other',
        address: parsed.data.restaurantAddress,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        externalPlaceId: parsed.data.externalPlaceId,
      },
      now,
    );
    nextRestaurantId = found.restaurant.id;
    movedRestaurant = found.restaurant;
  }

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

  const existingUnrated = await isDishUnrated(env, id);
  const effectiveExistingRating = existingUnrated ? null : existing.rating;

  const nextName = parsed.data.name !== undefined ? parsed.data.name : existing.name;
  const nextRating = parsed.data.rating !== undefined ? parsed.data.rating : effectiveExistingRating;
  const nextNotes = parsed.data.notes !== undefined ? parsed.data.notes || null : existing.notes;
  const nextLoggedBy = parsed.data.loggedBy !== undefined ? parsed.data.loggedBy || null : existing.logged_by;

  const buildUpdateDishStmt = (ratingValue: number | null) =>
    nextRestaurantId !== existing.restaurant_id
      ? env.DB.prepare(
          `UPDATE dishes
           SET restaurant_id = ?, name = ?, rating = ?, notes = ?, photo_key = ?, photo_mime = ?, logged_by = ?, updated_at = ?
           WHERE id = ?`,
        ).bind(nextRestaurantId, nextName, ratingValue, nextNotes, photoKey, photoMime, nextLoggedBy, now, id)
      : env.DB.prepare(
          `UPDATE dishes
           SET name = ?, rating = ?, notes = ?, photo_key = ?, photo_mime = ?, logged_by = ?, updated_at = ?
           WHERE id = ?`,
        ).bind(nextName, ratingValue, nextNotes, photoKey, photoMime, nextLoggedBy, now, id);

  const updateRestaurantStmt = env.DB.prepare('UPDATE restaurants SET updated_at = ? WHERE id = ?').bind(
    now,
    nextRestaurantId,
  );

  const runBatch = (stmts: D1PreparedStatement[]) =>
    photoStmt ? runWithPhotoTableFallback(env, () => env.DB.batch(stmts)) : env.DB.batch(stmts);

  const primaryStmts: D1PreparedStatement[] = [];
  if (photoStmt) primaryStmts.push(photoStmt);
  primaryStmts.push(buildUpdateDishStmt(nextRating));
  if (existingUnrated && nextRating !== null) {
    primaryStmts.push(prepareClearDishUnratedStatement(env, id));
  }
  primaryStmts.push(updateRestaurantStmt);

  let markedUnratedFallback = false;
  try {
    await runBatch(primaryStmts);
  } catch (err) {
    if (nextRating === null && isRatingNotNullConstraintError(err)) {
      await ensureDishUnratedTable(env);
      markedUnratedFallback = true;
      const fallbackStmts = photoStmt
        ? [
            photoStmt,
            buildUpdateDishStmt(UNRATED_SENTINEL_RATING),
            prepareMarkDishUnratedStatement(env, id),
            updateRestaurantStmt,
          ]
        : [
            buildUpdateDishStmt(UNRATED_SENTINEL_RATING),
            prepareMarkDishUnratedStatement(env, id),
            updateRestaurantStmt,
          ];
      await runBatch(fallbackStmts);
    } else {
      throw err;
    }
  }

  if (nextRating !== null && !existingUnrated) {
    await clearDishUnrated(env, id);
  } else if (existingUnrated && nextRating === null && !markedUnratedFallback) {
    await clearDishUnrated(env, id);
  }

  const updated: DishRow = {
    ...existing,
    restaurant_id: nextRestaurantId,
    name: nextName,
    rating: nextRating,
    notes: nextNotes,
    photo_key: photoKey,
    photo_mime: photoMime,
    logged_by: nextLoggedBy,
    updated_at: now,
  };

  if (movedRestaurant) {
    const extRating = await readExternalRating(env, movedRestaurant.id);
    return jsonResponse({
      dish: mapDishRow(updated),
      restaurant: mapRestaurantRow({ ...movedRestaurant, updated_at: now }, extRating),
    });
  }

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
  await clearDishUnrated(env, id);
  await env.DB.prepare('DELETE FROM dishes WHERE id = ?').bind(id).run();

  return jsonResponse({ deleted: true, id });
};
