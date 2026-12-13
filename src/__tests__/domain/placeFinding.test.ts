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

    expect(regions.map((r) => r.label)).toEqual(['Near you', 'East Village']);
    expect(regions[0]?.places.map((p) => p.id)).toEqual(['b', 'c', 'd']);
    expect(regions[0]?.home).toBe(true);
  });

  it('names only the closest region "Near you" when the user sits between two', () => {
    const fortLee = { lat: 40.8509, lng: -73.9701 };
    const regions = groupByRegion(
      [restaurant('a', 'Tavern', 'Paramus', 40.93, -74.06), restaurant('b', 'Sylvia', 'Harlem', 40.81, -73.95)],
      fortLee,
    );

    expect(regions.map((r) => r.label)).toEqual(['Near you', 'Paramus']);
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
  it('ranks typed matches by distance and lets a logged place win over its map duplicate', () => {
    const logged = restaurant('r1', 'Kfood', 'Paramus', HOME.lat + 5 * M11, HOME.lng);
    const result = rankPlaceSuggestions({
      query: 'k',
      user: HOME,
      nearby: null,
      textMatches: [external('far', 'Kbbq Far', 900), external('dup', 'Kfood', 60), external('near', 'Kimchi', 200)],
      restaurants: [logged],
    });

    expect(result.map((s) => s.target.name)).toEqual(['Kfood', 'Kimchi', 'Kbbq Far']);
    expect(result[0]?.logged).toBe(true);
  });

  it('falls back to recent places when there is no query and no location', () => {
    const recents = ['a', 'b', 'c', 'd', 'e'].map((id) => restaurant(id, id, 'Paramus', null, null));
    const result = rankPlaceSuggestions({
      query: '',
      user: null,
      nearby: null,
      textMatches: [],
      restaurants: recents,
    });
    expect(result.map((s) => s.target.id)).toEqual(['a', 'b', 'c', 'd']);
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
