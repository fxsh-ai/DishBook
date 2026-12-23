import type { Env } from './env.ts';
import { normalizeRestaurantName } from './geo.ts';

const BACKFILL_KEY = 'note_dates_backfill_v1';
const TRUE_FOOD_FIX_KEY = 'note_dates_backfill_v2_truefood';

/** Noon US Eastern (17:00 UTC) so local date formatting always lands on the exact calendar date. */
function easternNoonUtc(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day, 17, 0, 0);
}

interface NoteDateEntry {
  /** Normalized name aliases or prefixes that identify this restaurant. */
  match: string[];
  timestamp: number;
}

/**
 * Dates transcribed from the family's original Apple Notes folders
 * (Brunch, INCREDIBLE food, Road Stops, and Food).
 */
export const NOTE_DATE_ENTRIES: NoteDateEntry[] = [
  // Brunch
  { match: ['jackies grillette'], timestamp: easternNoonUtc(2026, 5, 30) },
  { match: ['marcel kitchen'], timestamp: easternNoonUtc(2026, 2, 14) },
  { match: ['mercado'], timestamp: easternNoonUtc(2026, 2, 1) },
  { match: ['pura vida'], timestamp: easternNoonUtc(2025, 5, 10) },
  { match: ['honey day'], timestamp: easternNoonUtc(2025, 1, 11) },
  { match: ['willow wisk', 'willow whisk', 'willow and wisk', 'willow and whisk'], timestamp: easternNoonUtc(2024, 7, 5) },

  // INCREDIBLE food
  { match: ['north italia'], timestamp: easternNoonUtc(2026, 11, 3) },
  { match: ['hamido seafood', 'hamido'], timestamp: easternNoonUtc(2026, 3, 9) },
  { match: ['ippudu', 'ippudo'], timestamp: easternNoonUtc(2025, 5, 10) },
  { match: ['yamanja'], timestamp: easternNoonUtc(2025, 4, 10) },
  { match: ['wooga'], timestamp: easternNoonUtc(2025, 1, 3) },
  { match: ['cuzins seafood', 'cuzin seafood', 'cuzins'], timestamp: easternNoonUtc(2024, 8, 16) },

  // Road Stops
  { match: ['toscos pizzaria', 'toscos pizzeria', 'tosco pizzaria', 'tosco pizzeria', 'killington home'], timestamp: easternNoonUtc(2026, 3, 2) },
  { match: ['lazy duck', 'home killington lazy duck'], timestamp: easternNoonUtc(2025, 1, 22) },
  { match: ['momo sushi', 'home boston momo sushi'], timestamp: easternNoonUtc(2024, 6, 16) },

  // Food — 2026
  { match: ['ramen azuma'], timestamp: easternNoonUtc(2026, 12, 11) },
  { match: ['pastrami grill bistro', 'pastrami grill'], timestamp: easternNoonUtc(2026, 12, 4) },
  { match: ['sushi takoro', 'sushi tokoro'], timestamp: easternNoonUtc(2026, 12, 2) },
  { match: ['golden russet'], timestamp: easternNoonUtc(2026, 11, 26) },
  { match: ['t s ma', 'ts ma'], timestamp: easternNoonUtc(2026, 10, 31) },
  { match: ['benvunito gelato', 'benvenuto gelato'], timestamp: easternNoonUtc(2026, 10, 10) },
  { match: ['menya ramen'], timestamp: easternNoonUtc(2026, 8, 30) },
  { match: ['motek'], timestamp: easternNoonUtc(2026, 8, 11) },
  { match: ['s egidio', 'segidio'], timestamp: easternNoonUtc(2026, 7, 19) },
  { match: ['faubourg'], timestamp: easternNoonUtc(2026, 5, 30) },
  { match: ['moru fort lee', 'moru'], timestamp: easternNoonUtc(2026, 5, 25) },
  { match: ['samurai sushi'], timestamp: easternNoonUtc(2026, 2, 16) },

  // Food — 2025
  { match: ['sandwich and pickle', 'sandwich pickle'], timestamp: easternNoonUtc(2025, 11, 23) },
  { match: ['sgd dubu'], timestamp: easternNoonUtc(2025, 11, 6) },
  { match: ['sushi story'], timestamp: easternNoonUtc(2025, 10, 31) },
  { match: ['whitefish sandwich'], timestamp: easternNoonUtc(2025, 10, 26) },
  { match: ['kokoro ramen'], timestamp: easternNoonUtc(2025, 10, 24) },
  { match: ['t swirl cr pe', 't swirl crepe', 'tswirl crepe'], timestamp: easternNoonUtc(2025, 10, 4) },
  { match: ['rey sol'], timestamp: easternNoonUtc(2025, 9, 28) },
  { match: ['true food kitchen', 'true food'], timestamp: easternNoonUtc(2025, 9, 27) },
  { match: ['taco caballito'], timestamp: easternNoonUtc(2025, 8, 25) },
  { match: ['fiesta bowl'], timestamp: easternNoonUtc(2025, 8, 21) },
  { match: ['ora'], timestamp: easternNoonUtc(2025, 5, 25) },
  { match: ['maru sushi'], timestamp: easternNoonUtc(2025, 3, 18) },
  { match: ['stern and bow', 'stern bow'], timestamp: easternNoonUtc(2025, 3, 8) },
  { match: ['rumba cubana'], timestamp: easternNoonUtc(2025, 2, 9) },
  { match: ['dong bang'], timestamp: easternNoonUtc(2025, 1, 18) },

  // Food — 2024
  { match: ['naru resturaunt', 'naru restaurant', 'naru'], timestamp: easternNoonUtc(2024, 10, 20) },
  { match: ['blue sushi'], timestamp: easternNoonUtc(2024, 9, 1) },
  { match: ['playa bowls', 'smoothies'], timestamp: easternNoonUtc(2024, 8, 28) },
  { match: ['maeberrie bar', 'maeberrie'], timestamp: easternNoonUtc(2024, 8, 16) },
  { match: ['graze'], timestamp: easternNoonUtc(2024, 8, 3) },
  { match: ['park west tavern'], timestamp: easternNoonUtc(2024, 6, 2) },
  { match: ['terrain cafe'], timestamp: easternNoonUtc(2024, 5, 16) },
  { match: ['montauk'], timestamp: easternNoonUtc(2024, 4, 26) },
  { match: ['netcost'], timestamp: easternNoonUtc(2024, 1, 5) },

  // Food — 2023 & 2022
  { match: ['oak house'], timestamp: easternNoonUtc(2023, 10, 28) },
  { match: ['ragtrader'], timestamp: easternNoonUtc(2023, 9, 27) },
  { match: ['bowery meat company', 'bowery meat'], timestamp: easternNoonUtc(2023, 9, 25) },
  { match: ['h agen dazs', 'haagen dazs'], timestamp: easternNoonUtc(2023, 9, 3) },
  { match: ['tishas', 'tisha'], timestamp: easternNoonUtc(2023, 9, 3) },
  { match: ['banana bob'], timestamp: easternNoonUtc(2023, 7, 23) },
  { match: ['hibachi'], timestamp: easternNoonUtc(2022, 4, 1) },
];

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Resolves a restaurant's Apple Notes date timestamp, or null if not in the backfill list. */
export function resolveNoteDateForRestaurant(name: string): number | null {
  const normalized = normalizeRestaurantName(stripDiacritics(name));
  if (!normalized) return null;

  for (const entry of NOTE_DATE_ENTRIES) {
    for (const candidate of entry.match) {
      if (normalized === candidate || normalized.startsWith(`${candidate} `)) {
        return entry.timestamp;
      }
    }
  }
  return null;
}

const appliedDbs = new WeakSet<D1Database>();

/**
 * Applies the one-time Apple Notes date backfill to existing seeded restaurants and dishes.
 * Guarded by `app_meta` marker rows in D1 so each pass runs at most once per database.
 */
export async function ensureNoteDatesBackfilled(env: Env): Promise<void> {
  if (appliedDbs.has(env.DB)) return;

  let v1Done = false;
  let v2Done = false;
  try {
    const [v1, v2] = await Promise.all([
      env.DB.prepare('SELECT value FROM app_meta WHERE key = ?').bind(BACKFILL_KEY).first<{ value: string }>(),
      env.DB.prepare('SELECT value FROM app_meta WHERE key = ?').bind(TRUE_FOOD_FIX_KEY).first<{ value: string }>(),
    ]);
    v1Done = Boolean(v1);
    v2Done = Boolean(v2);
    if (v1Done && v2Done) {
      appliedDbs.add(env.DB);
      return;
    }
  } catch (err) {
    if (!(err instanceof Error && /no such table/i.test(err.message))) {
      // Do not break restaurant listing if metadata check fails unexpectedly.
      return;
    }
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  }

  const { results } = await env.DB.prepare('SELECT id, name FROM restaurants').all<{ id: string; name: string }>();
  const statements: D1PreparedStatement[] = [];
  const nowStr = String(Date.now());

  if (!v1Done) {
    for (const r of results ?? []) {
      const ts = resolveNoteDateForRestaurant(r.name);
      if (ts === null) continue;
      statements.push(env.DB.prepare('UPDATE dishes SET eaten_at = ? WHERE restaurant_id = ?').bind(ts, r.id));
      statements.push(env.DB.prepare('UPDATE restaurants SET updated_at = ? WHERE id = ?').bind(ts, r.id));
    }
    statements.push(env.DB.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').bind(BACKFILL_KEY, nowStr));
  } else if (!v2Done) {
    const trueFoodTs = easternNoonUtc(2025, 9, 27);
    for (const r of results ?? []) {
      const norm = normalizeRestaurantName(stripDiacritics(r.name));
      if (norm === 'true food kitchen' || norm.startsWith('true food ')) {
        statements.push(env.DB.prepare('UPDATE dishes SET eaten_at = ? WHERE restaurant_id = ?').bind(trueFoodTs, r.id));
        statements.push(env.DB.prepare('UPDATE restaurants SET updated_at = ? WHERE id = ?').bind(trueFoodTs, r.id));
      }
    }
  }

  statements.push(
    env.DB.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').bind(TRUE_FOOD_FIX_KEY, nowStr),
  );

  try {
    await env.DB.batch(statements);
    appliedDbs.add(env.DB);
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
      await env.DB.batch(statements);
      appliedDbs.add(env.DB);
    }
  }
}
