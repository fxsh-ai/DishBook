import type { Env } from './env.ts';

export const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
};

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...BASE_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

export function getAppOrigin(request: Request, env: Env): string {
  if (env.APP_ORIGIN && env.APP_ORIGIN.trim().length > 0) {
    return env.APP_ORIGIN.trim().replace(/\/+$/, '');
  }
  return new URL(request.url).origin;
}

/**
 * Enforces same-origin on mutating API calls to protect cookie-authenticated endpoints from CSRF.
 */
export function verifySameOrigin(request: Request, env: Env): Response | null {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return null;
  }
  const requestOrigin = new URL(request.url).origin;
  const configuredOrigin = getAppOrigin(request, env);
  const isAllowed = (candidate: string) => candidate === requestOrigin || candidate === configuredOrigin;

  const origin = request.headers.get('Origin');
  if (origin && !isAllowed(origin)) {
    return errorResponse('Cross-origin request rejected', 403);
  }
  const referer = request.headers.get('Referer');
  if (!origin && referer) {
    try {
      if (!isAllowed(new URL(referer).origin)) {
        return errorResponse('Cross-origin request rejected', 403);
      }
    } catch {
      return errorResponse('Invalid referer header', 403);
    }
  }
  return null;
}

export async function readJsonBody<T>(
  request: Request,
  schema: {
    safeParse: (
      input: unknown,
    ) =>
      | { success: true; data: T }
      | { success: false; error: { issues: Array<{ message: string; path: PropertyKey[] }> } };
  },
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, response: errorResponse('Invalid JSON body', 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first ? `${first.path.join('.')}: ${first.message}` : 'Validation failed';
    return { ok: false, response: errorResponse(detail, 422) };
  }
  return { ok: true, data: parsed.data };
}
