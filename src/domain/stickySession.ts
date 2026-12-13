export interface StickyRestaurantChoice {
  id: string;
  name: string;
  area: string;
  savedAt: number;
}

const STICKY_KEY = 'dishbook:sticky-restaurant:v1';
export const STICKY_RESTAURANT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export function readStickyRestaurant(now = Date.now()): StickyRestaurantChoice | null {
  try {
    const raw = localStorage.getItem(STICKY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StickyRestaurantChoice>;
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.area !== 'string' ||
      typeof parsed.savedAt !== 'number'
    ) {
      return null;
    }
    if (now - parsed.savedAt > STICKY_RESTAURANT_TTL_MS) {
      localStorage.removeItem(STICKY_KEY);
      return null;
    }
    return {
      id: parsed.id,
      name: parsed.name,
      area: parsed.area,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function writeStickyRestaurant(restaurant: { id: string; name: string; area: string }, now = Date.now()): void {
  try {
    const payload: StickyRestaurantChoice = {
      id: restaurant.id,
      name: restaurant.name,
      area: restaurant.area,
      savedAt: now,
    };
    localStorage.setItem(STICKY_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function clearStickyRestaurant(): void {
  try {
    localStorage.removeItem(STICKY_KEY);
  } catch {
    // Ignore storage errors
  }
}
