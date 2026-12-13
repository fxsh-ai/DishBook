import { z } from 'zod';
import {
  buildSessionCookie,
  clearLoginAttempts,
  createSession,
  getClientIpHash,
  isLoginRateLimited,
  recordFailedLoginAttempt,
  verifyPasscodeConstantTime,
} from '../_lib/auth.ts';
import type { Env } from '../_lib/env.ts';
import { errorResponse, jsonResponse, readJsonBody, verifySameOrigin } from '../_lib/http.ts';

const loginSchema = z.object({
  passcode: z.string().trim().min(1, 'Passcode is required').max(128),
});

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const csrfErr = verifySameOrigin(request, env);
  if (csrfErr) return csrfErr;

  const expectedPasscode = env.FAMILY_PASSCODE?.trim();
  if (!expectedPasscode) {
    return errorResponse('FAMILY_PASSCODE is not configured on this server', 503);
  }

  const parsed = await readJsonBody(request, loginSchema);
  if (!parsed.ok) return parsed.response;

  const ipHash = await getClientIpHash(request);
  if (await isLoginRateLimited(env, ipHash)) {
    return errorResponse('Too many attempts. Wait 15 minutes and try again.', 429);
  }

  const matches = await verifyPasscodeConstantTime(parsed.data.passcode, expectedPasscode);
  if (!matches) {
    await recordFailedLoginAttempt(env, ipHash);
    return errorResponse('Incorrect family passcode', 401);
  }

  await clearLoginAttempts(env, ipHash);
  const { rawToken } = await createSession(env);

  return jsonResponse(
    { authenticated: true },
    200,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, env) },
  );
};
