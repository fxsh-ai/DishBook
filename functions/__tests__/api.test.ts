import { describe, expect, it } from 'vitest';
import type { Env } from '../api/_lib/env.ts';
import {
  enrichRestaurantMetadata,
  extractYelpBizUrl,
  parseGoogleRatingFromHtml,
  parseYelpRatingFromHtml,
} from '../api/_lib/externalRatings.ts';
import {
  extractAreaFromNominatim,
  haversineMeters,
  lookupNearbyExternalPlaces,
  searchExternalPlacesByText,
} from '../api/_lib/geo.ts';
import { verifySameOrigin } from '../api/_lib/http.ts';
import {
  detectCuisine,
  extractMenuItemsFromHtml,
  extractMenuItemsFromJsonLd,
  isSafePublicHttpUrl,
  lookupRestaurantMenu,
} from '../api/_lib/menuLookup.ts';
import { UNPLACED_RESTAURANT_ID } from '../api/_lib/records.ts';
import { detectVerifiedImageMime } from '../api/_lib/uploadValidation.ts';
import { onRequestPost as loginPost } from '../api/auth/login.ts';
import { onRequestPost as logoutPost } from '../api/auth/logout.ts';
import { onRequestGet as sessionGet } from '../api/auth/session.ts';
import { onRequestPost as dishesPost } from '../api/dishes/index.ts';
import { onRequestDelete as dishDelete, onRequestPatch as dishPatch } from '../api/dishes/[id].ts';
import { onRequestGet as nearbyGet } from '../api/nearby.ts';
import { onRequestGet as photoGet } from '../api/photos/[id].ts';
import { onRequestGet as restaurantsGet } from '../api/restaurants/index.ts';
import { onRequestGet as restaurantMenuGet } from '../api/restaurants/menu.ts';
import {
  onRequestDelete as restaurantDelete,
  onRequestPatch as restaurantPatch,
} from '../api/restaurants/[id].ts';
import { onRequestPatch as restaurantRatingsPatch } from '../api/restaurants/[id]/ratings.ts';

/** Minimal in-memory D1 + R2 test harness exercising real PagesFunction handlers. */
function createMockEnv(
  overrides: Partial<Env> = {},
  options: { enforceRatingNotNull?: boolean } = {},
) {
  const sessions = new Map<string, { token_hash: string; expires_at: number; created_at: number }>();
  const authAttempts: Array<{ ip_hash: string; attempted_at: number }> = [];
  const restaurants = new Map<string, Record<string, unknown>>();
  const dishes = new Map<string, Record<string, unknown>>();
  const dishPhotos = new Map<string, { mime_type: string; data_b64: string }>();
  const dishUnrated = new Set<string>();
  const appMeta = new Map<string, string>();
  const externalRatings = new Map<string, Record<string, unknown>>();
  const menuCache = new Map<string, Record<string, unknown>>();

  function runQuery(sql: string, args: unknown[]) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q.startsWith('DELETE FROM auth_attempts WHERE attempted_at < ?')) {
      const cutoff = args[0] as number;
      for (let i = authAttempts.length - 1; i >= 0; i -= 1) {
        if ((authAttempts[i]?.attempted_at ?? 0) < cutoff) authAttempts.splice(i, 1);
      }
      return { results: [] };
    }
    if (q.startsWith('SELECT COUNT(*) as count FROM auth_attempts WHERE ip_hash = ? AND attempted_at >= ?')) {
      const [ipHash, cutoff] = args as [string, number];
      const count = authAttempts.filter((a) => a.ip_hash === ipHash && a.attempted_at >= cutoff).length;
      return { first: { count } };
    }
    if (q.startsWith('INSERT INTO auth_attempts')) {
      authAttempts.push({ ip_hash: args[0] as string, attempted_at: args[1] as number });
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM auth_attempts WHERE ip_hash = ?')) {
      const ipHash = args[0] as string;
      for (let i = authAttempts.length - 1; i >= 0; i -= 1) {
        if (authAttempts[i]?.ip_hash === ipHash) authAttempts.splice(i, 1);
      }
      return { results: [] };
    }
    if (q.startsWith('INSERT INTO sessions')) {
      sessions.set(args[0] as string, {
        token_hash: args[0] as string,
        expires_at: args[1] as number,
        created_at: args[2] as number,
      });
      return { results: [] };
    }
    if (q.startsWith('SELECT token_hash FROM sessions WHERE token_hash = ? AND expires_at > ?')) {
      const row = sessions.get(args[0] as string);
      return { first: row && row.expires_at > (args[1] as number) ? { token_hash: row.token_hash } : null };
    }
    if (q.startsWith('DELETE FROM sessions WHERE token_hash = ?')) {
      sessions.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('SELECT * FROM restaurants WHERE external_place_id = ?')) {
      const hit = [...restaurants.values()].find((r) => r.external_place_id === args[0]) ?? null;
      return { first: hit };
    }
    if (q.startsWith('SELECT * FROM restaurants WHERE normalized_name = ? AND LOWER(area) = LOWER(?)')) {
      const [norm, area] = args as [string, string];
      const hit =
        [...restaurants.values()].find(
          (r) => r.normalized_name === norm && String(r.area).toLowerCase() === area.toLowerCase(),
        ) ?? null;
      return { first: hit };
    }
    if (q.startsWith('SELECT * FROM restaurants WHERE id = ?')) {
      return { first: restaurants.get(args[0] as string) ?? null };
    }
    if (q.startsWith('SELECT id FROM restaurants WHERE id = ?')) {
      const r = restaurants.get(args[0] as string);
      return { first: r ? { id: r.id } : null };
    }
    if (q.startsWith('SELECT * FROM restaurants WHERE lat IS NOT NULL AND lng IS NOT NULL')) {
      return { results: [...restaurants.values()].filter((r) => r.lat !== null && r.lng !== null) };
    }
    if (q.startsWith('SELECT * FROM restaurants ORDER BY updated_at DESC')) {
      return {
        results: [...restaurants.values()].sort((a, b) => Number(b.updated_at) - Number(a.updated_at)),
      };
    }
    if (q.startsWith('INSERT INTO restaurants')) {
      const [id, name, normalized_name, area, address, lat, lng, external_place_id, created_at, updated_at] = args;
      restaurants.set(id as string, {
        id,
        name,
        normalized_name,
        area,
        address,
        lat,
        lng,
        external_place_id,
        created_at,
        updated_at,
      });
      return { results: [] };
    }
    if (q.startsWith('UPDATE restaurants SET name = ?')) {
      const [name, normalized_name, area, address, lat, lng, external_place_id, updated_at, id] = args;
      const row = restaurants.get(id as string);
      if (row) Object.assign(row, { name, normalized_name, area, address, lat, lng, external_place_id, updated_at });
      return { results: [] };
    }
    if (q.startsWith('UPDATE restaurants SET area = ?, address = ?, lat = ?, lng = ? WHERE id = ?')) {
      const [area, address, lat, lng, id] = args;
      const row = restaurants.get(id as string);
      if (row) Object.assign(row, { area, address, lat, lng });
      return { results: [] };
    }
    if (q.startsWith('UPDATE restaurants SET updated_at = ? WHERE id = ?')) {
      const row = restaurants.get(args[1] as string);
      if (row) row.updated_at = args[0];
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM restaurants WHERE id = ?')) {
      restaurants.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('SELECT * FROM dishes ORDER BY rating DESC')) {
      return {
        results: [...dishes.values()].sort(
          (a, b) => Number(b.rating) - Number(a.rating) || Number(b.eaten_at) - Number(a.eaten_at),
        ),
      };
    }
    if (q.startsWith('SELECT * FROM dishes WHERE id = ?')) {
      return { first: dishes.get(args[0] as string) ?? null };
    }
    if (q.startsWith('SELECT id, photo_key FROM dishes WHERE id = ?')) {
      const d = dishes.get(args[0] as string);
      return { first: d ? { id: d.id, photo_key: d.photo_key } : null };
    }
    if (q.startsWith('SELECT photo_key, photo_mime FROM dishes WHERE id = ?')) {
      const d = dishes.get(args[0] as string);
      return { first: d ? { photo_key: d.photo_key, photo_mime: d.photo_mime } : null };
    }
    if (q.startsWith('SELECT photo_key FROM dishes WHERE restaurant_id = ? AND photo_key IS NOT NULL')) {
      return {
        results: [...dishes.values()]
          .filter((d) => d.restaurant_id === args[0] && d.photo_key)
          .map((d) => ({ photo_key: d.photo_key })),
      };
    }
    if (q.startsWith('INSERT INTO dishes')) {
      const [id, restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, eaten_at, created_at, updated_at] =
        args;
      if (options.enforceRatingNotNull && (rating === null || rating === undefined)) {
        throw new Error('D1_ERROR: NOT NULL constraint failed: dishes.rating');
      }
      dishes.set(id as string, {
        id,
        restaurant_id,
        name,
        rating,
        notes,
        photo_key,
        photo_mime,
        logged_by,
        eaten_at,
        created_at,
        updated_at,
      });
      return { results: [] };
    }
    if (q.startsWith('UPDATE dishes SET eaten_at = ? WHERE restaurant_id = ?')) {
      for (const d of dishes.values()) {
        if (d.restaurant_id === args[1]) d.eaten_at = args[0];
      }
      return { results: [] };
    }
    if (q.startsWith('UPDATE dishes SET restaurant_id = ?')) {
      const [restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, updated_at, id] = args;
      if (options.enforceRatingNotNull && (rating === null || rating === undefined)) {
        throw new Error('D1_ERROR: NOT NULL constraint failed: dishes.rating');
      }
      const existing = dishes.get(id as string);
      if (existing) {
        Object.assign(existing, { restaurant_id, name, rating, notes, photo_key, photo_mime, logged_by, updated_at });
      }
      return { results: [] };
    }
    if (q.startsWith('UPDATE dishes SET')) {
      const [name, rating, notes, photo_key, photo_mime, logged_by, updated_at, id] = args;
      if (options.enforceRatingNotNull && (rating === null || rating === undefined)) {
        throw new Error('D1_ERROR: NOT NULL constraint failed: dishes.rating');
      }
      const existing = dishes.get(id as string);
      if (existing) {
        Object.assign(existing, { name, rating, notes, photo_key, photo_mime, logged_by, updated_at });
      }
      return { results: [] };
    }
    if (q.startsWith('CREATE TABLE IF NOT EXISTS dish_unrated')) {
      return { results: [] };
    }
    if (q.startsWith('INSERT OR REPLACE INTO dish_unrated')) {
      dishUnrated.add(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('SELECT dish_id FROM dish_unrated WHERE dish_id = ?')) {
      return { first: dishUnrated.has(args[0] as string) ? { dish_id: args[0] } : null };
    }
    if (q.startsWith('SELECT dish_id FROM dish_unrated')) {
      return { results: [...dishUnrated].map((dish_id) => ({ dish_id })) };
    }
    if (q.startsWith('DELETE FROM dish_unrated WHERE dish_id = ?')) {
      dishUnrated.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM dish_unrated WHERE dish_id IN (SELECT id FROM dishes WHERE restaurant_id = ?)')) {
      for (const [dishId, d] of dishes.entries()) {
        if (d.restaurant_id === args[0]) dishUnrated.delete(dishId);
      }
      return { results: [] };
    }
    if (q.startsWith('CREATE TABLE IF NOT EXISTS dish_photos_v2')) {
      return { results: [] };
    }
    if (q.startsWith('INSERT OR REPLACE INTO dish_photos_v2')) {
      const [dishId, mimeType, dataB64] = args as [string, string, string];
      dishPhotos.set(dishId, { mime_type: mimeType, data_b64: dataB64 });
      return { results: [] };
    }
    if (q.startsWith('SELECT mime_type, data_b64 FROM dish_photos_v2 WHERE dish_id = ?')) {
      return { first: dishPhotos.get(args[0] as string) ?? null };
    }
    if (q.startsWith('DELETE FROM dish_photos_v2 WHERE dish_id = ?')) {
      dishPhotos.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM dish_photos_v2 WHERE dish_id IN (SELECT id FROM dishes WHERE restaurant_id = ?)')) {
      for (const [dishId, d] of dishes.entries()) {
        if (d.restaurant_id === args[0]) dishPhotos.delete(dishId);
      }
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM dishes WHERE id = ?')) {
      dishes.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM dishes WHERE restaurant_id = ?')) {
      for (const [k, v] of dishes.entries()) {
        if (v.restaurant_id === args[0]) dishes.delete(k);
      }
      return { results: [] };
    }
    if (q.startsWith('CREATE TABLE IF NOT EXISTS app_meta')) {
      return { results: [] };
    }
    if (q.startsWith('SELECT value FROM app_meta WHERE key = ?')) {
      const val = appMeta.get(args[0] as string);
      return { first: val !== undefined ? { value: val } : null };
    }
    if (q.startsWith('INSERT OR REPLACE INTO app_meta')) {
      appMeta.set(args[0] as string, args[1] as string);
      return { results: [] };
    }
    if (q.startsWith('SELECT id, name FROM restaurants')) {
      return { results: [...restaurants.values()].map((r) => ({ id: r.id, name: r.name })) };
    }
    if (q.startsWith('UPDATE dishes SET eaten_at = ? WHERE restaurant_id = ?')) {
      for (const d of dishes.values()) {
        if (d.restaurant_id === args[1]) d.eaten_at = args[0];
      }
      return { results: [] };
    }
    if (q.startsWith('CREATE TABLE IF NOT EXISTS restaurant_external_ratings')) {
      return { results: [] };
    }
    if (q.startsWith('SELECT * FROM restaurant_external_ratings WHERE restaurant_id = ?')) {
      return { first: externalRatings.get(args[0] as string) ?? null };
    }
    if (q.startsWith('SELECT * FROM restaurant_external_ratings')) {
      return { results: [...externalRatings.values()] };
    }
    if (q.startsWith('INSERT OR REPLACE INTO restaurant_external_ratings')) {
      const [
        restaurant_id,
        google_rating,
        google_review_count,
        google_url,
        yelp_rating,
        yelp_review_count,
        yelp_url,
        fetched_at,
      ] = args;
      externalRatings.set(restaurant_id as string, {
        restaurant_id,
        google_rating,
        google_review_count,
        google_url,
        yelp_rating,
        yelp_review_count,
        yelp_url,
        fetched_at,
      });
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM restaurant_external_ratings WHERE restaurant_id = ?')) {
      externalRatings.delete(args[0] as string);
      return { results: [] };
    }
    if (q.startsWith('CREATE TABLE IF NOT EXISTS restaurant_menus')) {
      return { results: [] };
    }
    if (q.startsWith('SELECT * FROM restaurant_menus WHERE cache_key = ?')) {
      return { first: menuCache.get(args[0] as string) ?? null };
    }
    if (q.startsWith('INSERT OR REPLACE INTO restaurant_menus')) {
      const [cache_key, items_json, source, cuisine, menu_url, fetched_at] = args;
      menuCache.set(cache_key as string, { cache_key, items_json, source, cuisine, menu_url, fetched_at });
      return { results: [] };
    }
    if (q.startsWith('DELETE FROM restaurant_menus WHERE cache_key = ?')) {
      menuCache.delete(args[0] as string);
      return { results: [] };
    }
    throw new Error(`Unhandled SQL in test mock: ${q}`);
  }

  const DB = {
    prepare(sql: string) {
      let boundArgs: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundArgs = args;
          return stmt;
        },
        async first() {
          const res = runQuery(sql, boundArgs);
          return 'first' in res ? res.first : (res.results?.[0] ?? null);
        },
        async all() {
          const res = runQuery(sql, boundArgs);
          return { results: res.results ?? [] };
        },
        async run() {
          runQuery(sql, boundArgs);
          return { success: true };
        },
      };
      return stmt;
    },
    async batch(statements: Array<{ run: () => Promise<{ success: boolean }> }>) {
      const out = [];
      for (const s of statements) {
        out.push(await s.run());
      }
      return out;
    },
  } as unknown as D1Database;

  const env: Env = {
    DB,
    FAMILY_PASSCODE: 'secret-family-pin',
    ...overrides,
  };

  return { env, dishPhotos, restaurants, dishes };
}

function makeCtx(request: Request, env: Env, params: Record<string, string> = {}) {
  return {
    request,
    env,
    params,
    waitUntil: () => {},
    passThroughOnException: () => {},
    next: () => Promise.resolve(new Response('not found', { status: 404 })),
    data: {},
    functionPath: '',
  } as unknown as Parameters<PagesFunction<Env>>[0];
}

const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

async function authenticate(env: Env): Promise<string> {
  const req = new Request('https://dishbook.pages.dev/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://dishbook.pages.dev' },
    body: JSON.stringify({ passcode: 'secret-family-pin' }),
  });
  const res = await loginPost(makeCtx(req, env));
  expect(res.status).toBe(200);
  const cookieHeader = res.headers.get('Set-Cookie');
  expect(cookieHeader).toContain('dishbook_session=');
  expect(cookieHeader).toContain('HttpOnly');
  expect(cookieHeader).toContain('Secure');
  return cookieHeader!.split(';')[0]!;
}

describe('Upload magic-byte validation & geo helpers', () => {
  it('detects JPEG and PNG magic bytes and rejects disguised text', () => {
    expect(detectVerifiedImageMime(VALID_JPEG)).toBe('image/jpeg');
    expect(detectVerifiedImageMime(VALID_PNG)).toBe('image/png');
    expect(detectVerifiedImageMime(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
  });

  it('computes Haversine distance and extracts neighborhood from Nominatim address', () => {
    expect(haversineMeters(40.73061, -74.00214, 40.73061, -74.00214)).toBe(0);
    expect(haversineMeters(40.73061, -74.00214, 40.73151, -74.00214)).toBeGreaterThan(80);
    expect(extractAreaFromNominatim({ neighbourhood: 'West Village', city: 'New York' })).toBe('West Village');
    expect(extractAreaFromNominatim({ suburb: 'Flushing', city: 'New York' })).toBe('Flushing');
  });

  it('parses nearby OSM restaurants and falls back gracefully on network failure', async () => {
    const { env } = createMockEnv();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('nominatim')) {
        return new Response(JSON.stringify({ address: { neighbourhood: 'SoHo' } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            { type: 'node', id: 1, lat: 40.7234, lon: -74.001, tags: { name: 'Balthazar', 'addr:street': 'Spring St' } },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await lookupNearbyExternalPlaces(40.7233, -74.001, env, fakeFetch);
    expect(res.source).toBe('osm');
    expect(res.currentArea).toBe('SoHo');
    expect(res.places[0]?.name).toBe('Balthazar');
    expect(res.places[0]?.area).toBe('SoHo');
  });
});

describe('Family auth, CSRF, and rate limiting', () => {
  it('fails closed when FAMILY_PASSCODE is unset', async () => {
    const { env } = createMockEnv({ FAMILY_PASSCODE: '' });
    const sessionRes = await sessionGet(makeCtx(new Request('https://dishbook.pages.dev/api/auth/session'), env));
    expect(await sessionRes.json()).toEqual({ authenticated: false, configured: false });

    const loginRes = await loginPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ passcode: 'anything' }),
        }),
        env,
      ),
    );
    expect(loginRes.status).toBe(503);
  });

  it('rejects cross-origin POSTs and rate limits after 10 failed attempts', async () => {
    const { env } = createMockEnv();

    const csrfRes = await loginPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
          body: JSON.stringify({ passcode: 'secret-family-pin' }),
        }),
        env,
      ),
    );
    expect(csrfRes.status).toBe(403);

    for (let i = 0; i < 10; i += 1) {
      const bad = await loginPost(
        makeCtx(
          new Request('https://dishbook.pages.dev/api/auth/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: 'https://dishbook.pages.dev',
              'CF-Connecting-IP': '198.51.100.7',
            },
            body: JSON.stringify({ passcode: 'wrong' }),
          }),
          env,
        ),
      );
      expect(bad.status).toBe(401);
    }

    const blocked = await loginPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://dishbook.pages.dev',
            'CF-Connecting-IP': '198.51.100.7',
          },
          body: JSON.stringify({ passcode: 'secret-family-pin' }),
        }),
        env,
      ),
    );
    expect(blocked.status).toBe(429);
  });

  it('invalidates the session on logout', async () => {
    const { env } = createMockEnv();
    const cookie = await authenticate(env);

    const outRes = await logoutPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/auth/logout', {
          method: 'POST',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
        }),
        env,
      ),
    );
    expect(outRes.status).toBe(200);

    const listRes = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    expect(listRes.status).toBe(401);
  });
});

describe('Dishes, restaurants, and photo D1 lifecycle', () => {
  it('creates restaurant + dish + photo atomically, dedupes restaurant on dish #2, serves auth-gated photo, and cleans up photo on delete', async () => {
    const { env, dishPhotos } = createMockEnv();
    const cookie = await authenticate(env);

    // 1. Reject fake non-image upload
    const badForm = new FormData();
    badForm.set('restaurantName', "Joe's Pizza");
    badForm.set('restaurantArea', 'West Village');
    badForm.set('name', 'Pepperoni');
    badForm.set('rating', '5');
    badForm.set('photo', new File(['not an image'], 'fake.jpg', { type: 'image/jpeg' }));

    const badRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: badForm,
        }),
        env,
      ),
    );
    expect(badRes.status).toBe(422);

    // 2. Valid atomic dish + new restaurant + real JPEG
    const form = new FormData();
    form.set('restaurantName', "Joe's Pizza");
    form.set('restaurantArea', 'West Village');
    form.set('name', 'Pepperoni Slice');
    form.set('rating', '5');
    form.set('notes', 'Crisp crust');
    form.set('lat', '40.7306');
    form.set('lng', '-74.0021');
    form.set('photo', new File([VALID_JPEG], 'slice.jpg', { type: 'image/jpeg' }));

    const createRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: form,
        }),
        env,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { dish: { id: string; photoUrl: string }; restaurant: { id: string } };
    expect(created.dish.photoUrl).toContain(`/api/photos/${created.dish.id}`);
    expect(dishPhotos.size).toBe(1);

    // 3. Unauthenticated photo request is denied; authenticated request returns image bytes
    const unauthPhoto = await photoGet(
      makeCtx(new Request(`https://dishbook.pages.dev/api/photos/${created.dish.id}`), env, { id: created.dish.id }),
    );
    expect(unauthPhoto.status).toBe(401);

    const authPhoto = await photoGet(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/photos/${created.dish.id}`, { headers: { Cookie: cookie } }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(authPhoto.status).toBe(200);
    expect(authPhoto.headers.get('Content-Type')).toBe('image/jpeg');

    // 4. Second dish at same restaurant name+area reuses existing restaurant (no duplicate!)
    const dish2Res = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({
            restaurantName: "joe's pizza",
            restaurantArea: 'west village',
            name: 'Garlic Knots',
            rating: 2,
          }),
        }),
        env,
      ),
    );
    expect(dish2Res.status).toBe(201);
    const dish2 = (await dish2Res.json()) as { dish: { id: string }; restaurant: { id: string } };
    expect(dish2.restaurant.id).toBe(created.restaurant.id);

    // 5. Search & area filtering on GET /api/restaurants
    const searchRes = await restaurantsGet(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/restaurants?q=pepperoni&area=west%20village', {
          headers: { Cookie: cookie },
        }),
        env,
      ),
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { restaurants: Array<{ dishCount: number }>; areas: Array<{ area: string }> };
    expect(searchBody.restaurants).toHaveLength(1);
    expect(searchBody.restaurants[0]?.dishCount).toBe(2);
    expect(searchBody.areas[0]?.area).toBe('West Village');

    // 6. Patch dish rating and name
    const patchRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${dish2.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ name: 'Garlic Knots (too oily)', rating: 1 }),
        }),
        env,
        { id: dish2.dish.id },
      ),
    );
    expect(patchRes.status).toBe(200);

    // 7. Delete dish #2 and then delete restaurant (which removes dish #1's R2 object too!)
    const delDish = await dishDelete(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${dish2.dish.id}`, {
          method: 'DELETE',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
        }),
        env,
        { id: dish2.dish.id },
      ),
    );
    expect(delDish.status).toBe(200);
    expect(dishPhotos.size).toBe(1);

    const delPlace = await restaurantDelete(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/restaurants/${created.restaurant.id}`, {
          method: 'DELETE',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
        }),
        env,
        { id: created.restaurant.id },
      ),
    );
    expect(delPlace.status).toBe(200);
    expect(dishPhotos.size).toBe(0);
  });

  it('rejects invalid coordinates on /api/nearby', async () => {
    const { env } = createMockEnv();
    const cookie = await authenticate(env);
    const res = await nearbyGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/nearby?lat=999&lng=0', { headers: { Cookie: cookie } }), env),
    );
    expect(res.status).toBe(422);
  });

  it('allows creating a photo-only dish without name, rating, or loggedBy and editing it later', async () => {
    const { env, dishPhotos } = createMockEnv();
    const cookie = await authenticate(env);

    const form = new FormData();
    form.set('restaurantName', 'Raku');
    form.set('restaurantArea', 'East Village');
    form.set('name', '');
    form.set('photo', new File([VALID_JPEG], 'plate.jpg', { type: 'image/jpeg' }));

    const createRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: form,
        }),
        env,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      dish: { id: string; name: string; rating: number | null; loggedBy: string | null; photoUrl: string | null };
    };
    expect(created.dish.name).toBe('');
    expect(created.dish.rating).toBeNull();
    expect(created.dish.loggedBy).toBeNull();
    expect(created.dish.photoUrl).toContain(`/api/photos/${created.dish.id}`);
    expect(dishPhotos.size).toBe(1);

    const patchRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ name: 'Niku Udon', rating: 5, loggedBy: 'Jonah' }),
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      dish: { name: string; rating: number | null; loggedBy: string | null };
    };
    expect(patched.dish).toMatchObject({ name: 'Niku Udon', rating: 5, loggedBy: 'Jonah' });
  });

  it('backfills Apple Notes dates once on GET /api/restaurants without overwriting later dishes', async () => {
    const { env } = createMockEnv();
    const cookie = await authenticate(env);

    for (const name of ['Park West Tavern', 'Ramen Azuma', 'T-swirl Crêpe', 'True Food Kitchen']) {
      const res = await dishesPost(
        makeCtx(
          new Request('https://dishbook.pages.dev/api/dishes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
            body: JSON.stringify({ restaurantName: name, restaurantArea: 'Ridgewood', name: 'Test dish', rating: 5 }),
          }),
          env,
        ),
      );
      expect(res.status).toBe(201);
    }

    const listRes = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as {
      restaurants: Array<{ id: string; name: string; lastEatenAt: number | null; dishes: Array<{ eatenAt: number }> }>;
    };

    const byName = new Map(body.restaurants.map((r) => [r.name, r]));
    expect(byName.get('Ramen Azuma')?.lastEatenAt).toBe(Date.UTC(2026, 11, 11, 17, 0, 0));
    expect(byName.get('T-swirl Crêpe')?.lastEatenAt).toBe(Date.UTC(2025, 9, 4, 17, 0, 0));
    expect(byName.get('True Food Kitchen')?.lastEatenAt).toBe(Date.UTC(2025, 8, 27, 17, 0, 0));
    expect(byName.get('Park West Tavern')?.lastEatenAt).toBe(Date.UTC(2024, 5, 2, 17, 0, 0));

    // Persist Google and Yelp ratings and confirm GET /api/restaurants includes them.
    const tfId = byName.get('True Food Kitchen')!.id;
    const rateRes = await restaurantRatingsPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/restaurants/${tfId}/ratings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ googleRating: 4.5, googleReviewCount: 820, yelpRating: 4.2, yelpReviewCount: 310 }),
        }),
        env,
        { id: tfId },
      ),
    );
    expect(rateRes.status).toBe(200);

    // A dish logged after the one-time backfill keeps its own timestamp on subsequent loads.
    const futureTs = Date.UTC(2026, 11, 23, 20, 0, 0);
    const newDishRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({
            restaurantName: 'Park West Tavern',
            restaurantArea: 'Ridgewood',
            name: 'New burger',
            rating: 5,
            eatenAt: futureTs,
          }),
        }),
        env,
      ),
    );
    expect(newDishRes.status).toBe(201);

    const listRes2 = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    const body2 = (await listRes2.json()) as {
      restaurants: Array<{
        name: string;
        lastEatenAt: number | null;
        googleRating?: number | null;
        yelpRating?: number | null;
      }>;
    };
    const pwt = body2.restaurants.find((r) => r.name === 'Park West Tavern');
    expect(pwt?.lastEatenAt).toBe(futureTs);
    const tf = body2.restaurants.find((r) => r.name === 'True Food Kitchen');
    expect(tf?.googleRating).toBe(4.5);
    expect(tf?.yelpRating).toBe(4.2);
  });

  it('logs a photo without a place into the unplaced bucket and moves it to a restaurant later', async () => {
    const { env } = createMockEnv();
    const cookie = await authenticate(env);

    // 1. Log photo with no restaurantId and no restaurantName
    const form = new FormData();
    form.set('name', '');
    form.set('photo', new File([VALID_JPEG], 'mystery.jpg', { type: 'image/jpeg' }));
    const createRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: form,
        }),
        env,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { dish: { id: string; restaurantId: string }; restaurant: { id: string } };
    expect(created.restaurant.id).toBe(UNPLACED_RESTAURANT_ID);
    expect(created.dish.restaurantId).toBe(UNPLACED_RESTAURANT_ID);

    // 2. GET /api/restaurants includes the unplaced bucket while dishes wait, without counting it in areas/totalRestaurants
    const list1 = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    const body1 = (await list1.json()) as {
      restaurants: Array<{ id: string; dishes: Array<{ id: string }> }>;
      areas: Array<{ area: string }>;
      totalRestaurants: number;
    };
    expect(body1.totalRestaurants).toBe(0);
    expect(body1.areas).toEqual([]);
    expect(body1.restaurants.find((r) => r.id === UNPLACED_RESTAURANT_ID)?.dishes).toHaveLength(1);

    // 3. Assign the unplaced photo to a real restaurant via PATCH /api/dishes/:id
    const moveRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({
            restaurantName: 'Rumba Cubana',
            restaurantArea: 'Guttenberg',
            name: 'Ropa Vieja',
            rating: 5,
          }),
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(moveRes.status).toBe(200);
    const moved = (await moveRes.json()) as {
      dish: { id: string; restaurantId: string; name: string; rating: number };
      restaurant: { id: string; name: string; area: string };
    };
    expect(moved.restaurant.name).toBe('Rumba Cubana');
    expect(moved.dish.restaurantId).toBe(moved.restaurant.id);
    expect(moved.dish.name).toBe('Ropa Vieja');

    // 4. Empty unplaced bucket disappears from GET /api/restaurants
    const list2 = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    const body2 = (await list2.json()) as {
      restaurants: Array<{ id: string; name: string; dishes: Array<{ id: string }> }>;
      totalRestaurants: number;
    };
    expect(body2.totalRestaurants).toBe(1);
    expect(body2.restaurants.find((r) => r.id === UNPLACED_RESTAURANT_ID)).toBeUndefined();
    expect(body2.restaurants[0]?.name).toBe('Rumba Cubana');
  });
});

describe('Keyless ratings, location recovery, place search, and menu lookup', () => {
  it('parses Yelp and Google ratings from HTML/JSON-LD and enriches generic areas on reconnect', async () => {
    expect(
      parseYelpRatingFromHtml(
        '<script type="application/ld+json">{"@type":"Restaurant","aggregateRating":{"ratingValue":4.4,"reviewCount":512}}</script>',
      ),
    ).toEqual({ rating: 4.4, reviewCount: 512 });
    expect(parseYelpRatingFromHtml('{"rating":4.3,"reviewCount":89}')).toEqual({ rating: 4.3, reviewCount: 89 });
    expect(parseGoogleRatingFromHtml('<meta content="Raku · 4.7 ★ (1,850)" />')).toEqual({
      rating: 4.7,
      reviewCount: 1850,
    });
    expect(extractYelpBizUrl('href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.yelp.com%2Fbiz%2Fraku-new-york"')).toBe(
      'https://www.yelp.com/biz/raku-new-york',
    );

    const { env, restaurants } = createMockEnv();
    const row = {
      id: 'r-offline-1',
      name: 'Raku',
      normalized_name: 'raku',
      area: 'Unknown',
      address: null,
      lat: 40.7272,
      lng: -73.9866,
      external_place_id: null,
      created_at: 1000,
      updated_at: 1000,
    };
    restaurants.set(row.id, row);

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('duckduckgo.com') && url.includes('google')) {
        return new Response('<span>Raku 4.7 stars (1,850 reviews)</span>', { status: 200 });
      }
      if (url.includes('duckduckgo.com')) {
        return new Response(
          '<a href="https://www.yelp.com/biz/raku-new-york">Raku</a> 4.5 star rating 920 reviews',
          { status: 200 },
        );
      }
      if (url.includes('nominatim.openstreetmap.org/reverse')) {
        return new Response(
          JSON.stringify({
            display_name: '342 E 6th St, East Village, New York',
            address: { city: 'New York', neighbourhood: 'East Village' },
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const result = await enrichRestaurantMetadata(env, row, { fetchImpl: fakeFetch });
    expect(result.area).toBe('East Village');
    expect(result.address).toContain('342 E 6th St');
    expect(result.ratings.googleRating).toBe(4.7);
    expect(result.ratings.yelpRating).toBe(4.5);
    expect(result.ratings.yelpUrl).toBe('https://www.yelp.com/biz/raku-new-york');
  });

  it('biases text place search to nearby food venues and skips administrative places', async () => {
    const requestedUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('osm_tag=amenity%3Arestaurant')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-74.07, 40.94] },
                properties: { osm_type: 'N', osm_id: 10, name: 'Ramen Azuma', city: 'Paramus', osm_value: 'restaurant' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('photon.komoot.io')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-74.08, 40.95] },
                properties: { osm_type: 'R', osm_id: 99, name: 'Ramsey', city: 'Ramsey', osm_value: 'town' },
              },
              {
                geometry: { coordinates: [-74.06, 40.93] },
                properties: { osm_type: 'N', osm_id: 11, name: 'Ramen Factory', city: 'Ridgewood', osm_value: 'restaurant' },
              },
              {
                geometry: { coordinates: [-8.47, 51.89] },
                properties: { osm_type: 'N', osm_id: 12, name: 'Ramen Cork', city: 'Cork', osm_value: 'restaurant' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const hits = await searchExternalPlacesByText('ramen', 40.94, -74.07, undefined, fakeFetch);
    expect(requestedUrls[0]).toContain('osm_tag=amenity%3Arestaurant');
    expect(requestedUrls[0]).toContain('location_bias_scale=0.5');
    expect(requestedUrls[0]).toContain('bbox=');
    expect(hits.map((h) => h.name)).toEqual(['Ramen Azuma', 'Ramen Factory']);
  });

  it('uses Photon reverse within 350m for nearby new places and excludes places outside 350m', async () => {
    const { env } = createMockEnv();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('nominatim')) {
        return new Response(JSON.stringify({ address: { neighbourhood: 'East Village', city: 'New York' } }), {
          status: 200,
        });
      }
      if (url.includes('photon.komoot.io/reverse')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-73.9866, 40.7279] },
                properties: { osm_type: 'N', osm_id: 2722711716, name: 'Raku', osm_value: 'restaurant', locality: 'East Village' },
              },
              {
                geometry: { coordinates: [-73.9866, 40.735] },
                properties: { osm_type: 'N', osm_id: 99999, name: 'Too Far Spot', osm_value: 'restaurant', locality: 'East Village' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const res = await lookupNearbyExternalPlaces(40.7272, -73.9866, env, fakeFetch);
    expect(res.source).toBe('osm');
    expect(res.places.map((p) => p.name)).toEqual(['Raku']);
  });

  it('blocks SSRF URLs, extracts menu items from JSON-LD/HTML, and serves cached menus via GET /api/restaurants/menu', async () => {
    // SSRF guard rejects private, loopback, IP literal, metadata, credential, and non-standard port URLs
    expect(isSafePublicHttpUrl('http://127.0.0.1/menu')).toBeNull();
    expect(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
    expect(isSafePublicHttpUrl('http://localhost:8788/api')).toBeNull();
    expect(isSafePublicHttpUrl('https://user:pass@example.com/menu')).toBeNull();
    expect(isSafePublicHttpUrl('https://example.com:8443/menu')).toBeNull();
    expect(isSafePublicHttpUrl('https://rakunyc.com/menu')?.hostname).toBe('rakunyc.com');

    expect(
      extractMenuItemsFromJsonLd(
        `<script type="application/ld+json">{"@type":"Restaurant","hasMenu":{"hasMenuSection":[{"hasMenuItem":[{"@type":"MenuItem","name":"Niku Udon"},{"@type":"MenuItem","name":"Ebi Tempura"},{"@type":"MenuItem","name":"Kitsune Udon"}]}]}}</script>`,
      ),
    ).toEqual(['Niku Udon', 'Ebi Tempura', 'Kitsune Udon']);

    expect(
      extractMenuItemsFromHtml(
        '<div class="menu-item-name">Spicy Tuna Roll $11</div><div class="menu-item-name">Home</div><h4 class="dish-title">Salmon Sashimi</h4>',
      ),
    ).toEqual(['Spicy Tuna Roll', 'Salmon Sashimi']);

    expect(detectCuisine('Ramen Azuma')).toBe('ramen');

    const { env } = createMockEnv();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('overpass-api.de')) {
        return new Response(
          JSON.stringify({
            elements: [{ tags: { name: 'Raku', website: 'https://rakunyc.com', cuisine: 'japanese' } }],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://rakunyc.com/') {
        return new Response(
          `<script type="application/ld+json">{"@type":"Menu","hasMenuItem":[{"@type":"MenuItem","name":"Niku Udon"},{"@type":"MenuItem","name":"Sansai Udon"},{"@type":"MenuItem","name":"Karaage"}]}</script>`,
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      }
      return new Response('', { status: 404 });
    };

    const menuRes = await lookupRestaurantMenu(
      env,
      { restaurantId: 'r-raku', name: 'Raku', area: 'East Village', lat: 40.7272, lng: -73.9866 },
      fakeFetch,
    );
    expect(menuRes.source).toBe('menu');
    expect(menuRes.items).toEqual(['Niku Udon', 'Sansai Udon', 'Karaage']);

    // Authenticated endpoint serves the cached menu without hitting the network again
    const cookie = await authenticate(env);
    const endpointRes = await restaurantMenuGet(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/restaurants/menu?restaurantId=r-raku&name=Raku', {
          headers: { Cookie: cookie },
        }),
        env,
      ),
    );
    expect(endpointRes.status).toBe(200);
    const body = (await endpointRes.json()) as { items: string[]; source: string };
    expect(body.source).toBe('menu');
    expect(body.items).toContain('Niku Udon');
  });

  it('fetches cuisine/website via direct OSM REST API using externalPlaceId and skips caching empty results', async () => {
    const { env } = createMockEnv();
    let fetchCalls = 0;
    const osmFetch: typeof fetch = async (input) => {
      fetchCalls += 1;
      const url = String(input);
      if (url === 'https://api.openstreetmap.org/api/0.6/node/2722711716.json') {
        return new Response(
          JSON.stringify({
            elements: [{ tags: { name: 'Raku', cuisine: 'japanese' } }],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const res = await lookupRestaurantMenu(
      env,
      { name: 'Raku', area: 'East Village', externalPlaceId: 'osm:N/2722711716' },
      osmFetch,
    );
    expect(fetchCalls).toBeGreaterThan(0);
    expect(res.source).toBe('cuisine');
    expect(res.items.length).toBeGreaterThan(3);

    // An unknown place with no matches does not poison the cache with an empty 'none' row.
    const emptyFetch: typeof fetch = async () => new Response('', { status: 404 });
    const miss1 = await lookupRestaurantMenu(env, { name: 'Zyxxz', area: 'Nowhere' }, emptyFetch);
    expect(miss1.source).toBe('none');
    expect(miss1.items).toEqual([]);

    let recoveryCalls = 0;
    const recoveryFetch: typeof fetch = async (input) => {
      recoveryCalls += 1;
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org/search')) {
        return new Response(
          JSON.stringify([{ name: 'Zyxxz', extratags: { cuisine: 'ramen' } }]),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };
    const recovered = await lookupRestaurantMenu(env, { name: 'Zyxxz', area: 'Nowhere' }, recoveryFetch);
    expect(recoveryCalls).toBeGreaterThan(0);
    expect(recovered.source).toBe('cuisine');
    expect(recovered.items.length).toBeGreaterThan(0);
  });

  it('renames a restaurant in place without creating duplicates and clears stale external place/rating/menu caches', async () => {
    const { env, restaurants } = createMockEnv();
    const cookie = await authenticate(env);

    const createRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({
            restaurantName: 'Old Bistro',
            restaurantArea: 'Paramus',
            externalPlaceId: 'osm:N/12345',
            name: 'Burger',
            rating: 4,
          }),
        }),
        env,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { restaurant: { id: string } };

    // Save ratings for the original name.
    await restaurantRatingsPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/restaurants/${created.restaurant.id}/ratings`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ googleRating: 4.5, yelpRating: 4.2 }),
        }),
        env,
        { id: created.restaurant.id },
      ),
    );

    // Rename in place via PATCH /api/restaurants/:id.
    const patchRes = await restaurantPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/restaurants/${created.restaurant.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: 'https://dishbook.pages.dev' },
          body: JSON.stringify({ name: 'New Bistro', area: 'Paramus' }),
        }),
        env,
        { id: created.restaurant.id },
      ),
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      restaurant: { id: string; name: string; externalPlaceId: string | null; googleRating: number | null };
    };
    expect(patched.restaurant.id).toBe(created.restaurant.id);
    expect(patched.restaurant.name).toBe('New Bistro');
    expect(patched.restaurant.externalPlaceId).toBeNull();
    expect(patched.restaurant.googleRating).toBeNull();
    expect(restaurants.size).toBe(1);
  });

  it('uses direct Google Place Details when external_place_id is a Google Place ID', async () => {
    const { env, restaurants } = createMockEnv({ GOOGLE_PLACES_API_KEY: 'test-google-key' });
    const row = {
      id: 'r-gplace-1',
      name: 'Raku',
      normalized_name: 'raku',
      area: 'East Village',
      address: '342 E 6th St',
      lat: 40.7272,
      lng: -73.9866,
      external_place_id: 'google:ChIJ12345',
      created_at: 1000,
      updated_at: 1000,
    };
    restaurants.set(row.id, row);

    const requested: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === 'https://places.googleapis.com/v1/places/ChIJ12345') {
        return new Response(
          JSON.stringify({
            rating: 4.8,
            userRatingCount: 2100,
            googleMapsUri: 'https://maps.google.com/?cid=12345',
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const result = await enrichRestaurantMetadata(env, row, { fetchImpl: fakeFetch });
    expect(requested[0]).toBe('https://places.googleapis.com/v1/places/ChIJ12345');
    expect(result.ratings.googleRating).toBe(4.8);
    expect(result.ratings.googleReviewCount).toBe(2100);
  });

  it('finds the restaurant the user is sitting inside via ArcGIS Food POI even when Photon returns 403', async () => {
    const { env } = createMockEnv();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('photon.komoot.io')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (url.includes('geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                address: 'True Food Kitchen',
                location: { x: -74.03069, y: 40.90606 },
                attributes: {
                  PlaceName: 'True Food Kitchen',
                  Place_addr: '390 Hackensack Ave, Hackensack, NJ',
                  City: 'Hackensack',
                  Type: 'Restaurant',
                },
              },
              {
                address: 'Far Spot',
                location: { x: -74.01, y: 40.91 },
                attributes: {
                  PlaceName: 'Far Spot',
                  City: 'Hackensack',
                  Type: 'Restaurant',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const res = await lookupNearbyExternalPlaces(40.90606, -74.03069, env, fakeFetch);
    expect(res.currentArea).toBe('Hackensack');
    expect(res.places.map((p) => p.name)).toEqual(['True Food Kitchen']);
    expect(res.places[0]?.distanceMeters).toBeLessThan(10);

    const typed = await searchExternalPlacesByText('True Food', 40.90606, -74.03069, env, fakeFetch);
    expect(typed.some((p) => p.name === 'True Food Kitchen')).toBe(true);
  });

  it('accepts same-origin requests on Pages preview/custom aliases while rejecting foreign origins', () => {
    const { env } = createMockEnv({ APP_ORIGIN: 'https://dishbook.pages.dev' });
    const sameHostReq = new Request('https://abc123.dishbook.pages.dev/api/dishes', {
      method: 'POST',
      headers: { Origin: 'https://abc123.dishbook.pages.dev' },
    });
    expect(verifySameOrigin(sameHostReq, env)).toBeNull();

    const evilReq = new Request('https://abc123.dishbook.pages.dev/api/dishes', {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(verifySameOrigin(evilReq, env)?.status).toBe(403);
  });

  it('saves, reads, edits, rates, and deletes unrated dishes even when D1 enforces NOT NULL on dishes.rating', async () => {
    const { env } = createMockEnv({}, { enforceRatingNotNull: true });
    const cookie = await authenticate(env);

    const createForm = new FormData();
    createForm.set('restaurantId', '__unplaced__');
    createForm.set('name', 'Unrated Photo');
    const createRes = await dishesPost(
      makeCtx(
        new Request('https://dishbook.pages.dev/api/dishes', {
          method: 'POST',
          headers: { Origin: 'https://dishbook.pages.dev', Cookie: cookie },
          body: createForm,
        }),
        env,
      ),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { dish: { id: string; rating: number | null } };
    expect(created.dish.rating).toBeNull();

    // Reading back via GET /api/restaurants preserves rating: null.
    const listRes = await restaurantsGet(
      makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
    );
    const listed = (await listRes.json()) as {
      restaurants: Array<{ id: string; dishes: Array<{ id: string; rating: number | null }> }>;
    };
    const unplaced = listed.restaurants.find((r) => r.id === '__unplaced__');
    expect(unplaced?.dishes[0]?.rating).toBeNull();

    // Editing the dish name without setting a rating keeps rating: null.
    const renameRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Origin: 'https://dishbook.pages.dev', Cookie: cookie },
          body: JSON.stringify({ name: 'Renamed Unrated' }),
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(renameRes.status).toBe(200);
    expect(((await renameRes.json()) as { dish: { rating: number | null } }).dish.rating).toBeNull();

    // Setting a real rating clears the unrated flag cleanly.
    const rateRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Origin: 'https://dishbook.pages.dev', Cookie: cookie },
          body: JSON.stringify({ rating: 5 }),
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(rateRes.status).toBe(200);
    expect(((await rateRes.json()) as { dish: { rating: number | null } }).dish.rating).toBe(5);

    const listAfterRate = (await (
      await restaurantsGet(
        makeCtx(new Request('https://dishbook.pages.dev/api/restaurants', { headers: { Cookie: cookie } }), env),
      )
    ).json()) as { restaurants: Array<{ id: string; dishes: Array<{ id: string; rating: number | null }> }> };
    expect(listAfterRate.restaurants.find((r) => r.id === '__unplaced__')?.dishes[0]?.rating).toBe(5);

    // Clearing the rating back to null also uses dish_unrated fallback cleanly.
    const unrateRes = await dishPatch(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Origin: 'https://dishbook.pages.dev', Cookie: cookie },
          body: JSON.stringify({ rating: null }),
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(unrateRes.status).toBe(200);
    expect(((await unrateRes.json()) as { dish: { rating: number | null } }).dish.rating).toBeNull();

    // Deleting the unrated dish cleans up both dishes and dish_unrated cleanly.
    const delRes = await dishDelete(
      makeCtx(
        new Request(`https://dishbook.pages.dev/api/dishes/${created.dish.id}`, {
          method: 'DELETE',
          headers: { Origin: 'https://dishbook.pages.dev', Cookie: cookie },
        }),
        env,
        { id: created.dish.id },
      ),
    );
    expect(delRes.status).toBe(200);
  });

  it('resolves local ArcGIS suggest matches and detects cuisine from ArcGIS Type and homepage metadata', async () => {
    const { env } = createMockEnv();
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('GeocodeServer/suggest')) {
        return new Response(
          JSON.stringify({
            suggestions: [
              { text: 'Ramen Azuma, 39 S Van Brunt St, Englewood, NJ', magicKey: 'mk-1', isCollection: false },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('GeocodeServer/findAddressCandidates') && url.includes('magicKey=mk-1')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                address: 'Ramen Azuma',
                location: { x: -73.9726, y: 40.8929 },
                attributes: {
                  PlaceName: 'Ramen Azuma',
                  Place_addr: '39 S Van Brunt St, Englewood, NJ',
                  City: 'Englewood',
                  Type: 'Restaurant',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('GeocodeServer/findAddressCandidates') && url.includes('Maru')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                attributes: { PlaceName: 'Maru', Type: 'Coffee Shop' },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const hits = await searchExternalPlacesByText('Ramen', 40.8929, -73.9726, env, fakeFetch);
    expect(hits.some((h) => h.name === 'Ramen Azuma' && h.area === 'Englewood')).toBe(true);

    const maruMenu = await lookupRestaurantMenu(
      env,
      { name: 'Maru', area: 'Fort Lee', lat: 40.85, lng: -73.97 },
      fakeFetch,
    );
    expect(maruMenu.source).toBe('cuisine');
    expect(maruMenu.cuisine).toBe('cafe');
    expect(maruMenu.items).toContain('Iced Latte');

    const pastramiMenu = await lookupRestaurantMenu(
      env,
      { name: 'Pastrami Grill Bistro', area: 'Paramus' },
      async () => new Response('', { status: 404 }),
    );
    expect(pastramiMenu.cuisine).toBe('deli');
    expect(pastramiMenu.items).toContain('Pastrami on Rye');

    // Word boundaries ensure "steakhouse" never matches "tea" (cafe).
    const steakMenu = await lookupRestaurantMenu(
      env,
      { name: 'Prime Steakhouse', area: 'Paramus' },
      async () => new Response('', { status: 404 }),
    );
    expect(steakMenu.cuisine).toBe('steakhouse');
    expect(steakMenu.items).toContain('Ribeye');
  });
});

