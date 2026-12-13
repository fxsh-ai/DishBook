import { haversineMeters } from './types';

/** Places closer than this chain into one region, so Paramus, Hackensack and Rochelle Park read as one. */
export const REGION_LINK_METERS = 12_000;

export interface RegionPlace {
  area: string;
  lat?: number | null;
  lng?: number | null;
}

export interface Region<T> {
  key: string;
  label: string;
  /** True for the region the user is in (or the biggest one when their location is unknown). */
  home: boolean;
  places: T[];
}

interface Coords {
  lat: number;
  lng: number;
}

function coordsOf(place: RegionPlace): Coords | null {
  return typeof place.lat === 'number' && typeof place.lng === 'number' ? { lat: place.lat, lng: place.lng } : null;
}

function mostCommonArea(places: RegionPlace[]): {
  area: string;
  distinct: number;
} {
  // Keyed case-insensitively; the first spelling seen is the one shown.
  const counts = new Map<string, { area: string; count: number }>();
  for (const p of places) {
    const key = p.area.toLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { area: p.area, count: 1 });
  }
  let best = '';
  let bestCount = 0;
  for (const { area, count } of counts.values()) {
    if (count > bestCount) {
      best = area;
      bestCount = count;
    }
  }
  return { area: best, distinct: counts.size };
}

/**
 * Groups places into regions by single-link distance: two places share a region when a chain of
 * places, each within REGION_LINK_METERS of the next, connects them. Places without coordinates
 * join the region that already holds their area name, else form a region of their own area.
 * Input order is kept inside each region, and regions are ordered by their first place, except
 * that the home region always comes first.
 */
export function groupByRegion<T extends RegionPlace>(places: T[], user: Coords | null = null): Region<T>[] {
  const parent = places.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root] ?? root;
    // Path compression keeps later lookups flat.
    while (i !== root) {
      const next = parent[i] ?? root;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const coords = places.map(coordsOf);

  for (let i = 0; i < places.length; i++) {
    const a = coords[i];
    if (!a) continue;
    for (let j = i + 1; j < places.length; j++) {
      const b = coords[j];
      if (b && haversineMeters(a.lat, a.lng, b.lat, b.lng) <= REGION_LINK_METERS) parent[find(j)] = find(i);
    }
  }

  // Coordinate-less places adopt the region of a located place with the same area name.
  const rootByArea = new Map<string, number>();
  places.forEach((p, i) => {
    if (coords[i] && !rootByArea.has(p.area.toLowerCase())) rootByArea.set(p.area.toLowerCase(), find(i));
  });
  places.forEach((p, i) => {
    if (coords[i]) return;
    const key = p.area.toLowerCase();
    const root = rootByArea.get(key);
    if (root !== undefined) parent[i] = root;
    else rootByArea.set(key, i);
  });

  const groups = new Map<number, { indexes: number[]; members: T[] }>();
  places.forEach((p, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) {
      group.indexes.push(i);
      group.members.push(p);
    } else groups.set(root, { indexes: [i], members: [p] });
  });

  const userDistance = (indexes: number[]): number => {
    if (!user) return Infinity;
    return indexes.reduce((best, i) => {
      const c = coords[i];
      return c ? Math.min(best, haversineMeters(user.lat, user.lng, c.lat, c.lng)) : best;
    }, Infinity);
  };

  const regions = [...groups.values()].map(({ indexes, members }) => {
    const { area, distinct } = mostCommonArea(members);
    return {
      key: `region-${indexes[0]}`,
      label: distinct > 1 ? `${area} area` : area,
      home: false,
      places: members,
      fromUser: userDistance(indexes),
    };
  });

  // Only the single closest region can be "Near you", even when the user sits between two.
  const closest = regions.reduce<(typeof regions)[number] | null>(
    (best, r) => (!best || r.fromUser < best.fromUser ? r : best),
    null,
  );
  if (closest && closest.fromUser <= REGION_LINK_METERS) {
    closest.home = true;
    closest.label = 'Near you';
  } else if (!user && regions.length > 0) {
    // Without a location, lead with where the family eats most; with one, keep the caller's nearest-first order.
    const largest = regions.reduce((best, r) => (r.places.length > best.places.length ? r : best));
    largest.home = true;
  }

  const ordered = [...regions.filter((r) => r.home), ...regions.filter((r) => !r.home)];
  return ordered.map(({ fromUser: _fromUser, ...region }) => region);
}
