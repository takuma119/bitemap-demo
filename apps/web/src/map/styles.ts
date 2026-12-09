/**
 * The app's own MapLibre styles (`design.md` §7): a calm paper diorama for the
 * day ("town-day") and the v3 slate palette for the night. Tiles come from
 * OpenFreeMap's OpenMapTiles vector schema; the tile URL stays configurable so
 * the app never hard-codes a vendor in a test.
 */
import { MAP_TILE_ORIGINS } from '@bitemap/shared';
import type { ExpressionSpecification, FilterSpecification, StyleSpecification } from 'maplibre-gl';

export type MapStyleMode = 'light' | 'dark';

export interface BuildMapStyleOptions {
  /** Planet TileJSON endpoint. */
  tileUrl?: string;
  /** Glyph template; pass `null` to omit glyphs (offline mocks). */
  glyphsUrl?: string | null;
}

/** Toy buildings are pressed down to 0.6 of their real height. */
export const BUILDING_HEIGHT_FACTOR = 0.6;

/** OpenMapTiles building height expression, scaled to toy height. */
export const BUILDING_HEIGHT_EXPRESSION: ExpressionSpecification = [
  '*',
  ['coalesce', ['get', 'render_height'], ['get', 'height'], 6],
  BUILDING_HEIGHT_FACTOR,
];

/** OpenFreeMap planet endpoint, overridable through Vite env. */
export const DEFAULT_TILE_SOURCE_URL =
  (import.meta.env.VITE_TILE_SOURCE_URL as string | undefined) ??
  `${MAP_TILE_ORIGINS[0] ?? 'https://tiles.openfreemap.org'}/planet`;

/** CJK labels are drawn from the local system font; no CJK glyph downloads. */
export const MAP_LOCAL_IDEOGRAPH_FONT =
  "'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";

const ROADS_FILTER: FilterSpecification = [
  'in',
  ['get', 'class'],
  ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'street']],
];

const PARK_FILTER: FilterSpecification = [
  'in',
  ['get', 'class'],
  ['literal', ['park', 'grass', 'wood', 'forest', 'meadow', 'recreation_ground']],
];

const LOT_FILTER: FilterSpecification = [
  'in',
  ['get', 'class'],
  [
    'literal',
    [
      'residential',
      'commercial',
      'retail',
      'school',
      'college',
      'university',
      'neighbourhood',
      'suburb',
    ],
  ],
];

const SERVICE_ROADS_FILTER: FilterSpecification = [
  'in',
  ['get', 'class'],
  ['literal', ['service', 'pedestrian', 'path', 'footway']],
];

interface Palette {
  background: string;
  lot: string;
  park: string;
  water: string;
  road: string;
  roadCasing: string;
  roadDash: string;
  roadLights: string;
  buildings: readonly [string, string, string, string, string];
  label: string;
  labelHalo: string;
}

const LIGHT: Palette = {
  background: '#FAF0CE',
  lot: '#FCEFC7',
  park: '#C9EB9C',
  water: '#7AC2CE',
  road: '#FFFEFA',
  roadCasing: '#DEC595',
  roadDash: '#EDE0BE',
  roadLights: '#FFD466',
  buildings: ['#B6D49F', '#B4D0D6', '#F0CB74', '#ECA87E', '#EAD9BC'],
  label: '#5A6B70',
  labelHalo: '#FFFEFA',
};

const DARK: Palette = {
  background: '#0D191F',
  lot: '#112028',
  park: '#162E29',
  water: '#13313D',
  road: '#12222B',
  roadCasing: '#1E343E',
  roadDash: '#FFD466',
  roadLights: '#FFD466',
  buildings: ['#172E2C', '#1A2536', '#26232D', '#1C2B27', '#1F2B34'],
  label: '#9EB0B2',
  labelHalo: '#0D191F',
};

function glyphsFor(tileUrl: string): string {
  return `${tileUrl.replace(/\/planet\/?$/, '')}/fonts/{fontstack}/{range}.pbf`;
}

/** Builds a complete MapLibre style for the given mode. */
export function buildMapStyle(
  mode: MapStyleMode,
  opts: BuildMapStyleOptions = {},
): StyleSpecification {
  const palette = mode === 'light' ? LIGHT : DARK;
  const tileUrl = opts.tileUrl ?? DEFAULT_TILE_SOURCE_URL;
  const glyphs = opts.glyphsUrl === undefined ? glyphsFor(tileUrl) : opts.glyphsUrl;

  const buildingColor: ExpressionSpecification = [
    'match',
    [
      '%',
      [
        'abs',
        [
          'round',
          [
            '+',
            ['to-number', ['id'], 0],
            ['*', ['coalesce', ['get', 'render_height'], ['get', 'height'], 8], 7],
          ],
        ],
      ],
      5,
    ],
    0,
    palette.buildings[0],
    1,
    palette.buildings[1],
    2,
    palette.buildings[2],
    3,
    palette.buildings[3],
    palette.buildings[4],
  ];

  return {
    version: 8,
    ...(glyphs === null ? {} : { glyphs }),
    light:
      mode === 'light'
        ? { anchor: 'viewport', color: '#FFFDF5', intensity: 0.35, position: [1.15, 210, 35] }
        : { anchor: 'viewport', color: '#8FAEC0', intensity: 0.25, position: [1.15, 210, 35] },
    // No sprite: BiteMap draws its own food icons over DOM markers.
    sources: {
      openmaptiles: {
        type: 'vector',
        url: tileUrl,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': palette.background },
      },
      {
        id: 'block-lots',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: LOT_FILTER,
        paint: { 'fill-color': palette.lot, 'fill-opacity': 0.95 },
      },
      {
        id: 'parks',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: PARK_FILTER,
        paint: { 'fill-color': palette.park, 'fill-opacity': 0.95 },
      },
      {
        id: 'park-lots',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: { 'fill-color': palette.park, 'fill-opacity': 0.85 },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: { 'fill-color': palette.water },
      },
      {
        id: 'service-roads-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: SERVICE_ROADS_FILTER,
        minzoom: 15,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.roadCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 2, 18, 5, 20, 9],
        },
      },
      {
        id: 'service-roads',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: SERVICE_ROADS_FILTER,
        minzoom: 15,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.road,
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 1, 18, 3.5, 20, 6.5],
        },
      },
      {
        id: 'road-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ROADS_FILTER,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.roadCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 15, 9, 18, 22, 20, 42],
        },
      },
      {
        id: 'roads',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ROADS_FILTER,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.road,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 15, 6, 18, 17, 20, 34],
        },
      },
      {
        id: 'road-accent',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ROADS_FILTER,
        minzoom: 15.5,
        layout:
          mode === 'dark'
            ? { 'line-cap': 'round', 'line-join': 'round' }
            : { 'line-join': 'round' },
        paint:
          mode === 'light'
            ? {
                'line-color': palette.roadDash,
                'line-width': ['interpolate', ['linear'], ['zoom'], 15.5, 1, 19, 2],
                'line-dasharray': [4, 5],
              }
            : {
                'line-color': palette.roadLights,
                'line-width': ['interpolate', ['linear'], ['zoom'], 15.5, 1.5, 19, 3.2],
                'line-dasharray': [0.1, 5.5],
                'line-opacity': 0.85,
              },
      },
      {
        id: 'buildings',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        paint: {
          'fill-extrusion-color': buildingColor,
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            16.0,
            0,
            16.8,
            BUILDING_HEIGHT_EXPRESSION,
          ],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.96,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'street-names',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        layout: {
          'text-field': [
            'coalesce',
            ['get', 'name:zh-Hant'],
            ['get', 'name:zh'],
            ['get', 'name'],
            ['get', 'name:latin'],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': 12,
          'symbol-placement': 'line',
          'text-max-angle': 30,
        },
        paint: {
          'text-color': palette.label,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.2,
        },
      },
    ],
  };
}
