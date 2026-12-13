import type { Env } from './env.ts';
import { errorResponse, getAppOrigin } from './http.ts';

export const SESSION_COOKIE_NAME = 'dishbook_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days for family phones
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 10;

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function sha256Base64Url(input: string): Promise<string> {
  return toBase64Url(await sha256Bytes(input));
}

/**
 * Constant-time comparison over SHA-256 digests so passcode length and prefix never leak via timing.
 */
export async function verifyPasscodeConstantTime(candidate: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Bytes(candidate), sha256Bytes(expected)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function buildSessionCookie(
  rawToken: string,
  request: Request,
  env: Env,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  const isSecure = getAppOrigin(request, env).startsWith('https://');
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(request: Request, env: Env): string {
  return buildSessionCookie('', request, env, 0);
}

export async function getClientIpHash(request: Request): Promise<string> {
  const ip =
    request.headers.get('CF-Connecting-IP') ??
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'local';
  return sha256Base64Url(`ip:${ip}`);
}

export async function isLoginRateLimited(env: Env, ipHash: string, now = Date.now()): Promise<boolean> {
  const cutoff = now - AUTH_WINDOW_MS;
  await env.DB.prepare('DELETE FROM auth_attempts WHERE attempted_at < ?').bind(cutoff).run();
  const row = await env.DB.prepare(
    'SELECT COUNT(*) as count FROM auth_attempts WHERE ip_hash = ? AND attempted_at >= ?',
  )
    .bind(ipHash, cutoff)
    .first<{ count: number }>();
  return (row?.count ?? 0) >= MAX_AUTH_ATTEMPTS_PER_WINDOW;
}

export async function recordFailedLoginAttempt(env: Env, ipHash: string, now = Date.now()): Promise<void> {
  await env.DB.prepare('INSERT INTO auth_attempts (ip_hash, attempted_at) VALUES (?, ?)')
    .bind(ipHash, now)
    .run();
}

export async function clearLoginAttempts(env: Env, ipHash: string): Promise<void> {
  await env.DB.prepare('DELETE FROM auth_attempts WHERE ip_hash = ?').bind(ipHash).run();
}

export async function createSession(env: Env, now = Date.now()): Promise<{ rawToken: string; tokenHash: string }> {
  const rawToken = randomBase64Url(32);
  const tokenHash = await sha256Base64Url(rawToken);
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;

  await env.DB.prepare('INSERT INTO sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)')
    .bind(tokenHash, expiresAt, now)
    .run();

  return { rawToken, tokenHash };
}

export async function getActiveSessionHash(request: Request, env: Env, now = Date.now()): Promise<string | null> {
  const rawToken = parseCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!rawToken) return null;

  const tokenHash = await sha256Base64Url(rawToken);
  const row = await env.DB.prepare('SELECT token_hash FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(tokenHash, now)
    .first<{ token_hash: string }>();

  return row?.token_hash ?? null;
}

export async function deleteSessionByHash(env: Env, tokenHash: string): Promise<void> {
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function requireFamilySession(request: Request, env: Env): Promise<Response | null> {
  const hash = await getActiveSessionHash(request, env);
  if (!hash) {
    return errorResponse('Authentication required', 401);
  }
  return null;
}
