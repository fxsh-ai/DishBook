import { getActiveSessionHash } from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { jsonResponse } from '../_lib/http.ts';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const configured = Boolean(env.FAMILY_PASSCODE && env.FAMILY_PASSCODE.trim().length > 0);
  if (!configured) {
    return jsonResponse({ authenticated: false, configured: false });
  }
  const sessionHash = await getActiveSessionHash(request, env);
  return jsonResponse({ authenticated: Boolean(sessionHash), configured: true });
};
