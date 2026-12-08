/**
 * Mock driver meal arrival walks (`rules.md` §20.3, WP5.9):
 * Once a meal with a real user (示範資料 on) and joined personas is decided,
 * each persona walks to the place along a route from the routing provider,
 * updates its ETA via `meals.setEta`, and sends fixes via `presence.update`
 * with `navPlaceId` so arrival and 成局 flow through the real visit engine.
 */
import {
  CHENGJU_WINDOW_AFTER_MS,
  MEAL_ETA_MAX_MIN,
  MOCK_ARRIVE_WINDOW_MS,
  MOCK_FIX_INTERVAL_MS,
  haversineM,
  mulberry32,
  type Clock,
  type LatLng,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { DbHandle } from '../../db';
import { jobs } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import type { RoutingProvider } from '../../routing/provider';
import type { appRouter } from '../../trpc/root';
import { hashString, mixSeed, type Point } from './movement';

/** Max distance from place where the persona starts from its own home. */
export const WALK_HOME_MAX_M = 1_500;
/** Fallback start distance range from place when home is farther than 1.5 km. */
export const WALK_FALLBACK_MIN_M = 600;
export const WALK_FALLBACK_MAX_M = 1_200;
/** Minimum lead time after decision before a ×1 walk starts. */
export const WALK_LATE_START_DELAY_MS = 60_000;
/** ×16 walk start delay range after decision. */
export const WALK_FAST_START_MIN_MS = 5_000;
export const WALK_FAST_START_MAX_MS = 20_000;
/** ×16 walk duration range. */
export const WALK_FAST_DUR_MIN_MS = 90_000;
export const WALK_FAST_DUR_MAX_MS = 150_000;
/** Stay duration after arrival. */
export const WALK_STAY_X1_MS = 20 * 60_000;
export const WALK_STAY_X16_MS = 90_000;
/** Max jitter radius at the place after arrival. */
export const WALK_ARRIVED_JITTER_M = 8;
/** Minimum interval between `meals.setEta` updates while walking. */
export const WALK_ETA_MIN_INTERVAL_MS = 15_000;
/** Accuracy reported by persona walk fixes (m). */
export const WALK_FIX_ACCURACY_M = 10;

const PACE_MIN_MPS = 0.8;
const PACE_MAX_MPS = 1.5;
const METERS_PER_DEG_LAT = 111_320;

export interface MealWalkPayload {
  kind: 'mealWalk';
  key: string;
  mealId: string;
  personaId: string;
  placeId: string;
  placeLat: number;
  placeLng: number;
  startLat: number;
  startLng: number;
  paceMps: number;
  clockSpeed: 1 | 16;
  walkStart: number;
  arrivalAt: number;
  stayUntil: number;
}

export interface WalkTiming {
  walkStart: number;
  arrivalAt: number;
  stayUntil: number;
}

export interface PlanMealWalkInput {
  seed: number;
  mealId: string;
  personaId: string;
  decidedAt: number;
  meetAt: number;
  speed: 1 | 16;
  routeDurationMs: number;
}

type DbRow = Record<string, unknown>;
type RouterCaller = ReturnType<typeof appRouter.createCaller>;

function textOf(row: DbRow, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function numberOf(row: DbRow, key: string): number {
  const value = row[key];
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function clampPace(pace: number): number {
  if (!Number.isFinite(pace)) return 1;
  return Math.min(PACE_MAX_MPS, Math.max(PACE_MIN_MPS, pace));
}

function offsetPoint(origin: Point, distanceM: number, bearingRad: number): Point {
  const dLat = (distanceM * Math.cos(bearingRad)) / METERS_PER_DEG_LAT;
  const cosLat = Math.max(0.01, Math.cos((origin.lat * Math.PI) / 180));
  const dLng = (distanceM * Math.sin(bearingRad)) / (METERS_PER_DEG_LAT * cosLat);
  return { lat: origin.lat + dLat, lng: origin.lng + dLng };
}

function nearestVertex(vertices: readonly Point[], target: Point): Point {
  if (vertices.length === 0) return target;
  let best = vertices[0]!;
  let bestDist = haversineM(best, target);
  for (let i = 1; i < vertices.length; i += 1) {
    const v = vertices[i]!;
    const dist = haversineM(v, target);
    if (dist < bestDist) {
      best = v;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Picks the deterministic walk start point for a persona:
 * - Persona's home if within 1.5 km of the place
 * - Otherwise a point 600–1,200 m from the place at a seeded bearing,
 *   snapped to the nearest street vertex.
 */
export function pickWalkStart(options: {
  seed: number;
  mealId: string;
  personaId: string;
  personaHome: Point;
  place: Point;
  vertices: readonly Point[];
}): Point {
  const { seed, mealId, personaId, personaHome, place, vertices } = options;
  if (haversineM(personaHome, place) <= WALK_HOME_MAX_M) {
    return { lat: personaHome.lat, lng: personaHome.lng };
  }
  const rng = mulberry32(mixSeed(seed, hashString(mealId), hashString(personaId), 0x77616c6b));
  const distM = WALK_FALLBACK_MIN_M + rng() * (WALK_FALLBACK_MAX_M - WALK_FALLBACK_MIN_M);
  const bearingRad = rng() * 2 * Math.PI;
  const raw = offsetPoint(place, distM, bearingRad);
  return nearestVertex(vertices, raw);
}

/**
 * Pure deterministic timing plan for a persona's walk to a decided meal.
 */
export function planMealWalk(input: PlanMealWalkInput): WalkTiming {
  const { seed, mealId, personaId, decidedAt, meetAt, speed, routeDurationMs } = input;
  const rng = mulberry32(mixSeed(seed, hashString(mealId), hashString(personaId), 0x706c616e));
  const durMs = Math.max(0, routeDurationMs);

  if (speed === 16) {
    const startDelay =
      WALK_FAST_START_MIN_MS + rng() * (WALK_FAST_START_MAX_MS - WALK_FAST_START_MIN_MS);
    const walkDur = WALK_FAST_DUR_MIN_MS + rng() * (WALK_FAST_DUR_MAX_MS - WALK_FAST_DUR_MIN_MS);
    const walkStart = Math.round(decidedAt + startDelay);
    const arrivalAt = Math.round(walkStart + walkDur);
    return { walkStart, arrivalAt, stayUntil: arrivalAt + WALK_STAY_X16_MS };
  }

  const offsetMs = -MOCK_ARRIVE_WINDOW_MS + rng() * (2 * MOCK_ARRIVE_WINDOW_MS);
  let arrivalAt = Math.round(meetAt + offsetMs);
  let walkStart = Math.round(arrivalAt - durMs);
  const earliestStart = decidedAt + WALK_LATE_START_DELAY_MS;
  if (walkStart < earliestStart) {
    walkStart = earliestStart;
    arrivalAt = Math.round(walkStart + durMs);
  }
  return { walkStart, arrivalAt, stayUntil: arrivalAt + WALK_STAY_X1_MS };
}

/** Total length of a polyline in metres. */
export function polylineLengthM(coords: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += haversineM(coords[i - 1]!, coords[i]!);
  }
  return total;
}

/** Point at `targetM` metres along a polyline. */
export function pointAlongPolyline(coords: readonly LatLng[], targetM: number): Point {
  const first = coords[0];
  if (first === undefined) throw new Error('empty polyline');
  if (targetM <= 0 || coords.length === 1) return { lat: first.lat, lng: first.lng };
  let remaining = targetM;
  let prev = first;
  for (let i = 1; i < coords.length; i += 1) {
    const curr = coords[i]!;
    const segM = haversineM(prev, curr);
    if (remaining <= segM && segM > 0) {
      const t = Math.min(1, Math.max(0, remaining / segM));
      return {
        lat: prev.lat + (curr.lat - prev.lat) * t,
        lng: prev.lng + (curr.lng - prev.lng) * t,
      };
    }
    remaining -= segM;
    prev = curr;
  }
  return { lat: prev.lat, lng: prev.lng };
}

function arrivedJitterPoint(seed: number, key: string, place: Point, bucket: number): Point {
  const rng = mulberry32(mixSeed(seed, hashString(key), bucket, 0x6a697474));
  const distM = rng() * WALK_ARRIVED_JITTER_M;
  const bearingRad = rng() * 2 * Math.PI;
  return offsetPoint(place, distM, bearingRad);
}

interface CachedRoute {
  coords: readonly LatLng[];
  totalM: number;
}

interface WalkRuntime {
  route: CachedRoute | null;
  lastFixAt: number | null;
  lastEtaMin: number | null;
  lastEtaSentAt: number | null;
  etaCleared: boolean;
}

function isExpectedError(error: unknown): boolean {
  if (!(error instanceof TRPCError)) return false;
  return (
    error.code === 'NOT_FOUND' ||
    error.code === 'CONFLICT' ||
    error.code === 'BAD_REQUEST' ||
    error.code === 'FORBIDDEN' ||
    error.code === 'TOO_MANY_REQUESTS'
  );
}

export interface MealWalkDeps {
  h: DbHandle;
  clock: Clock;
  seed: number;
  routing?: RoutingProvider;
  vertices: readonly Point[];
  callerFor: (personaId: string) => RouterCaller;
  hasKey: (key: string) => boolean;
}

export class MealWalkRunner {
  private readonly states = new Map<string, WalkRuntime>();
  private readonly activePersonas = new Set<string>();

  /** True if `personaId` is currently in an active walk (so stranger movement yields to it). */
  isWalking(personaId: string): boolean {
    return this.activePersonas.has(personaId);
  }

  private async fetchRoute(
    routing: RoutingProvider | undefined,
    from: Point,
    to: Point,
  ): Promise<CachedRoute> {
    if (routing !== undefined) {
      try {
        const res = await routing.route({ from, to });
        if (res.coords.length >= 2) {
          const totalM = polylineLengthM(res.coords);
          return { coords: res.coords, totalM };
        }
      } catch {
        // Fall back to straight line below.
      }
    }
    const coords: LatLng[] = [from, to];
    return { coords, totalM: haversineM(from, to) };
  }

  /** Scans decided meals and enqueues one `mealWalk` job per (meal, persona). */
  async scan(deps: MealWalkDeps): Promise<void> {
    const { h, clock, seed, routing, vertices, hasKey } = deps;
    const now = clock.now();
    const minMeetAt = now - CHENGJU_WINDOW_AFTER_MS;
    const rows = h.sqlite
      .prepare(
        `SELECT m.id AS meal_id,
                m.place_id AS place_id,
                COALESCE(m.decided_at, m.created_at) AS decided_at,
                m.meet_at AS meet_at,
                pl.lat AS place_lat,
                pl.lng AS place_lng,
                mm.user_id AS persona_id,
                mp.home_lat AS home_lat,
                mp.home_lng AS home_lng,
                mp.habits AS habits_json,
                (SELECT MAX(p.clock_speed)
                   FROM meal_members rm
                   JOIN users ru ON ru.id = rm.user_id AND ru.is_mock = 0
                   JOIN profiles p ON p.user_id = ru.id AND p.mock_visible = 1
                  WHERE rm.meal_id = m.id AND rm.status = 'joined') AS clock_speed
           FROM meals m
           JOIN places pl ON pl.id = m.place_id
           JOIN meal_members mm ON mm.meal_id = m.id
             AND mm.status = 'joined'
             AND mm.arrived_at IS NULL
           JOIN users mu ON mu.id = mm.user_id AND mu.is_mock = 1
           JOIN mock_personas mp ON mp.user_id = mu.id
          WHERE m.state = 'decided'
            AND m.place_id IS NOT NULL
            AND m.meet_at >= ?
            AND NOT (
              m.is_mock = 1
              AND EXISTS (SELECT 1 FROM users hu WHERE hu.id = m.host_user_id AND hu.is_mock = 0)
            )`,
      )
      .all(minMeetAt) as DbRow[];

    for (const row of rows) {
      const rawSpeed = row['clock_speed'];
      if (rawSpeed === null || rawSpeed === undefined) continue;
      const mealId = textOf(row, 'meal_id');
      const personaId = textOf(row, 'persona_id');
      const key = `mealWalk:${mealId}:${personaId}`;
      if (hasKey(key)) continue;

      const place: Point = { lat: numberOf(row, 'place_lat'), lng: numberOf(row, 'place_lng') };
      const home: Point = { lat: numberOf(row, 'home_lat'), lng: numberOf(row, 'home_lng') };
      let paceMps = 1;
      try {
        const habits = JSON.parse(textOf(row, 'habits_json') || '{}') as Record<string, unknown>;
        if (typeof habits['paceMps'] === 'number') paceMps = clampPace(habits['paceMps']);
      } catch {
        paceMps = 1;
      }

      const start = pickWalkStart({
        seed,
        mealId,
        personaId,
        personaHome: home,
        place,
        vertices,
      });
      const route = await this.fetchRoute(routing, start, place);
      const routeDurationMs = route.totalM > 0 ? (route.totalM / paceMps) * 1_000 : 0;
      const speed: 1 | 16 = numberOf(row, 'clock_speed') === 16 ? 16 : 1;
      const timing = planMealWalk({
        seed,
        mealId,
        personaId,
        decidedAt: numberOf(row, 'decided_at'),
        meetAt: numberOf(row, 'meet_at'),
        speed,
        routeDurationMs,
      });

      const payload: MealWalkPayload = {
        kind: 'mealWalk',
        key,
        mealId,
        personaId,
        placeId: textOf(row, 'place_id'),
        placeLat: place.lat,
        placeLng: place.lng,
        startLat: start.lat,
        startLng: start.lng,
        paceMps,
        clockSpeed: speed,
        walkStart: timing.walkStart,
        arrivalAt: timing.arrivalAt,
        stayUntil: timing.stayUntil,
      };

      h.db
        .insert(jobs)
        .values({
          id: createRuntimeIds(clock).next(),
          kind: 'mock.react',
          runAt: timing.walkStart,
          payload,
          status: 'pending',
          attempts: 0,
          lastError: null,
          createdAt: now,
        })
        .run();

      this.states.set(key, {
        route,
        lastFixAt: null,
        lastEtaMin: null,
        lastEtaSentAt: null,
        etaCleared: false,
      });
    }
  }

  /** Advances all pending `mealWalk` jobs at `now`. */
  async tick(deps: MealWalkDeps): Promise<void> {
    const { h, clock, seed, routing, callerFor } = deps;
    const now = clock.now();
    this.activePersonas.clear();

    const pending = h.sqlite
      .prepare(
        `SELECT id, payload FROM jobs
          WHERE kind = 'mock.react'
            AND status = 'pending'
            AND json_extract(payload, '$.kind') = 'mealWalk'
          ORDER BY run_at, id`,
      )
      .all() as DbRow[];

    for (const row of pending) {
      const jobId = textOf(row, 'id');
      let plan: MealWalkPayload;
      try {
        plan = JSON.parse(textOf(row, 'payload')) as MealWalkPayload;
      } catch {
        this.markDone(h, jobId, 'failed', 'invalid mealWalk payload');
        continue;
      }

      const meal = h.sqlite.prepare('SELECT state FROM meals WHERE id = ?').get(plan.mealId) as
        DbRow | undefined;
      const member = h.sqlite
        .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
        .get(plan.mealId, `u:${plan.personaId}`) as DbRow | undefined;

      const mealState = meal !== undefined ? textOf(meal, 'state') : '';
      const memberStatus = member !== undefined ? textOf(member, 'status') : '';
      const aborted =
        meal === undefined ||
        mealState === 'cancelled' ||
        mealState === 'expired' ||
        member === undefined ||
        memberStatus !== 'joined';

      if (aborted || now > plan.stayUntil) {
        const state = this.states.get(plan.key);
        if ((state === undefined || !state.etaCleared) && memberStatus === 'joined') {
          try {
            await callerFor(plan.personaId).meals.setEta({ id: plan.mealId, minutes: null });
          } catch (error) {
            if (!isExpectedError(error)) throw error;
          }
        }
        this.markDone(h, jobId, 'done', null);
        this.states.delete(plan.key);
        continue;
      }

      if (now < plan.walkStart) continue;

      this.activePersonas.add(plan.personaId);

      let state = this.states.get(plan.key);
      if (state === undefined) {
        state = {
          route: null,
          lastFixAt: null,
          lastEtaMin: null,
          lastEtaSentAt: null,
          etaCleared: false,
        };
        this.states.set(plan.key, state);
      }
      if (state.route === null) {
        state.route = await this.fetchRoute(
          routing,
          { lat: plan.startLat, lng: plan.startLng },
          { lat: plan.placeLat, lng: plan.placeLng },
        );
      }

      const { coords, totalM } = state.route;
      const caller = callerFor(plan.personaId);
      let pos: Point;
      let etaMin: number | null;

      if (now < plan.arrivalAt) {
        const duration = Math.max(1, plan.arrivalAt - plan.walkStart);
        const fraction = Math.min(1, Math.max(0, (now - plan.walkStart) / duration));
        pos = pointAlongPolyline(coords, totalM * fraction);
        const remainingM = totalM * (1 - fraction);
        const remainingNormalS = remainingM / clampPace(plan.paceMps);
        etaMin = Math.min(MEAL_ETA_MAX_MIN, Math.max(1, Math.ceil(remainingNormalS / 60)));
      } else {
        const bucket = Math.floor(now / MOCK_FIX_INTERVAL_MS);
        pos = arrivedJitterPoint(
          seed,
          plan.key,
          { lat: plan.placeLat, lng: plan.placeLng },
          bucket,
        );
        etaMin = null;
      }

      if (state.lastFixAt === null || now - state.lastFixAt >= MOCK_FIX_INTERVAL_MS) {
        try {
          await caller.presence.update({
            lat: pos.lat,
            lng: pos.lng,
            accuracy: WALK_FIX_ACCURACY_M,
            at: Math.trunc(now),
            navPlaceId: plan.placeId,
          });
          state.lastFixAt = now;
        } catch (error) {
          if (!isExpectedError(error)) throw error;
        }
      }

      if (etaMin !== null) {
        const canSend =
          state.lastEtaMin !== etaMin &&
          (state.lastEtaSentAt === null || now - state.lastEtaSentAt >= WALK_ETA_MIN_INTERVAL_MS);
        if (canSend) {
          try {
            await caller.meals.setEta({ id: plan.mealId, minutes: etaMin });
            state.lastEtaMin = etaMin;
            state.lastEtaSentAt = now;
          } catch (error) {
            if (!isExpectedError(error)) throw error;
          }
        }
      } else if (!state.etaCleared) {
        try {
          await caller.meals.setEta({ id: plan.mealId, minutes: null });
          state.etaCleared = true;
          state.lastEtaMin = null;
          state.lastEtaSentAt = now;
        } catch (error) {
          if (!isExpectedError(error)) throw error;
        }
      }
    }
  }

  private markDone(h: DbHandle, id: string, status: 'done' | 'failed', err: string | null): void {
    h.sqlite
      .prepare('UPDATE jobs SET status = ?, attempts = attempts + 1, last_error = ? WHERE id = ?')
      .run(status, err, id);
  }
}
