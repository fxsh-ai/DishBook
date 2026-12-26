import { describe, expect, it } from 'vitest';
import { pickObviousPlace, rankPlaceSuggestions, type PlaceSuggestion } from '../../domain/placeSuggestions';
import { groupByRegion } from '../../domain/regions';
import type { ExternalNearbyPlace, Restaurant } from '../../domain/types';

/** About 11.1 m of latitude. */
const M11 = 0.0001;
const HOME = { lat: 40.9, lng: -74.07 };

function restaurant(id: string, name: string, area: string, lat: number | null, lng: number | null): Restaurant {
  return {
    id,
    name,
    area,
    address: null,
    lat,
    lng,
    externalPlaceId: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

function external(id: string, name: string, metersNorth: number): ExternalNearbyPlace {
  return {
    externalPlaceId: id,
    name,
    area: 'Paramus',
    address: null,
    lat: HOME.lat + (metersNorth / 11.1) * M11,
    lng: HOME.lng,
    distanceMeters: metersNorth,
  };
}

function suggestion(key: string, distanceMeters: number | null): PlaceSuggestion {
  return {
    key,
    target: { name: key, area: 'Paramus' },
    distanceMeters,
    logged: false,
  };
}

describe('groupByRegion', () => {
  it('links nearby towns into one region and keeps far ones apart, home region first', () => {
    const places = [
      restaurant('a', 'Raku', 'East Village', 40.7272, -73.9866),
      restaurant('b', 'Kfood', 'Paramus', 40.9454, -74.0712),
      restaurant('c', 'Taco', 'Hackensack', 40.8859, -74.0435),
      restaurant('d', 'Pho', 'Paramus', 40.95, -74.07),
    ];
    const regions = groupByRegion(places, HOME);

    expect(regions.map((r) => r.label)).toEqual(['Paramus area', 'East Village']);
    expect(regions[0]?.places.map((p) => p.id)).toEqual(['b', 'c', 'd']);
    expect(regions[0]?.home).toBe(true);
  });

  it('puts only the closest region first when the user sits between two', () => {
    const fortLee = { lat: 40.8509, lng: -73.9701 };
    const regions = groupByRegion(
      [restaurant('a', 'Tavern', 'Paramus', 40.93, -74.06), restaurant('b', 'Sylvia', 'Harlem', 40.81, -73.95)],
      fortLee,
    );

    expect(regions.map((r) => r.label)).toEqual(['Harlem', 'Paramus']);
    expect(regions[0]?.places.map((p) => p.id)).toEqual(['b']);
  });

  it('keeps the given nearest-first order when the user is far from every region', () => {
    const chicago = { lat: 41.88, lng: -87.63 };
    const regions = groupByRegion(
      [
        restaurant('a', 'Raku', 'East Village', 40.7272, -73.9866),
        restaurant('b', 'Kfood', 'Paramus', 40.9454, -74.0712),
        restaurant('c', 'Pho', 'Paramus', 40.95, -74.07),
      ],
      chicago,
    );

    expect(regions.map((r) => r.label)).toEqual(['East Village', 'Paramus']);
    expect(regions.some((r) => r.home)).toBe(false);
  });

  it('puts places without coordinates with located places of the same area', () => {
    const regions = groupByRegion([
      restaurant('a', 'Kfood', 'Paramus', 40.9454, -74.0712),
      restaurant('b', 'Old spot', 'paramus', null, null),
      restaurant('c', 'Mystery', 'Flushing', null, null),
    ]);

    expect(regions.map((r) => r.places.map((p) => p.id))).toEqual([['a', 'b'], ['c']]);
    expect(regions[0]?.label).toBe('Paramus');
  });

  it('names a multi-town region after its most common area when the user is elsewhere', () => {
    const regions = groupByRegion(
      [
        restaurant('a', 'A', 'Paramus', 40.9454, -74.0712),
        restaurant('b', 'B', 'Paramus', 40.95, -74.07),
        restaurant('c', 'C', 'Hackensack', 40.8859, -74.0435),
      ],
      { lat: 34.05, lng: -118.24 },
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]?.label).toBe('Paramus area');
  });
});

describe('rankPlaceSuggestions', () => {
  it('shows typed matches across both logged and unvisited external places, with a logged place winning over its map duplicate', () => {
    const logged = restaurant('r1', 'Kfood', 'Paramus', HOME.lat + 5 * M11, HOME.lng);
    const result = rankPlaceSuggestions({
      query: 'k',
      user: HOME,
      nearby: null,
      textMatches: [
        external('far', 'Kbbq Far', 900),
        external('dup', 'Kfood', 60),
        external('door', 'Kebab', 140),
        external('near', 'Kimchi', 200),
      ],
      restaurants: [logged],
    });

    expect(result.map((s) => s.target.name)).toEqual(['Kfood', 'Kebab', 'Kimchi', 'Kbbq Far']);
    expect(result[0]?.logged).toBe(true);
    expect(result[3]?.logged).toBe(false);
  });

  it('ranks every typed match nearest first when none is within 0.1 mi', () => {
    const result = rankPlaceSuggestions({
      query: 'k',
      user: HOME,
      nearby: null,
      textMatches: [external('far', 'Kbbq Far', 900), external('near', 'Kimchi', 200)],
      restaurants: [],
    });
    expect(result.map((s) => s.target.name)).toEqual(['Kimchi', 'Kbbq Far']);
  });

  it('suggests nearby map places within 200m nearest first and skips farther places across town', () => {
    const loggedFar = {
      ...restaurant('r1', 'Old Favorite', 'Paramus', HOME.lat + (1300 / 11.1) * M11, HOME.lng),
      distanceMeters: 1300,
    };
    const result = rankPlaceSuggestions({
      query: '',
      user: HOME,
      nearby: {
        currentArea: 'Paramus',
        loggedNearby: [loggedFar],
        externalNearby: [
          external('b', 'Bistro', 240),
          external('a', 'Diner', 150),
          external('c', 'Cafe', 190),
        ],
        source: 'google',
      },
      textMatches: [],
      restaurants: [loggedFar],
    });
    expect(result.map((s) => s.target.name)).toEqual(['Diner', 'Cafe']);
  });

  it('drops far places when the user is sitting in one', () => {
    const result = rankPlaceSuggestions({
      query: '',
      user: HOME,
      nearby: {
        currentArea: 'Paramus',
        loggedNearby: [],
        externalNearby: [external('far', 'Far', 1300), external('here', 'Here', 20), external('door', 'Next Door', 90)],
        source: 'google',
      },
      textMatches: [],
      restaurants: [],
    });
    expect(result.map((s) => s.target.name)).toEqual(['Here', 'Next Door']);
  });

  it('shows no unasked suggestions when there is no query and no location', () => {
    const recents = ['a', 'b', 'c', 'd', 'e'].map((id) => restaurant(id, id, 'Paramus', null, null));
    const result = rankPlaceSuggestions({
      query: '',
      user: null,
      nearby: null,
      textMatches: [],
      restaurants: recents,
    });
    expect(result).toEqual([]);
  });

  it('does not recommend places across town when nothing is within 300m', () => {
    const result = rankPlaceSuggestions({
      query: '',
      user: HOME,
      nearby: {
        currentArea: 'Paramus',
        loggedNearby: [],
        externalNearby: [external('b', 'Highway Diner', 1400), external('a', 'Plaza Ramen', 800)],
        source: 'osm',
      },
      textMatches: [],
      restaurants: [],
    });
    expect(result).toEqual([]);
  });

  it('matches nearby map places as well as logged places when typing and excludes the unplaced bucket', () => {
    const unplaced = restaurant('__unplaced__', 'Needs a place', 'Unplaced', null, null);
    const visited = restaurant('r-1', 'Ramen Azuma', 'Paramus', HOME.lat + 30 * M11, HOME.lng);
    const result = rankPlaceSuggestions({
      query: 'ram',
      user: HOME,
      nearby: {
        currentArea: 'Paramus',
        loggedNearby: [],
        externalNearby: [external('n1', 'Ramen Factory', 220)],
        source: 'osm',
      },
      textMatches: [],
      restaurants: [unplaced, visited],
    });
    expect(result.map((s) => s.target.name)).toEqual(['Ramen Factory', 'Ramen Azuma']);
    expect(result.some((s) => s.target.id === '__unplaced__')).toBe(false);
  });
});

describe('pickObviousPlace', () => {
  it('picks the place the phone is standing in when the next one is clearly farther', () => {
    expect(pickObviousPlace([suggestion('here', 12), suggestion('next door', 70)])?.key).toBe('here');
    expect(pickObviousPlace([suggestion('only', 30)])?.key).toBe('only');
  });

  it('does not guess when two places are close together or none is close', () => {
    expect(pickObviousPlace([suggestion('a', 12), suggestion('b', 30)])).toBeNull();
    expect(pickObviousPlace([suggestion('a', 120)])).toBeNull();
    expect(pickObviousPlace([suggestion('a', null)])).toBeNull();
    expect(pickObviousPlace([])).toBeNull();
  });
});
