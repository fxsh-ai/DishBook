import {
  buildClearSessionCookie,
  deleteSessionByHash,
  getActiveSessionHash,
} from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { jsonResponse, verifySameOrigin } from '../_lib/http.ts';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const tokenHash = await getActiveSessionHash(request, env);
  if (tokenHash) {
    await deleteSessionByHash(env, tokenHash);
  }

  return jsonResponse(
    { authenticated: false },
    200,
    { 'Set-Cookie': buildClearSessionCookie(request, env) },
  );
};
