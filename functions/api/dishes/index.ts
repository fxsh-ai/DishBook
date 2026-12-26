import { z } from 'zod';
import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse, jsonResponse, verifySameOrigin } from '../_lib/http.ts';
import { prepareSaveDishPhotoStatement, runWithPhotoTableFallback } from '../_lib/photoStore.ts';
import {
  ensureDishUnratedTable,
  isRatingNotNullConstraintError,
  prepareMarkDishUnratedStatement,
  UNRATED_SENTINEL_RATING,
} from '../_lib/unratedStore.ts';
import {
  ensureUnplacedRestaurant,
  findOrCreateRestaurant,
  mapDishRow,
  mapRestaurantRow,
  UNPLACED_RESTAURANT_ID,
  type DishRow,
  type RestaurantRow,
} from '../_lib/records.ts';
import {
  detectVerifiedImageMime,
  extensionForImageMime,
  MAX_PHOTO_BYTES,
  type VerifiedImageMime,
} from '../_lib/uploadValidation.ts';

const createDishFieldsSchema = z.object({
  restaurantId: z.string().trim().min(1).max(100).optional(),
  restaurantName: z.string().trim().min(1).max(120).optional(),
  restaurantArea: z.string().trim().min(1).max(80).optional(),
  restaurantAddress: z.string().trim().max(240).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  externalPlaceId: z.string().trim().max(200).optional().nullable(),
  name: z.string().trim().max(120).default(''),
  rating: z.number().int().min(1, 'Rating must be 1 to 5').max(5, 'Rating must be 1 to 5').nullable().default(null),
  notes: z.string().trim().max(500).optional().nullable(),
  loggedBy: z.string().trim().max(240).optional().nullable(),
  eatenAt: z.number().int().positive().optional(),
});

type MultipartEntry = string | File | null;

function parseOptionalNumber(raw: MultipartEntry): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalString(raw: MultipartEntry): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

interface ParsedPhoto {
  bytes: Uint8Array;
  mime: VerifiedImageMime;
}

async function parseUploadedPhoto(
  entry: MultipartEntry,
): Promise<{ ok: true; photo: ParsedPhoto | null } | { ok: false; response: Response }> {
  if (!entry || typeof entry === 'string') {
    return { ok: true, photo: null };
  }
  const file = entry as Blob;
  if (file.size === 0) {
    return { ok: true, photo: null };
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return { ok: false, response: errorResponse('Photo exceeds 5 MB limit', 413) };
  }
  const buf = await file.arrayBuffer();
  if (buf.byteLength > MAX_PHOTO_BYTES) {
    return { ok: false, response: errorResponse('Photo exceeds 5 MB limit', 413) };
  }
  const bytes = new Uint8Array(buf);
  const mime = detectVerifiedImageMime(bytes);
  if (!mime) {
    return { ok: false, response: errorResponse('Unsupported photo format. Use JPEG, PNG, or WebP.', 422) };
  }
  return { ok: true, photo: { bytes, mime } };
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const contentType = request.headers.get('Content-Type') ?? '';
  let rawFields: Record<string, unknown>;
  let photo: ParsedPhoto | null = null;

  if (contentType.includes('multipart/form-data')) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorResponse('Invalid multipart form data', 400);
    }

    const photoResult = await parseUploadedPhoto(form.get('photo'));
    if (!photoResult.ok) return photoResult.response;
    photo = photoResult.photo;

    rawFields = {
      restaurantId: parseOptionalString(form.get('restaurantId')),
      restaurantName: parseOptionalString(form.get('restaurantName')),
      restaurantArea: parseOptionalString(form.get('restaurantArea')),
      restaurantAddress: parseOptionalString(form.get('restaurantAddress')) ?? null,
      lat: parseOptionalNumber(form.get('lat')),
      lng: parseOptionalNumber(form.get('lng')),
      externalPlaceId: parseOptionalString(form.get('externalPlaceId')) ?? null,
      name: typeof form.get('name') === 'string' ? (form.get('name') as string).trim() : '',
      rating: parseOptionalNumber(form.get('rating')),
      notes: parseOptionalString(form.get('notes')) ?? null,
      loggedBy: parseOptionalString(form.get('loggedBy')) ?? null,
      eatenAt: parseOptionalNumber(form.get('eatenAt')) ?? undefined,
    };
  } else {
    try {
      rawFields = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse('Invalid JSON body', 400);
    }
  }

  const parsed = createDishFieldsSchema.safeParse(rawFields);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first ? `${first.path.join('.')}: ${first.message}` : 'Validation failed';
    return errorResponse(detail, 422);
  }

  const data = parsed.data;
  const now = Date.now();
  let restaurantRow: RestaurantRow | null = null;

  if (data.restaurantId === UNPLACED_RESTAURANT_ID || (!data.restaurantId && !data.restaurantName)) {
    const hasContent = Boolean(photo || data.name.trim() || data.notes?.trim() || data.rating !== null);
    if (!hasContent) {
      return errorResponse('Add a photo, dish name, rating, note, or restaurant', 422);
    }
    restaurantRow = await ensureUnplacedRestaurant(env, now);
  } else if (data.restaurantId) {
    restaurantRow = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?')
      .bind(data.restaurantId)
      .first<RestaurantRow>();
    if (!restaurantRow) {
      return errorResponse('Restaurant not found', 404);
    }
  } else if (data.restaurantName) {
    const found = await findOrCreateRestaurant(
      env,
      {
        name: data.restaurantName,
        area: data.restaurantArea || 'Other',
        address: data.restaurantAddress,
        lat: data.lat,
        lng: data.lng,
        externalPlaceId: data.externalPlaceId,
      },
      now,
    );
    restaurantRow = found.restaurant;
  }

  if (!restaurantRow) {
    return errorResponse('Restaurant is required', 422);
  }

  const dishId = crypto.randomUUID();
  const photoKey = photo ? `dishes/${dishId}.${extensionForImageMime(photo.mime)}` : null;
  const photoMime = photo ? photo.mime : null;

  const eatenAt = data.eatenAt ?? now;
  const notes = data.notes?.trim() || null;
  const loggedBy = data.loggedBy?.trim() || null;

  let photoStmt: D1PreparedStatement | null = null;
  if (photo) {
    const prepared = prepareSaveDishPhotoStatement(env, dishId, photo.mime, photo.bytes);
    if (!prepared.ok) {
      return errorResponse(prepared.error, 413);
    }
    photoStmt = prepared.statement;
  }

  const buildInsertDishStmt = (ratingValue: number | null) =>
    env.DB.prepare(
      `INSERT INTO dishes (
        id, restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, eaten_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(dishId, restaurantRow.id, data.name, ratingValue, notes, photoKey, photoMime, loggedBy, eatenAt, now, now);

  const updateRestaurantStmt = env.DB.prepare('UPDATE restaurants SET updated_at = ? WHERE id = ?').bind(
    now,
    restaurantRow.id,
  );

  const runBatch = (stmts: D1PreparedStatement[]) =>
    photoStmt ? runWithPhotoTableFallback(env, () => env.DB.batch(stmts)) : env.DB.batch(stmts);

  const primaryStmts = photoStmt
    ? [buildInsertDishStmt(data.rating), photoStmt, updateRestaurantStmt]
    : [buildInsertDishStmt(data.rating), updateRestaurantStmt];

  try {
    await runBatch(primaryStmts);
  } catch (err) {
    if (data.rating === null && isRatingNotNullConstraintError(err)) {
      await ensureDishUnratedTable(env);
      const fallbackStmts = photoStmt
        ? [
            buildInsertDishStmt(UNRATED_SENTINEL_RATING),
            prepareMarkDishUnratedStatement(env, dishId),
            photoStmt,
            updateRestaurantStmt,
          ]
        : [
            buildInsertDishStmt(UNRATED_SENTINEL_RATING),
            prepareMarkDishUnratedStatement(env, dishId),
            updateRestaurantStmt,
          ];
      await runBatch(fallbackStmts);
    } else {
      throw err;
    }
  }

  const dishRow: DishRow = {
    id: dishId,
    restaurant_id: restaurantRow.id,
    name: data.name,
    rating: data.rating,
    notes,
    photo_key: photoKey,
    photo_mime: photoMime,
    logged_by: loggedBy,
    eaten_at: eatenAt,
    created_at: now,
    updated_at: now,
  };

  return jsonResponse(
    {
      dish: mapDishRow(dishRow),
      restaurant: mapRestaurantRow({ ...restaurantRow, updated_at: now }),
    },
    201,
  );
};
