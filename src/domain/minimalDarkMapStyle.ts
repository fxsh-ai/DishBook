import type { StyleSpecification } from 'maplibre-gl';

/**
 * Ultra-minimalist dark-mode vector map style powered by OpenFreeMap (100% open-source OpenStreetMap data,
 * zero API key, zero watermarks). Suppresses residential road webs, buildings, rail lines, highway shields,
 * and POI spam so restaurant photo pins stand out cleanly on a calm obsidian canvas.
 */
export const MINIMAL_DARK_MAP_STYLE: StyleSpecification = {
  version: 8,
  name: 'DishBook Minimal Dark',
  sources: {
    openmaptiles: {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
    },
  },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#0f1116',
      },
    },
    {
      id: 'landuse_park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      minzoom: 9,
      filter: ['in', ['get', 'class'], ['literal', ['park', 'cemetery', 'grass']]],
      paint: {
        'fill-color': '#131817',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.25, 13, 0.55],
      },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      filter: ['!=', ['get', 'intermittent'], 1],
      paint: {
        'fill-color': '#07090e',
      },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      minzoom: 11,
      paint: {
        'line-color': '#090d16',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 16, 2],
      },
    },
    {
      id: 'boundary_state',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      minzoom: 4,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: {
        'line-color': '#232833',
        'line-width': 0.8,
        'line-dasharray': [3, 3],
        'line-opacity': 0.65,
      },
    },
    {
      id: 'boundary_country',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      paint: {
        'line-color': '#2e3545',
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.7, 8, 1.4],
      },
    },
    // Minor / residential roads stay completely hidden until zoomed closely into a neighborhood.
    {
      id: 'road_minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 14.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
        ['match', ['get', 'class'], ['minor', 'service'], true, false],
      ],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#191d26',
        'line-width': ['interpolate', ['linear'], ['zoom'], 14.5, 0.6, 17, 2.2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 0.75],
      },
    },
    // Secondary / tertiary roads appear softly only at mid-to-close zoom.
    {
      id: 'road_secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
        ['match', ['get', 'class'], ['secondary', 'tertiary'], true, false],
      ],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#1d222d',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 0.6, 16, 2.8],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.5, 0.85],
      },
    },
    // Primary / trunk avenues appear cleanly around town zoom.
    {
      id: 'road_primary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
        ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
      ],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#242a38',
        'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.7, 15, 3.2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0, 11.5, 0.9],
      },
    },
    // Major highways provide clean regional orientation without visual clutter.
    {
      id: 'road_motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 7,
      filter: [
        'all',
        ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
        ['==', ['get', 'class'], 'motorway'],
      ],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#2b3244',
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.6, 12, 1.8, 16, 4.2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.35, 10, 0.85],
      },
    },
    // Street names only fade in when zoomed down to block level.
    {
      id: 'road_label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 15,
      filter: [
        'all',
        ['!=', ['get', 'class'], 'motorway'],
        ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
      ],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 17, 12],
        'text-max-angle': 30,
      },
      paint: {
        'text-color': '#626b7d',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.5,
      },
    },
    // Neighborhoods / boroughs for local orientation.
    {
      id: 'place_suburb',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 11.5,
      maxzoom: 15.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        ['match', ['get', 'class'], ['suburb', 'neighbourhood', 'quarter'], true, false],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 14, 12.5],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-padding': 14,
      },
      paint: {
        'text-color': '#5c6578',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.5,
      },
    },
    // Towns & villages (e.g. Ridgewood, Fort Lee, Edgewater).
    {
      id: 'place_town',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 9.5,
      maxzoom: 14.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        ['==', ['get', 'class'], 'town'],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 9.5, 11, 13, 13.5],
        'text-padding': 12,
      },
      paint: {
        'text-color': '#788296',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.5,
      },
    },
    // Cities.
    {
      id: 'place_city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 5.5,
      maxzoom: 13.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        ['==', ['get', 'class'], 'city'],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11.5, 11, 15.5],
        'text-padding': 14,
      },
      paint: {
        'text-color': '#9ba5b8',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.8,
      },
    },
    // States when zoomed far out.
    {
      id: 'place_state',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 3.5,
      maxzoom: 8.5,
      filter: [
        'all',
        ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        ['==', ['get', 'class'], 'state'],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.12,
      },
      paint: {
        'text-color': '#555e70',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.5,
      },
    },
    // Countries when zoomed out to continental scale.
    {
      id: 'place_country',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 2,
      maxzoom: 6,
      filter: [
        'all',
        ['match', ['geometry-type'], ['Point', 'MultiPoint'], true, false],
        ['==', ['get', 'class'], 'country'],
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['Noto Sans Regular'],
        'text-size': 12.5,
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.14,
      },
      paint: {
        'text-color': '#788296',
        'text-halo-color': '#0f1116',
        'text-halo-width': 1.6,
      },
    },
  ],
};
