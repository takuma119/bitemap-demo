/**
 * Deterministic stranger itineraries (`rules.md` §20.3 B1, WP3.9). A position
 * is a pure function of (seed, persona, time): the day starts at the place
 * nearest the persona's home, then alternates a 5–30 minute pause with a walk
 * to another place no more than 600 m away, routing through the nearest
 * committed street vertices at the persona's `paceMps`.
 */
import {
  HOUR_MS,
  MOCK_MOVE_END_HOUR,
  MOCK_MOVE_START_HOUR,
  MOCK_PAUSE_MAX_MS,
  MOCK_PAUSE_MIN_MS,
  haversineM,
  mulberry32,
  type Rng,
} from '@bitemap/shared';

export interface Point {
  lat: number;
  lng: number;
}

export interface PlacePoint extends Point {
  id: string;
}

/**
 * The stage-demo featured ghost (`害羞的蛋餅`): on a `DEMO_SCENARIO=on`
 * deployment she stays pinned ~45 m from 校門口 with a ramen intent, day
 * and night, so late-night rehearsals match daytime ones. The driver passes
 * her user id as `featuredUserId` to the helpers below.
 */
export const STAGE_DEMO_EGG_GHOST_POINT: Point = { lat: 24.95755, lng: 121.2407 };
/** The featured ghost's intent food on a stage-demo deployment. */
export const STAGE_DEMO_EGG_INTENT_FOOD_KEY = 'ramen' as const;

function stageDemoEnabled(demoScenario?: boolean): boolean {
  return demoScenario ?? process.env.DEMO_SCENARIO === 'on';
}

/** True when this persona is the pinned stage-demo ghost right now. */
export function isStageDemoPinnedGhost(
  personaUserId: string,
  featuredUserId: string | null | undefined,
  demoScenario?: boolean,
): boolean {
  return (
    stageDemoEnabled(demoScenario) &&
    featuredUserId !== null &&
    featuredUserId !== undefined &&
    personaUserId === featuredUserId
  );
}

/**
 * The pinned position for the featured ghost, or null for everyone else.
 * A non-null result bypasses the 07:00–23:00 walk window entirely.
 */
export function stageDemoGhostPosition(
  personaUserId: string,
  featuredUserId: string | null | undefined,
  demoScenario?: boolean,
): Point | null {
  return isStageDemoPinnedGhost(personaUserId, featuredUserId, demoScenario)
    ? STAGE_DEMO_EGG_GHOST_POINT
    : null;
}

/** Farthest a single walking leg may go. */
export const MOCK_WALK_MAX_M = 600;
/** Closest the next place may be, so a walk is real movement. */
export const MOCK_WALK_MIN_M = 50;
/** Itineraries stay this far inside the town radius' 50 m margin. */
const TOWN_MARGIN_M = 40;

export interface PersonaWalk {
  userId: string;
  homeLat: number;
  homeLng: number;
  paceMps: number;
}

type Segment =
  | { kind: 'pause'; start: number; end: number; point: Point }
  | { kind: 'walk'; start: number; end: number; path: readonly Point[]; lengthM: number };

export interface Itinerary {
  dayStart: number;
  segments: readonly Segment[];
}

const PACE_MIN_MPS = 0.8;
const PACE_MAX_MPS = 1.5;

/** 32-bit FNV-1a mix of several numeric parts. */
export function mixSeed(...parts: readonly number[]): number {
  let hash = 0x811c9dc5;
  for (const part of parts) {
    hash ^= part >>> 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 32-bit FNV-1a hash of a string. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function samePoint(a: Point, b: Point): boolean {
  return a.lat === b.lat && a.lng === b.lng;
}

/** The given point with consecutive duplicates removed. */
function dedupe(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const previous = out[out.length - 1];
    if (previous === undefined || !samePoint(previous, point)) out.push(point);
  }
  return out;
}

function nearestVertex(vertices: readonly Point[], point: Point): Point {
  let best = vertices[0] ?? point;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const vertex of vertices) {
    const distance = haversineM(vertex, point);
    if (distance < bestDistance) {
      best = vertex;
      bestDistance = distance;
    }
  }
  return best;
}

function pathLength(path: readonly Point[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const previous = path[index - 1];
    const current = path[index];
    if (previous !== undefined && current !== undefined) total += haversineM(previous, current);
  }
  return total;
}

function nearestPlace(home: Point, places: readonly PlacePoint[]): PlacePoint {
  let best = places[0];
  if (best === undefined) throw new Error('mock driver needs seeded places');
  let bestDistance = haversineM(home, best);
  for (const place of places) {
    const distance = haversineM(home, place);
    if (distance < bestDistance || (distance === bestDistance && place.id < best.id)) {
      best = place;
      bestDistance = distance;
    }
  }
  return best;
}

function pickNext(
  current: PlacePoint,
  places: readonly PlacePoint[],
  centre: Point,
  radiusM: number,
  rng: Rng,
): PlacePoint | null {
  const radius = radiusM - TOWN_MARGIN_M;
  const eligible: PlacePoint[] = [];
  for (const place of places) {
    if (place.id === current.id) continue;
    if (haversineM(place, centre) > radius) continue;
    const distance = haversineM(current, place);
    if (distance >= MOCK_WALK_MIN_M && distance <= MOCK_WALK_MAX_M) eligible.push(place);
  }
  if (eligible.length > 0) {
    return eligible[Math.min(eligible.length - 1, Math.floor(rng() * eligible.length))] ?? null;
  }
  // Fall back to the nearest place within the walking radius; seeded places
  // always have such a neighbour, so this only guards an unusual catalog.
  let best: PlacePoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const place of places) {
    if (place.id === current.id) continue;
    const distance = haversineM(current, place);
    if (distance > MOCK_WALK_MAX_M || distance >= bestDistance) continue;
    best = place;
    bestDistance = distance;
  }
  return best;
}

/** The walking polyline from one place to another via the nearest vertices. */
function walkPath(from: PlacePoint, to: PlacePoint, vertices: readonly Point[]): readonly Point[] {
  return dedupe([from, nearestVertex(vertices, from), nearestVertex(vertices, to), to]);
}

function paceOf(persona: PersonaWalk): number {
  const pace = persona.paceMps;
  if (!Number.isFinite(pace)) return 1;
  return Math.min(PACE_MAX_MPS, Math.max(PACE_MIN_MPS, pace));
}

/** Builds one persona's itinerary for a Taipei day, deterministically. */
export function buildItinerary(options: {
  persona: PersonaWalk;
  places: readonly PlacePoint[];
  vertices: readonly Point[];
  centre: Point;
  radiusM: number;
  seed: number;
  dayStart: number;
  /**
   * Stage-demo only: when set (and the scenario is enabled), the persona
   * stays at this point for the whole Taipei day instead of walking.
   */
  pinnedPoint?: Point | null;
  demoScenario?: boolean;
}): Itinerary {
  const { persona, places, vertices, centre, radiusM, dayStart } = options;
  if (options.pinnedPoint != null && stageDemoEnabled(options.demoScenario)) {
    return {
      dayStart,
      segments: [
        {
          kind: 'pause',
          start: dayStart,
          end: dayStart + 24 * HOUR_MS,
          point: options.pinnedPoint,
        },
      ],
    };
  }
  const dayIndex = Math.floor(dayStart / (24 * HOUR_MS));
  const rng = mulberry32(mixSeed(options.seed, hashString(persona.userId), dayIndex, 0x6974696e));
  const pace = paceOf(persona);
  const walkStart = dayStart + MOCK_MOVE_START_HOUR * HOUR_MS;
  const walkEnd = dayStart + MOCK_MOVE_END_HOUR * HOUR_MS;

  const segments: Segment[] = [];
  let cursor = walkStart;
  let current = nearestPlace({ lat: persona.homeLat, lng: persona.homeLng }, places);

  while (cursor < walkEnd) {
    const pauseMs = MOCK_PAUSE_MIN_MS + rng() * (MOCK_PAUSE_MAX_MS - MOCK_PAUSE_MIN_MS);
    const pauseEnd = Math.min(walkEnd, cursor + pauseMs);
    segments.push({ kind: 'pause', start: cursor, end: pauseEnd, point: current });
    cursor = pauseEnd;
    if (cursor >= walkEnd) break;

    const next = pickNext(current, places, centre, radiusM, rng);
    if (next === null) break;
    const path = walkPath(current, next, vertices);
    const lengthM = pathLength(path);
    const walkMs = lengthM > 0 ? (lengthM / pace) * 1_000 : 0;
    segments.push({ kind: 'walk', start: cursor, end: cursor + walkMs, path, lengthM });
    cursor += walkMs;
    current = next;
  }

  if (segments.length === 0) {
    segments.push({ kind: 'pause', start: walkStart, end: walkEnd, point: current });
  }
  return { dayStart, segments };
}

function walkPoint(path: readonly Point[], targetM: number): Point {
  const first = path[0];
  if (first === undefined) throw new Error('empty walk path');
  let remaining = targetM;
  let previous = first;
  for (let index = 1; index < path.length; index += 1) {
    const current = path[index];
    if (current === undefined) break;
    const legM = haversineM(previous, current);
    if (remaining <= legM && legM > 0) {
      const fraction = Math.min(1, Math.max(0, remaining / legM));
      return {
        lat: previous.lat + (current.lat - previous.lat) * fraction,
        lng: previous.lng + (current.lng - previous.lng) * fraction,
      };
    }
    remaining -= legM;
    previous = current;
  }
  return previous;
}

function endPoint(segment: Segment): Point {
  if (segment.kind === 'pause') return segment.point;
  return segment.path[segment.path.length - 1] ?? segment.path[0] ?? { lat: 0, lng: 0 };
}

/** The itinerary's position at `t` (must lie inside the 07:00–23:00 window). */
export function positionIn(itinerary: Itinerary, t: number): Point {
  const segments = itinerary.segments;
  const first = segments[0];
  if (first === undefined) throw new Error('empty itinerary');
  if (t <= first.start) return endPoint(first);

  let low = 0;
  let high = segments.length - 1;
  let index = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const segment = segments[middle];
    if (segment !== undefined && segment.start <= t) {
      index = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const segment = segments[index];
  if (segment === undefined) return endPoint(first);
  if (t >= segment.end) return endPoint(segment);
  const span = segment.end - segment.start;
  if (segment.kind === 'pause' || span <= 0) {
    return segment.kind === 'pause' ? segment.point : endPoint(segment);
  }
  const fraction = (t - segment.start) / span;
  return walkPoint(segment.path, segment.lengthM * fraction);
}

/**
 * The window's start and end for the Taipei day containing `t`. The pinned
 * stage-demo ghost (`pinned`) is visible for the whole day instead.
 */
export function walkWindow(dayStart: number, pinned = false): { start: number; end: number } {
  if (pinned) return { start: dayStart, end: dayStart + 24 * HOUR_MS };
  return {
    start: dayStart + MOCK_MOVE_START_HOUR * HOUR_MS,
    end: dayStart + MOCK_MOVE_END_HOUR * HOUR_MS,
  };
}
