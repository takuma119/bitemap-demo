/**
 * One-off street placement for the 140 mock places (§20.1).
 *
 * Fetches the street lines and campus outline around 中原大學 from Overpass,
 * then places shop fronts 9–14 m off a centreline (8.5–14.5 m from the nearest
 * one after filtering), denser on 實踐路, 中北路 and around 中原夜市. The output
 * (`seed/streets.json`, `seed/mock-places.json`) is committed; no runtime or
 * test path ever calls the network.
 *
 * Usage:
 *   tsx scripts/place-mock-places.ts            # live fetch, then write both files
 *   tsx scripts/place-mock-places.ts --offline  # recompute places from streets.json
 *   tsx scripts/place-mock-places.ts --offline --check  # exit 1 when it differs
 */
import {
  bearingDeg,
  destination,
  haversineM,
  mulberry32,
  pointToPolylineM,
  walkMinutes,
  type LatLng,
  type Rng,
} from '@bitemap/shared';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

import { TOWN, TOWN_SPOTS, TOWN_ZONES } from '../seed/town';
import { MOCK_SEED } from '../src/seed/mock';

const USER_AGENT = 'BiteMap-dev';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  // Mirrors used when the two configured endpoints are at capacity.
  'https://overpass.osm.ch/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const SOURCE = '© OpenStreetMap contributors (ODbL)';
const HIGHWAY = 'primary|secondary|tertiary|unclassified|residential|living_street|pedestrian';
const SEED_DIR = fileURLToPath(new URL('../seed/', import.meta.url));
const STREETS_PATH = join(SEED_DIR, 'streets.json');
const MOCK_PLACES_PATH = join(SEED_DIR, 'mock-places.json');

/** Search radius for the Overpass fetch. */
const FETCH_RADIUS_M = TOWN.radiusM + 150;
/** Distance between generated candidate points along a way. */
const CANDIDATE_STEP_M = 6;
/** Perpendicular offsets from the centreline. */
const OFFSET_MIN_M = 9;
const OFFSET_RANGE_M = 5;
/** Candidate filters. */
const TOWN_MARGIN_M = 30;
const NEAREST_MIN_M = 8.5;
const NEAREST_MAX_M = 14.5;
const JUNCTION_CLEARANCE_M = 20;
/** Minimum spacing between placed points. */
const SPACING_M = 10;
const SLOT_TARGET = 160;

const SCHOOL_GATE = TOWN_SPOTS[0];
const NIGHT_MARKET = TOWN_ZONES[0];

interface StreetWay {
  id: number;
  name: string | null;
  highway: string;
  coords: Array<[number, number]>;
}

interface StreetsFile {
  source: string;
  fetchedAt: string;
  ways: StreetWay[];
  campus: Array<Array<[number, number]>>;
}

interface OverpassGeometry {
  lat: number;
  lon: number;
}

interface OverpassMember {
  type: string;
  ref: number;
  role: string;
  geometry?: OverpassGeometry[];
}

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: OverpassGeometry[];
  members?: OverpassMember[];
}

interface OverpassResponse {
  elements: OverpassElement[];
}

function round6(value: number): number {
  return Number(value.toFixed(6));
}

function toLine(geometry: readonly OverpassGeometry[]): LatLng[] {
  return geometry.map((point) => ({ lat: round6(point.lat), lng: round6(point.lon) }));
}

function toCoords(line: readonly LatLng[]): Array<[number, number]> {
  return line.map((point) => [point.lat, point.lng]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isOverpassResponse(value: unknown): value is OverpassResponse {
  return isRecord(value) && Array.isArray(value['elements']);
}

async function fetchOverpass(query: string): Promise<OverpassResponse> {
  let lastError: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ data: query }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed: unknown = JSON.parse(await response.text());
      if (!isOverpassResponse(parsed)) throw new Error('unexpected Overpass payload');
      return parsed;
    } catch (error) {
      lastError = error;
      console.warn(`${endpoint} failed: ${(error as Error).message}`);
    }
  }
  throw new Error(`Overpass request failed: ${String(lastError)}`);
}

function streetsQuery(): string {
  const { lat, lng } = TOWN.center;
  return (
    `[out:json][timeout:180];` +
    `(way(around:${FETCH_RADIUS_M},${lat},${lng})["highway"~"^(${HIGHWAY})$"];);` +
    `out geom;`
  );
}

function campusQuery(): string {
  const { lat, lng } = TOWN.center;
  return (
    `[out:json][timeout:180];` +
    `(way(around:${FETCH_RADIUS_M},${lat},${lng})["amenity"="university"];` +
    `relation(around:${FETCH_RADIUS_M},${lat},${lng})["amenity"="university"];);` +
    `out geom;`
  );
}

function samePoint(a: LatLng, b: LatLng): boolean {
  return a.lat === b.lat && a.lng === b.lng;
}

/** Joins relation member ways into closed rings where the endpoints meet. */
function stitchRings(segments: LatLng[][]): LatLng[][] {
  const pool = segments.filter((segment) => segment.length >= 2);
  const rings: LatLng[][] = [];
  while (pool.length > 0) {
    const ring = pool.shift();
    if (ring === undefined) break;
    let extended = true;
    while (extended) {
      extended = false;
      const head = ring[0];
      const tail = ring[ring.length - 1];
      if (head === undefined || tail === undefined || samePoint(head, tail)) break;
      for (let index = 0; index < pool.length; index += 1) {
        const segment = pool[index];
        if (segment === undefined) continue;
        const start = segment[0];
        const end = segment[segment.length - 1];
        if (start === undefined || end === undefined) continue;
        if (samePoint(tail, start)) {
          ring.push(...segment.slice(1));
        } else if (samePoint(tail, end)) {
          ring.push(...segment.slice(0, -1).reverse());
        } else if (samePoint(head, end)) {
          ring.unshift(...segment.slice(0, -1));
        } else if (samePoint(head, start)) {
          ring.unshift(...segment.slice(1).reverse());
        } else {
          continue;
        }
        pool.splice(index, 1);
        extended = true;
        break;
      }
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

function campusRings(elements: readonly OverpassElement[]): LatLng[][] {
  const rings: LatLng[][] = [];
  for (const element of elements) {
    if (element.type === 'way' && element.geometry !== undefined) {
      rings.push(toLine(element.geometry));
    } else if (element.type === 'relation' && element.members !== undefined) {
      const segments = element.members
        .filter(
          (member) =>
            member.type === 'way' && member.role !== 'inner' && member.geometry !== undefined,
        )
        .map((member) => toLine(member.geometry ?? []));
      rings.push(...stitchRings(segments));
    }
  }
  return rings.filter((ring) => ring.length >= 3);
}

function fetchStreets(ways: OverpassElement[], campus: OverpassElement[]): StreetsFile {
  const streetWays: StreetWay[] = ways
    .filter((element) => element.type === 'way' && element.geometry !== undefined)
    .map((element) => ({
      id: element.id,
      name: element.tags?.['name'] ?? null,
      highway: element.tags?.['highway'] ?? '',
      coords: toCoords(toLine(element.geometry ?? [])),
    }))
    .filter((way) => way.coords.length >= 2)
    .sort((a, b) => a.id - b.id);

  return {
    source: SOURCE,
    fetchedAt: new Date().toISOString(),
    ways: streetWays,
    campus: campusRings(campus).map(toCoords),
  };
}

function readStreets(): StreetsFile {
  return JSON.parse(readFileSync(STREETS_PATH, 'utf8')) as StreetsFile;
}

const CELL_DEG = 0.001;

interface Segment {
  a: LatLng;
  b: LatLng;
}

function cellKey(lat: number, lng: number): string {
  return `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;
}

/** Segments with a name, for `street` lookups. */
interface SegmentIndex {
  segments: Array<{ segment: Segment; name: string }>;
  grid: Map<string, number[]>;
}

function buildSegmentIndex(ways: readonly StreetWay[], namedOnly: boolean): SegmentIndex {
  const segments: Array<{ segment: Segment; name: string }> = [];
  const grid = new Map<string, number[]>();
  for (const way of ways) {
    if (namedOnly && way.name === null) continue;
    const name = way.name ?? '';
    for (let index = 0; index + 1 < way.coords.length; index += 1) {
      const left = way.coords[index];
      const right = way.coords[index + 1];
      if (left === undefined || right === undefined) continue;
      const segment: Segment = {
        a: { lat: left[0], lng: left[1] },
        b: { lat: right[0], lng: right[1] },
      };
      const segmentIndex = segments.push({ segment, name }) - 1;
      const minRow = Math.floor(Math.min(segment.a.lat, segment.b.lat) / CELL_DEG);
      const maxRow = Math.floor(Math.max(segment.a.lat, segment.b.lat) / CELL_DEG);
      const minCol = Math.floor(Math.min(segment.a.lng, segment.b.lng) / CELL_DEG);
      const maxCol = Math.floor(Math.max(segment.a.lng, segment.b.lng) / CELL_DEG);
      for (let row = minRow; row <= maxRow; row += 1) {
        for (let col = minCol; col <= maxCol; col += 1) {
          const key = `${row}:${col}`;
          const bucket = grid.get(key) ?? [];
          bucket.push(segmentIndex);
          grid.set(key, bucket);
        }
      }
    }
  }
  return { segments, grid };
}

function nearestSegmentDistance(index: SegmentIndex, point: LatLng): number {
  const row = Math.floor(point.lat / CELL_DEG);
  const col = Math.floor(point.lng / CELL_DEG);
  let best = Number.POSITIVE_INFINITY;
  for (let radius = 0; radius <= 3 && !Number.isFinite(best); radius += 1) {
    for (let dr = -radius; dr <= radius; dr += 1) {
      for (let dc = -radius; dc <= radius; dc += 1) {
        const bucket = index.grid.get(`${row + dr}:${col + dc}`);
        if (bucket === undefined) continue;
        for (const segmentIndex of bucket) {
          const entry = index.segments[segmentIndex];
          if (entry === undefined) continue;
          const distance = pointToPolylineM(point, [entry.segment.a, entry.segment.b]).distanceM;
          if (distance < best) best = distance;
        }
      }
    }
  }
  return best;
}

function nearestNamedStreet(index: SegmentIndex, point: LatLng): string {
  const row = Math.floor(point.lat / CELL_DEG);
  const col = Math.floor(point.lng / CELL_DEG);
  let best = Number.POSITIVE_INFINITY;
  let name = '';
  const search = (radius: number): void => {
    for (let dr = -radius; dr <= radius; dr += 1) {
      for (let dc = -radius; dc <= radius; dc += 1) {
        const bucket = index.grid.get(`${row + dr}:${col + dc}`);
        if (bucket === undefined) continue;
        for (const segmentIndex of bucket) {
          const entry = index.segments[segmentIndex];
          if (entry === undefined) continue;
          const distance = pointToPolylineM(point, [entry.segment.a, entry.segment.b]).distanceM;
          if (distance < best) {
            best = distance;
            name = entry.name;
          }
        }
      }
    }
  };
  for (let radius = 0; radius <= 3 && name === ''; radius += 1) search(radius);
  return name;
}

function pointInRing(point: LatLng, ring: readonly LatLng[]): boolean {
  let inside = false;
  for (
    let index = 0, previous = ring.length - 1;
    index < ring.length;
    previous = index, index += 1
  ) {
    const current = ring[index];
    const last = ring[previous];
    if (current === undefined || last === undefined) continue;
    const intersects =
      current.lat > point.lat !== last.lat > point.lat &&
      point.lng <
        ((last.lng - current.lng) * (point.lat - current.lat)) / (last.lat - current.lat) +
          current.lng;
    if (intersects) inside = !inside;
  }
  return inside;
}

function insideCampus(point: LatLng, rings: readonly (readonly LatLng[])[]): boolean {
  return rings.some((ring) => pointInRing(point, ring));
}

function insideCircle(point: LatLng, center: LatLng, radiusM: number): boolean {
  return haversineM(point, center) <= radiusM;
}

interface Candidate {
  point: LatLng;
  wayId: number;
  wayName: string | null;
  weight: number;
  used: boolean;
}

function buildJunctions(ways: readonly StreetWay[]): LatLng[] {
  const namesByNode = new Map<string, Set<string>>();
  for (const way of ways) {
    if (way.name === null) continue;
    for (const [lat, lng] of way.coords) {
      const key = `${lat}:${lng}`;
      const names = namesByNode.get(key) ?? new Set<string>();
      names.add(way.name);
      namesByNode.set(key, names);
    }
  }
  const junctions: LatLng[] = [];
  for (const [key, names] of namesByNode) {
    if (names.size < 2) continue;
    const [lat, lng] = key.split(':').map(Number);
    if (lat === undefined || lng === undefined) continue;
    junctions.push({ lat, lng });
  }
  return junctions;
}

function nearJunction(point: LatLng, junctions: readonly LatLng[]): boolean {
  for (const junction of junctions) {
    if (Math.abs(junction.lat - point.lat) > 0.0004) continue;
    if (Math.abs(junction.lng - point.lng) > 0.0004) continue;
    if (haversineM(point, junction) < JUNCTION_CLEARANCE_M) return true;
  }
  return false;
}

function buildCandidates(
  streets: StreetsFile,
  allLines: SegmentIndex,
  junctions: readonly LatLng[],
  rings: readonly (readonly LatLng[])[],
  rng: Rng,
): Candidate[] {
  const candidates: Candidate[] = [];
  for (const way of streets.ways) {
    const coords = way.coords.map(([lat, lng]) => ({ lat, lng }));
    for (let index = 0; index + 1 < coords.length; index += 1) {
      const a = coords[index];
      const b = coords[index + 1];
      if (a === undefined || b === undefined) continue;
      const lengthM = haversineM(a, b);
      if (lengthM < 1) continue;
      const bearing = bearingDeg(a, b);
      for (let along = 0; along < lengthM; along += CANDIDATE_STEP_M) {
        const base = destination(a, bearing, along);
        for (const side of [90, -90]) {
          const offsetM = OFFSET_MIN_M + rng() * OFFSET_RANGE_M;
          const point = destination(base, bearing + side, offsetM);
          const placed: LatLng = { lat: round6(point.lat), lng: round6(point.lng) };
          if (haversineM(TOWN.center, placed) > TOWN.radiusM - TOWN_MARGIN_M) continue;
          if (insideCampus(placed, rings)) continue;
          const nearest = nearestSegmentDistance(allLines, placed);
          if (nearest < NEAREST_MIN_M || nearest > NEAREST_MAX_M) continue;
          if (nearJunction(placed, junctions)) continue;
          const inNightMarket = insideCircle(placed, NIGHT_MARKET, NIGHT_MARKET.radiusM);
          const dense =
            (way.name ?? '').includes('實踐路') ||
            (way.name ?? '').includes('中北路') ||
            inNightMarket;
          candidates.push({
            point: placed,
            wayId: way.id,
            wayName: way.name,
            weight: dense ? 3 : 1,
            used: false,
          });
        }
      }
    }
  }
  return candidates;
}

interface AnchorSpec {
  key: string;
  walk: number;
  street?: string;
  zone?: boolean;
}

const ANCHOR_SPECS: readonly AnchorSpec[] = [
  { key: 'ramen', walk: 4, street: '實踐路' },
  { key: 'bento', walk: 6, street: '中北路' },
  { key: 'beef', walk: 8, street: '實踐路' },
  { key: 'curry', walk: 5, street: '中北路' },
  { key: 'egg', walk: 3 },
  { key: 'douhua', walk: 7, zone: true },
  { key: 'boba', walk: 5 },
];

function bandTargetM(walk: number): number {
  return (walk - 0.5) * 60;
}

function distanceGate(candidate: LatLng, walk: number, tolerance: number): boolean {
  return Math.abs(walkMinutes(haversineM(SCHOOL_GATE, candidate)) - walk) <= tolerance;
}

function pickAnchor(
  candidates: readonly Candidate[],
  selected: LatLng[],
  spec: AnchorSpec,
  loose: boolean,
  tolerance: number,
): Candidate | null {
  let best: Candidate | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate.used) continue;
    if (!distanceGate(candidate.point, spec.walk, tolerance)) continue;
    if (!loose && spec.street !== undefined && !(candidate.wayName ?? '').includes(spec.street)) {
      continue;
    }
    if (spec.zone === true && !insideCircle(candidate.point, NIGHT_MARKET, NIGHT_MARKET.radiusM)) {
      continue;
    }
    let tooClose = false;
    for (const point of selected) {
      if (haversineM(candidate.point, point) < SPACING_M) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    const score = Math.abs(haversineM(SCHOOL_GATE, candidate.point) - bandTargetM(spec.walk));
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

class SelectedGrid {
  private readonly cells = new Map<string, LatLng[]>();

  add(point: LatLng): void {
    const key = cellKey(point.lat, point.lng);
    const bucket = this.cells.get(key) ?? [];
    bucket.push(point);
    this.cells.set(key, bucket);
  }

  tooClose(point: LatLng): boolean {
    const row = Math.floor(point.lat / CELL_DEG);
    const col = Math.floor(point.lng / CELL_DEG);
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const bucket = this.cells.get(`${row + dr}:${col + dc}`);
        if (bucket === undefined) continue;
        for (const other of bucket) {
          if (haversineM(point, other) < SPACING_M) return true;
        }
      }
    }
    return false;
  }
}

interface Placement {
  anchors: Record<string, { lat: number; lng: number; street: string }>;
  slots: Array<{ lat: number; lng: number; street: string }>;
}

function computePlacement(streets: StreetsFile): Placement {
  const rng = mulberry32(MOCK_SEED);
  const namedLines = buildSegmentIndex(streets.ways, true);
  const allLines = buildSegmentIndex(streets.ways, false);
  const rings = streets.campus.map((ring) => ring.map(([lat, lng]) => ({ lat, lng })));
  const junctions = buildJunctions(streets.ways);
  const candidates = buildCandidates(streets, allLines, junctions, rings, rng);
  console.log(`ways: ${streets.ways.length}, candidates: ${candidates.length}`);

  const selected: LatLng[] = [];
  const grid = new SelectedGrid();
  const anchors: Placement['anchors'] = {};
  for (const spec of ANCHOR_SPECS) {
    let picked = pickAnchor(candidates, selected, spec, false, 0);
    if (picked === null) {
      console.warn(`no ${spec.key} candidate on ${spec.street ?? 'any street'}; widening`);
      picked = pickAnchor(candidates, selected, spec, true, 0);
    }
    if (picked === null) {
      console.warn(`no ${spec.key} candidate within one walk minute; widening`);
      picked = pickAnchor(candidates, selected, spec, false, 1);
    }
    if (picked === null) picked = pickAnchor(candidates, selected, spec, true, 1);
    if (picked === null) throw new Error(`cannot place anchor ${spec.key}`);
    picked.used = true;
    selected.push(picked.point);
    grid.add(picked.point);
    anchors[spec.key] = {
      lat: picked.point.lat,
      lng: picked.point.lng,
      street: nearestNamedStreet(namedLines, picked.point),
    };
  }

  const slots: Placement['slots'] = [];
  while (slots.length < SLOT_TARGET) {
    let total = 0;
    for (const candidate of candidates) {
      if (candidate.used) continue;
      if (grid.tooClose(candidate.point)) continue;
      total += candidate.weight;
    }
    if (total === 0) break;
    let r = rng() * total;
    let picked: Candidate | null = null;
    for (const candidate of candidates) {
      if (candidate.used) continue;
      if (grid.tooClose(candidate.point)) continue;
      r -= candidate.weight;
      if (r < 0) {
        picked = candidate;
        break;
      }
    }
    if (picked === null) break;
    picked.used = true;
    selected.push(picked.point);
    grid.add(picked.point);
    slots.push({
      lat: picked.point.lat,
      lng: picked.point.lng,
      street: nearestNamedStreet(namedLines, picked.point),
    });
  }
  if (slots.length < SLOT_TARGET) {
    throw new Error(`only placed ${slots.length} slots; need ${SLOT_TARGET}`);
  }
  console.log(`anchors: ${Object.keys(anchors).length}, slots: ${slots.length}`);
  return { anchors, slots };
}

async function formatJson(value: unknown): Promise<string> {
  const config = await resolveConfig(MOCK_PLACES_PATH);
  return format(JSON.stringify(value), { ...config, parser: 'json' });
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const offline = args.has('--offline');
  const check = args.has('--check');

  let streets: StreetsFile;
  if (offline) {
    streets = readStreets();
  } else {
    console.log(`fetching Overpass streets around ${TOWN.name}`);
    const [streetResponse, campusResponse] = await Promise.all([
      fetchOverpass(streetsQuery()),
      fetchOverpass(campusQuery()),
    ]);
    streets = fetchStreets(streetResponse.elements, campusResponse.elements);
    writeFileSync(STREETS_PATH, await formatJson(streets));
    console.log(`wrote ${STREETS_PATH} (${streets.ways.length} ways)`);
  }

  const placement = computePlacement(streets);
  const output = {
    source: SOURCE,
    generatedBy: 'apps/server/scripts/place-mock-places.ts',
    seed: MOCK_SEED,
    anchors: placement.anchors,
    slots: placement.slots,
  };
  const text = await formatJson(output);
  if (check) {
    const existing = readFileSync(MOCK_PLACES_PATH, 'utf8');
    if (existing !== text) {
      console.error('mock-places.json is out of date; rerun the script');
      process.exitCode = 1;
    } else {
      console.log('mock-places.json is up to date');
    }
    return;
  }
  writeFileSync(MOCK_PLACES_PATH, text);
  console.log(`wrote ${MOCK_PLACES_PATH} (${placement.slots.length} slots)`);
}

await main();
