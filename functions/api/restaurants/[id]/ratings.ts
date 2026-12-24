import { z } from 'zod';
import { requireFamilySession } from '../../_lib/auth.ts';
import type { Env } from '../../_lib/env.ts';
import {
  enrichRestaurantMetadata,
  mapExternalRatingRow,
  readExternalRating,
  saveExternalRating,
} from '../../_lib/externalRatings.ts';
import { errorResponse, jsonResponse, readJsonBody, verifySameOrigin } from '../../_lib/http.ts';
import type { RestaurantRow } from '../../_lib/records.ts';

const patchRatingsSchema = z.object({
  googleRating: z.number().min(1).max(5).nullable().optional(),
  googleReviewCount: z.number().int().min(0).nullable().optional(),
  googleUrl: z.string().trim().max(400).nullable().optional(),
  yelpRating: z.number().min(1).max(5).nullable().optional(),
  yelpReviewCount: z.number().int().min(0).nullable().optional(),
  yelpUrl: z.string().trim().max(400).nullable().optional(),
});

function getParamId(params: Record<string, string | string[] | undefined>): string | null {
  const raw = params.id;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  return raw.trim();
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Restaurant ID is required', 400);

  const row = await env.DB.prepare('SELECT * FROM restaurants WHERE id = ?').bind(id).first<RestaurantRow>();
  if (!row) return errorResponse('Restaurant not found', 404);

  const url = new URL(request.url);
  const force = url.searchParams.get('force') === '1';
  const result = await enrichRestaurantMetadata(env, row, { force });

  return jsonResponse({
    id: result.id,
    area: result.area,
    lat: result.lat,
    lng: result.lng,
    address: result.address,
    ...result.ratings,
    googleConfigured: result.googleConfigured,
    yelpConfigured: result.yelpConfigured,
  });
};

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = getParamId(params);
  if (!id) return errorResponse('Restaurant ID is required', 400);

  const row = await env.DB.prepare('SELECT id FROM restaurants WHERE id = ?').bind(id).first<{ id: string }>();
  if (!row) return errorResponse('Restaurant not found', 404);

  const parsed = await readJsonBody(request, patchRatingsSchema);
  if (!parsed.ok) return parsed.response;

  const existing = mapExternalRatingRow(await readExternalRating(env, id));
  const next = {
    googleRating: parsed.data.googleRating !== undefined ? parsed.data.googleRating : existing.googleRating,
    googleReviewCount:
      parsed.data.googleReviewCount !== undefined
        ? parsed.data.googleReviewCount
        : parsed.data.googleRating === null
          ? null
          : existing.googleReviewCount,
    googleUrl: parsed.data.googleUrl !== undefined ? parsed.data.googleUrl : existing.googleUrl,
    yelpRating: parsed.data.yelpRating !== undefined ? parsed.data.yelpRating : existing.yelpRating,
    yelpReviewCount:
      parsed.data.yelpReviewCount !== undefined
        ? parsed.data.yelpReviewCount
        : parsed.data.yelpRating === null
          ? null
          : existing.yelpReviewCount,
    yelpUrl: parsed.data.yelpUrl !== undefined ? parsed.data.yelpUrl : existing.yelpUrl,
  };

  await saveExternalRating(env, id, next);
  return jsonResponse({ id, ...next });
};
