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

interface Palette {
  background: string;
  park: string;
  water: string;
  road: string;
  roadCasing: string;
  building: string;
  label: string;
  labelHalo: string;
}

const LIGHT: Palette = {
  background: '#F2ECE2',
  park: '#E4F0E6',
  water: '#CFE3EF',
  road: '#FFFFFF',
  roadCasing: '#E0D8CC',
  building: '#FBF7F0',
  label: '#5A6B70',
  labelHalo: '#F2ECE2',
};

const DARK: Palette = {
  background: '#192125',
  park: '#1E2D28',
  water: '#172C39',
  road: '#2C383D',
  roadCasing: '#232E33',
  building: '#253138',
  label: '#9EB0B2',
  labelHalo: '#192125',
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

  return {
    version: 8,
    ...(glyphs === null ? {} : { glyphs }),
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
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: { 'fill-color': palette.water },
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
        id: 'road-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ROADS_FILTER,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': palette.roadCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 18, 12],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 18, 9],
        },
      },
      {
        id: 'buildings',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        paint: {
          'fill-extrusion-color': palette.building,
          'fill-extrusion-height': BUILDING_HEIGHT_EXPRESSION,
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
