import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse } from '../_lib/http.ts';
import { readDishPhoto } from '../_lib/photoStore.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = typeof params.id === 'string' ? params.id.trim() : '';
  if (!id) return errorResponse('Photo ID is required', 400);

  const photo = await readDishPhoto(env, id);
  if (!photo) {
    return errorResponse('Photo not found', 404);
  }

  const headers = new Headers();
  headers.set('Content-Type', photo.mimeType);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');

  return new Response(photo.bytes, { status: 200, headers });
};
