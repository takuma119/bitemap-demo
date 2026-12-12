/**
 * Demo location and clock logic (`rules.md` §18). Routers stay thin; this
 * module owns the spot snapping, the spoofed-fix speed check and the stored
 * demo position.
 */
import {
  DEMO_MAX_SPEED_MPS,
  DEMO_RESUME_RADIUS_M,
  DEMO_SPOT_NEAR_RADIUS_M,
  haversineM,
  impliedSpeedMps,
  type DemoSetLocationInput,
  type DemoState,
  type LatLng,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { asc, eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles, towns, townSpots } from '../db/schema';
import type { PresenceStore } from '../presence/store';
import { resetStageDemoScenario } from '../seed/stage-demo';
import { demoScenarioEnabled } from './dwell';

interface SpotRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

interface TownRow {
  id: string;
  centerLat: number;
  centerLng: number;
  radiusM: number;
}

interface DemoProfileRow {
  demoLocationOn: boolean;
  demoLat: number | null;
  demoLng: number | null;
  clockSpeed: 1 | 16;
  townId: string | null;
}

function profileNotFound(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'profile not found' });
}

function readDemoProfile(h: DbHandle, userId: string): DemoProfileRow {
  const profile = h.db
    .select({
      demoLocationOn: profiles.demoLocationOn,
      demoLat: profiles.demoLat,
      demoLng: profiles.demoLng,
      clockSpeed: profiles.clockSpeed,
      townId: profiles.townId,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  if (profile === undefined) return profileNotFound();
  return profile;
}

function townRows(h: DbHandle): TownRow[] {
  return h.db
    .select({
      id: towns.id,
      centerLat: towns.centerLat,
      centerLng: towns.centerLng,
      radiusM: towns.radiusM,
    })
    .from(towns)
    .all();
}

function firstTownId(h: DbHandle): string | null {
  const row = h.db.select({ id: towns.id }).from(towns).orderBy(asc(towns.slug)).get();
  return row?.id ?? null;
}

/** The spots of a town in display (sort) order; the first town when `townId` is null. */
function spotsOfTown(h: DbHandle, townId: string | null): SpotRow[] {
  const id = townId ?? firstTownId(h);
  if (id === null) return [];
  return h.db
    .select({ id: townSpots.id, name: townSpots.name, lat: townSpots.lat, lng: townSpots.lng })
    .from(townSpots)
    .where(eq(townSpots.townId, id))
    .orderBy(asc(townSpots.sort))
    .all();
}

/** The nearest town spot within `DEMO_SPOT_NEAR_RADIUS_M`, or null. */
export function nearestSpotName(h: DbHandle, point: LatLng): string | null {
  const spots = h.db
    .select({ name: townSpots.name, lat: townSpots.lat, lng: townSpots.lng })
    .from(townSpots)
    .all();
  let nearest: string | null = null;
  let nearestM = Number.POSITIVE_INFINITY;
  for (const spot of spots) {
    const distanceM = haversineM(point, { lat: spot.lat, lng: spot.lng });
    if (distanceM > DEMO_SPOT_NEAR_RADIUS_M) continue;
    if (distanceM < nearestM) {
      nearest = spot.name;
      nearestM = distanceM;
    }
  }
  return nearest;
}

function requireMockWorld(mockWorld: boolean | undefined): void {
  if (mockWorld === false) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'mock-world-off' });
  }
}

/** The settings screen's view of 示範位置 and 計時加快. */
export function demoState(
  h: DbHandle,
  userId: string,
  mockWorld: boolean | undefined,
  demoScenario?: boolean,
): DemoState {
  const profile = readDemoProfile(h, userId);
  const point =
    profile.demoLat !== null && profile.demoLng !== null
      ? { lat: profile.demoLat, lng: profile.demoLng }
      : null;
  const spotName = profile.demoLocationOn && point !== null ? nearestSpotName(h, point) : null;
  return {
    available: mockWorld !== false,
    scenarioAvailable: demoScenarioEnabled(demoScenario),
    on: profile.demoLocationOn,
    lat: profile.demoLat,
    lng: profile.demoLng,
    spotName,
    clockSpeed: profile.clockSpeed,
    spots: spotsOfTown(h, profile.townId).map((spot) => ({
      id: spot.id,
      name: spot.name,
      lat: spot.lat,
      lng: spot.lng,
    })),
  };
}

/** Resolves the input's spot or point, rejecting points outside every town. */
function resolvePoint(h: DbHandle, input: DemoSetLocationInput): LatLng {
  if (input.spotId !== undefined) {
    const spot = h.db
      .select({ lat: townSpots.lat, lng: townSpots.lng })
      .from(townSpots)
      .where(eq(townSpots.id, input.spotId))
      .get();
    if (spot === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'not-found' });
    }
    return { lat: spot.lat, lng: spot.lng };
  }

  if (input.lat === undefined || input.lng === undefined) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'missing-point' });
  }
  const point = { lat: input.lat, lng: input.lng };
  const inside = townRows(h).some(
    (town) => haversineM(point, { lat: town.centerLat, lng: town.centerLng }) <= town.radiusM * 2,
  );
  if (!inside) throw new TRPCError({ code: 'BAD_REQUEST', message: 'outside-town' });
  return point;
}

/**
 * Turns 示範位置 on at a spot or point (setting the spoof baseline so the jump
 * is exempt from the speed check) or off (clearing both).
 */
export function setDemoLocation(
  h: DbHandle,
  presence: PresenceStore,
  userId: string,
  now: number,
  mockWorld: boolean | undefined,
  input: DemoSetLocationInput,
  demoScenario?: boolean,
): DemoState {
  requireMockWorld(mockWorld);

  if (!input.on) {
    const changed = h.db
      .update(profiles)
      .set({ demoLocationOn: false, demoLat: null, demoLng: null, updatedAt: now })
      .where(eq(profiles.userId, userId))
      .run().changes;
    if (changed === 0) return profileNotFound();
    presence.clearSpoofBaseline(userId);
    return demoState(h, userId, mockWorld, demoScenario);
  }

  const point = resolvePoint(h, input);
  const changed = h.db
    .update(profiles)
    .set({ demoLocationOn: true, demoLat: point.lat, demoLng: point.lng, updatedAt: now })
    .where(eq(profiles.userId, userId))
    .run().changes;
  if (changed === 0) return profileNotFound();
  presence.setSpoofBaseline(userId, { lat: point.lat, lng: point.lng, at: now });
  return demoState(h, userId, mockWorld, demoScenario);
}

/** Writes the demo clock speed and returns it. */
export function setDemoClockSpeed(
  h: DbHandle,
  userId: string,
  now: number,
  mockWorld: boolean | undefined,
  x: 1 | 16,
): { x: 1 | 16 } {
  requireMockWorld(mockWorld);
  const changed = h.db
    .update(profiles)
    .set({ clockSpeed: x, updatedAt: now })
    .where(eq(profiles.userId, userId))
    .run().changes;
  if (changed === 0) return profileNotFound();
  return { x };
}

function spoofSpeed(): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message: 'spoof-speed' });
}

/**
 * Checks a spoofed fix before it is recorded: the demo world and 示範位置 must be
 * on, and the fix must not imply more than `DEMO_MAX_SPEED_MPS` since the last
 * accepted one (server time, never the client's `at`). Without an in-memory
 * baseline, the stored demo position is the origin and only a fix within
 * `DEMO_RESUME_RADIUS_M` is accepted.
 */
export function assertSpoofedFix(
  h: DbHandle,
  presence: PresenceStore,
  userId: string,
  point: LatLng,
  now: number,
  mockWorld: boolean | undefined,
): void {
  if (mockWorld === false) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'mock-world-off' });
  }
  const profile = readDemoProfile(h, userId);
  if (!profile.demoLocationOn) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'spoof-off' });
  }

  const baseline = presence.getSpoofBaseline(userId);
  if (baseline === null) {
    if (profile.demoLat === null || profile.demoLng === null) spoofSpeed();
    const distanceM = haversineM(point, { lat: profile.demoLat, lng: profile.demoLng });
    if (distanceM > DEMO_RESUME_RADIUS_M) spoofSpeed();
    return;
  }

  const speedMps = impliedSpeedMps(baseline, { lat: point.lat, lng: point.lng, at: now });
  if (speedMps > DEMO_MAX_SPEED_MPS) spoofSpeed();
}

/** Moves the demo position to an accepted spoofed fix and resets its baseline. */
export function acceptSpoofedFix(
  h: DbHandle,
  presence: PresenceStore,
  userId: string,
  point: LatLng,
  now: number,
): void {
  presence.setSpoofBaseline(userId, { lat: point.lat, lng: point.lng, at: now });
  h.db
    .update(profiles)
    .set({ demoLat: point.lat, demoLng: point.lng })
    .where(eq(profiles.userId, userId))
    .run();
}

/**
 * The stage-demo 1-tap reset: staging only (`DEMO_SCENARIO=on`). Restores the
 * pristine `stage-demo` scenario relative to `now`, clears the in-memory
 * presence store and re-seeds the demo position and the featured ghost.
 */
export function resetDemoScenario(
  h: DbHandle,
  presence: PresenceStore,
  now: number,
  demoScenario?: boolean,
): { ok: true; scenarioAvailable: true } {
  if (!demoScenarioEnabled(demoScenario)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'demo-scenario-off' });
  }
  resetStageDemoScenario(h, presence, now);
  return { ok: true, scenarioAvailable: true };
}
