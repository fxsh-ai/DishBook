const DAY_MS = 86_400_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Local-midnight `yyyy-mm-dd` for a Date (no UTC shift). */
export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Parses `yyyy-mm-dd` as a local-midnight Date. */
export function parseISODate(iso: string): Date {
  const [y = NaN, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysISO(iso: string, n: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** All dates from startISO through endISO inclusive (local). Empty when start is after end. */
export function isoDateRange(startISO: string, endISO: string): string[] {
  const out: string[] = [];
  let cur = startISO;
  let guard = 0;
  while (cur <= endISO && guard < 366) {
    out.push(cur);
    cur = addDaysISO(cur, 1);
    guard += 1;
  }
  return out;
}

function parseStrictISODate(iso: string): Date | null {
  if (!ISO_RE.test(iso)) return null;
  const [y = NaN, m = NaN, d = NaN] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null;
  }
  return date;
}

/**
 * Whole calendar days from fromISO until targetISO. Null when either input
 * is not a valid ISO date.
 */
export function daysUntilDate(targetISO: string, fromISO: string = toISODate(new Date())): number | null {
  const target = parseStrictISODate(targetISO);
  const from = parseStrictISODate(fromISO);
  if (!target || !from) return null;
  return Math.round((target.getTime() - from.getTime()) / DAY_MS);
}
