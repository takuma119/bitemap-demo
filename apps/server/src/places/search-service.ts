/**
 * §14 search index builder: turns one town's active places into the pure
 * matcher's `SearchIndex`. The static part (places, cuisine labels, street and
 * zone membership) is cached per town until its place rows change; open counts
 * are recomputed for every call because they depend on the clock.
 */
import {
  CUISINE_KEYWORDS,
  CUISINES,
  SEARCH_SPOT_RADIUS_M,
  SEARCH_STREET_FALLBACK_RADIUS_M,
  haversineM,
  openState,
  type LatLng,
} from '@bitemap/shared';
import { and, eq, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { DbHandle } from '../db';
import { places, townSpots, townZones } from '../db/schema';
import { loadPlaceExtras } from './browse';
import type { IndexCuisineLabel, IndexLocation, IndexPlace, SearchIndex } from './matcher';
import { searchInitials } from './search-index';

/** The address token that names a street: 實踐路, 中北路, 夜市巷, 環道 … */
const STREET_SUFFIX = /[路街巷道]$/u;

/**
 * The street from an address's leading token, e.g. 「實踐路 21 號」 → 實踐路,
 * 「中北路 18 巷」 → 中北路. `null` when the token does not end in a suffix.
 */
export function streetFromAddress(address: string | null): string | null {
  if (address === null) return null;
  const token = (address.trim().split(/\s+/u)[0] ?? '').trim();
  return token !== '' && STREET_SUFFIX.test(token) ? token : null;
}

interface StreetWay {
  name: string;
  coords: ReadonlyArray<readonly [number, number]>;
}

interface StreetsFile {
  ways: Array<{ name?: string; coords: Array<[number, number]> }>;
}

/** Loaded once; the file is committed seed data. */
let streetWays: readonly StreetWay[] | null = null;

function loadStreetWays(): readonly StreetWay[] {
  if (streetWays !== null) return streetWays;
  const path = fileURLToPath(new URL('../../seed/streets.json', import.meta.url));
  const file = JSON.parse(readFileSync(path, 'utf8')) as StreetsFile;
  streetWays = file.ways
    .filter((way): way is { name: string; coords: Array<[number, number]> } => {
      return typeof way.name === 'string' && way.name.trim() !== '';
    })
    .map((way) => ({ name: way.name.trim(), coords: way.coords }));
  return streetWays;
}

/** Equirectangular distance from `point` to segment `a`–`b`, in metres. */
function segmentDistanceM(
  point: LatLng,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const latScale = 111_320;
  const lngScale = latScale * Math.cos((point.lat * Math.PI) / 180);
  const ax = (a[1] - point.lng) * lngScale;
  const ay = (a[0] - point.lat) * latScale;
  const bx = (b[1] - point.lng) * lngScale;
  const by = (b[0] - point.lat) * latScale;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * The nearest named way within `SEARCH_STREET_FALLBACK_RADIUS_M`, or `null`.
 * Used when a place's address has no street token (mock places may have none).
 */
export function nearestStreetName(point: LatLng): string | null {
  let bestName: string | null = null;
  let bestM = SEARCH_STREET_FALLBACK_RADIUS_M;
  for (const way of loadStreetWays()) {
    for (let index = 0; index + 1 < way.coords.length; index += 1) {
      const start = way.coords[index];
      const end = way.coords[index + 1];
      if (start === undefined || end === undefined) continue;
      const distanceM = segmentDistanceM(point, start, end);
      if (distanceM < bestM) {
        bestM = distanceM;
        bestName = way.name;
      }
    }
  }
  return bestName;
}

interface StaticLocation {
  kind: IndexLocation['kind'];
  id: string;
  name: string;
  lat: number;
  lng: number;
  memberIds: readonly string[];
}

interface StaticSearchIndex {
  places: readonly IndexPlace[];
  cuisineLabels: readonly IndexCuisineLabel[];
  locations: readonly StaticLocation[];
}

/** One static index per (DB handle, town); keyed by place count and revision. */
const staticCache = new WeakMap<DbHandle, Map<string, { key: string; index: StaticSearchIndex }>>();

/**
 * Drops a town's cached static index. Contributions call it after a write:
 * the count/`updated_at` key alone misses edits made under a frozen clock.
 */
export function invalidateSearchIndex(h: DbHandle, townId: string | null): void {
  if (townId === null) return;
  staticCache.get(h)?.delete(townId);
}

function cuisineLabels(): IndexCuisineLabel[] {
  const labels: IndexCuisineLabel[] = [];
  for (const cuisine of CUISINES) {
    const seen = new Set<string>();
    for (const label of [cuisine.zh, ...CUISINE_KEYWORDS[cuisine.key]]) {
      if (seen.has(label)) continue;
      seen.add(label);
      labels.push({
        category: cuisine.key,
        label,
        initials: searchInitials(label),
      });
    }
  }
  return labels;
}

function buildStaticIndex(h: DbHandle, townId: string): StaticSearchIndex {
  const rows = h.db
    .select({
      id: places.id,
      name: places.name,
      category: places.category,
      lat: places.lat,
      lng: places.lng,
      address: places.address,
      searchName: places.searchName,
      searchInitials: places.searchInitials,
    })
    .from(places)
    .where(and(eq(places.townId, townId), eq(places.status, 'active')))
    .all();

  const zoneRows = h.db.select().from(townZones).where(eq(townZones.townId, townId)).all();
  const spotRows = h.db
    .select()
    .from(townSpots)
    .where(eq(townSpots.townId, townId))
    .orderBy(townSpots.sort)
    .all();

  interface StreetAccumulator {
    latSum: number;
    lngSum: number;
    count: number;
    ids: string[];
  }
  const streets = new Map<string, StreetAccumulator>();
  const streetOf = new Map<string, string>();

  for (const row of rows) {
    const point = { lat: row.lat, lng: row.lng };
    const street = streetFromAddress(row.address) ?? nearestStreetName(point);
    if (street === null) continue;
    streetOf.set(row.id, street);
    const accumulator = streets.get(street) ?? { latSum: 0, lngSum: 0, count: 0, ids: [] };
    accumulator.latSum += row.lat;
    accumulator.lngSum += row.lng;
    accumulator.count += 1;
    accumulator.ids.push(row.id);
    streets.set(street, accumulator);
  }

  const placeIndex: IndexPlace[] = [];
  for (const row of rows) {
    const point = { lat: row.lat, lng: row.lng };
    const cuisine = CUISINES.find((entry) => entry.key === row.category);
    const keywords = new Set<string>();
    if (cuisine !== undefined) keywords.add(cuisine.zh);
    for (const keyword of CUISINE_KEYWORDS[row.category]) keywords.add(keyword);
    const street = streetOf.get(row.id);
    if (street !== undefined) keywords.add(street);
    for (const zone of zoneRows) {
      if (haversineM(point, { lat: zone.centerLat, lng: zone.centerLng }) <= zone.radiusM) {
        keywords.add(zone.name);
      }
    }
    placeIndex.push({
      id: row.id,
      name: row.name,
      category: row.category,
      lat: row.lat,
      lng: row.lng,
      searchName: row.searchName,
      searchInitials: row.searchInitials,
      keywords: [...keywords],
    });
  }

  const locations: StaticLocation[] = [];
  for (const [name, accumulator] of streets) {
    locations.push({
      kind: 'street',
      id: `street:${name}`,
      name,
      lat: accumulator.latSum / accumulator.count,
      lng: accumulator.lngSum / accumulator.count,
      memberIds: accumulator.ids,
    });
  }
  for (const zone of zoneRows) {
    locations.push({
      kind: 'zone',
      id: zone.id,
      name: zone.name,
      lat: zone.centerLat,
      lng: zone.centerLng,
      memberIds: rows
        .filter(
          (row) =>
            haversineM(
              { lat: row.lat, lng: row.lng },
              { lat: zone.centerLat, lng: zone.centerLng },
            ) <= zone.radiusM,
        )
        .map((row) => row.id),
    });
  }
  for (const spot of spotRows) {
    locations.push({
      kind: 'spot',
      id: spot.id,
      name: spot.name,
      lat: spot.lat,
      lng: spot.lng,
      memberIds: rows
        .filter(
          (row) =>
            haversineM({ lat: row.lat, lng: row.lng }, { lat: spot.lat, lng: spot.lng }) <=
            SEARCH_SPOT_RADIUS_M,
        )
        .map((row) => row.id),
    });
  }

  return { places: placeIndex, cuisineLabels: cuisineLabels(), locations };
}

/** The cached static index for a town, rebuilt when its active places change. */
function staticIndexFor(h: DbHandle, townId: string): StaticSearchIndex {
  const version = h.db
    .select({
      count: sql<number>`count(*)`,
      latest: sql<number | null>`max(${places.updatedAt})`,
    })
    .from(places)
    .where(and(eq(places.townId, townId), eq(places.status, 'active')))
    .get();
  const key = `${version?.count ?? 0}:${version?.latest ?? 0}`;

  let cache = staticCache.get(h);
  if (cache === undefined) {
    cache = new Map();
    staticCache.set(h, cache);
  }
  const cached = cache.get(townId);
  if (cached !== undefined && cached.key === key) return cached.index;
  const index = buildStaticIndex(h, townId);
  cache.set(townId, { key, index });
  return index;
}

/**
 * Builds one town's index at `now`: the cached static part plus per-call open
 * states. A missing town yields an empty index.
 */
export function buildSearchIndex(h: DbHandle, townId: string | null, now: number): SearchIndex {
  if (townId === null) return { places: [], cuisineLabels: [], locations: [] };
  const staticIndex = staticIndexFor(h, townId);
  const extras = loadPlaceExtras(
    h,
    staticIndex.places.map((place) => place.id),
  );
  const openIds = new Set<string>();
  for (const place of staticIndex.places) {
    const entry = extras.get(place.id);
    if (entry !== undefined && openState(entry.hours, now)?.open === true) openIds.add(place.id);
  }
  return {
    places: staticIndex.places,
    cuisineLabels: staticIndex.cuisineLabels,
    locations: staticIndex.locations.map((location) => ({
      kind: location.kind,
      id: location.id,
      name: location.name,
      initials: searchInitials(location.name),
      lat: location.lat,
      lng: location.lng,
      openCount: location.memberIds.filter((id) => openIds.has(id)).length,
    })),
  };
}
