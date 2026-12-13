import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse } from '../_lib/http.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = typeof params.id === 'string' ? params.id.trim() : '';
  if (!id) return errorResponse('Photo ID is required', 400);

  const row = await env.DB.prepare('SELECT photo_key, photo_mime FROM dishes WHERE id = ?')
    .bind(id)
    .first<{ photo_key: string | null; photo_mime: string | null }>();

  if (!row || !row.photo_key) {
    return errorResponse('Photo not found', 404);
  }

  const obj = await env.PHOTOS_BUCKET.get(row.photo_key);
  if (!obj) {
    return errorResponse('Photo binary missing', 404);
  }

  const headers = new Headers();
  headers.set('Content-Type', row.photo_mime || obj.httpMetadata?.contentType || 'image/jpeg');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');

  return new Response(obj.body, { status: 200, headers });
};
