import { requireFamilySession } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse } from '../_lib/http.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const authErr = await requireFamilySession(request, env);
  if (authErr) return authErr;

  const id = typeof params.id === 'string' ? params.id.trim() : '';
  if (!id) return errorResponse('Photo ID is required', 400);

  const row = await env.DB.prepare('SELECT mime_type, data FROM dish_photos WHERE dish_id = ?')
    .bind(id)
    .first<{ mime_type: string; data: ArrayBuffer | number[] | Uint8Array }>();

  if (!row || !row.data) {
    return errorResponse('Photo not found', 404);
  }

  const bytes =
    row.data instanceof Uint8Array
      ? row.data
      : row.data instanceof ArrayBuffer
        ? new Uint8Array(row.data)
        : new Uint8Array(row.data);

  const headers = new Headers();
  headers.set('Content-Type', row.mime_type || 'image/jpeg');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');

  return new Response(bytes, { status: 200, headers });
};
