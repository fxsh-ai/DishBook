/** Who ate a dish: picked from the family list, saved on the dish as one comma-separated name list. */

export const DEFAULT_FAMILY = ['Jonah', 'Elijah', 'Danny', 'Diana'] as const;

/** Added guests stay available as chips on this device for one week, then expire automatically. */
export const GUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const STORAGE_KEY = 'dishbook.family.extra';

interface StoredGuest {
  name: string;
  addedAt: number;
}

function readStoredGuests(now = Date.now()): StoredGuest[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Saved family list is not an array.');

  const active: StoredGuest[] = [];
  let changed = false;
  for (const item of parsed) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) {
        active.push({ name: trimmed, addedAt: now });
        changed = true;
      }
      continue;
    }
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as StoredGuest).name === 'string' &&
      typeof (item as StoredGuest).addedAt === 'number'
    ) {
      const trimmed = (item as StoredGuest).name.trim();
      if (trimmed && now - (item as StoredGuest).addedAt < GUEST_TTL_MS) {
        active.push({ name: trimmed, addedAt: (item as StoredGuest).addedAt });
      } else {
        changed = true;
      }
    } else {
      changed = true;
    }
  }

  if (changed) {
    if (active.length > 0) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
    else window.localStorage.removeItem(STORAGE_KEY);
  }
  return active;
}

/** Names added recently, kept on this device for one week. */
export function readAddedFamily(now = Date.now()): string[] {
  return readStoredGuests(now).map((g) => g.name);
}

export function addFamilyMember(name: string, now = Date.now()): string[] {
  const trimmed = name.trim();
  if (!trimmed) return readAddedFamily(now);
  const key = trimmed.toLowerCase();
  const next = [
    ...readStoredGuests(now).filter((g) => g.name.toLowerCase() !== key),
    { name: trimmed, addedAt: now },
  ];
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next.map((g) => g.name);
}

export function removeFamilyMember(name: string, now = Date.now()): string[] {
  const key = name.trim().toLowerCase();
  const next = readStoredGuests(now).filter((g) => g.name.toLowerCase() !== key);
  if (next.length > 0) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  else window.localStorage.removeItem(STORAGE_KEY);
  return next.map((g) => g.name);
}

export function familyList(added: readonly string[]): string[] {
  const seen = new Set<string>();
  return [...DEFAULT_FAMILY, ...added].filter((n) => {
    const k = n.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function formatEaters(names: readonly string[]): string | null {
  const joined = names
    .map((n) => n.trim())
    .filter(Boolean)
    .join(', ');
  return joined || null;
}

export function parseEaters(loggedBy: string | null | undefined): string[] {
  return (loggedBy ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
}
