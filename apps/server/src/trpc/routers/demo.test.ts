/**
 * WP2.7/WP2.8 demo-location and clock acceptance tests (`rules.md` §18).
 * Distances are built with `destination` and checked with `haversineM`; the
 * speed boundary is derived from `DEMO_MAX_SPEED_MPS`, never a literal.
 */
import {
  DEMO_MAX_SPEED_MPS,
  DEMO_RESUME_RADIUS_M,
  DEMO_SPOT_NEAR_RADIUS_M,
  DEMO_DWELL_MS,
  DWELL_MS,
  createFakeClock,
  destination,
  haversineM,
  joystickStep,
  mulberry32,
  type FakeClock,
  type LatLng,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { TOWN, TOWN_SPOTS } from '../../../seed/town';
import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { dwellMsForUser } from '../../demo/dwell';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { seedStageDemo } from '../../seed/stage-demo';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = Date.parse('2026-12-07T12:00:00+08:00');
const STEP_MS = 5_000;

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function newDb(): DbHandle {
  const h = createTestDb();
  seedBase(h);
  handles.push(h);
  return h;
}

type Caller = ReturnType<typeof appRouter.createCaller>;

interface TestServer {
  clock: FakeClock;
  presence: PresenceStore;
  caller: (userId: string | null) => Caller;
}

function makeServer(
  h: DbHandle,
  opts: { now?: number; mockWorld?: boolean; demoScenario?: boolean } = {},
): TestServer {
  const clock = createFakeClock(opts.now ?? NOW);
  const presence = new PresenceStore({ clock });
  const caller = (userId: string | null): Caller => {
    const ctx: Context = {
      userId,
      guest: null,
      ip: '127.0.0.1',
      req: {} as Context['req'],
      res: {} as Context['res'],
      hub: new EventHub({ clock }),
      h,
      presence,
      clock,
      mockWorld: opts.mockWorld,
      demoScenario: opts.demoScenario,
    };
    return appRouter.createCaller(ctx);
  };
  return { clock, presence, caller };
}

function createPerson(h: DbHandle): string {
  return createUserWithProfile(h.sqlite);
}

interface SpotRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  sort: number;
}

function spotsOf(h: DbHandle): SpotRow[] {
  return h.sqlite
    .prepare('SELECT id, name, lat, lng, sort FROM town_spots ORDER BY sort')
    .all() as SpotRow[];
}

function pointOf(spot: SpotRow): LatLng {
  return { lat: spot.lat, lng: spot.lng };
}

function nearestSpot(
  spots: readonly SpotRow[],
  point: LatLng,
): { spot: SpotRow; distanceM: number } {
  const first = spots[0];
  if (first === undefined) throw new Error('no town spots');
  let best = first;
  let bestM = haversineM(point, pointOf(best));
  for (const spot of spots.slice(1)) {
    const distanceM = haversineM(point, pointOf(spot));
    if (distanceM < bestM) {
      best = spot;
      bestM = distanceM;
    }
  }
  return { spot: best, distanceM: bestM };
}

interface FixOptions {
  spoofed?: boolean;
  advanceMs?: number;
}

async function sendFix(server: TestServer, userId: string, point: LatLng, opts: FixOptions = {}) {
  if (opts.advanceMs !== undefined) server.clock.advance(opts.advanceMs);
  return server.caller(userId).presence.update({
    lat: point.lat,
    lng: point.lng,
    accuracy: 5,
    at: server.clock.now(),
    spoofed: opts.spoofed ?? false,
  });
}

function expectPosition(state: { lat: number | null; lng: number | null }, point: LatLng): void {
  expect(state.lat).not.toBeNull();
  expect(state.lng).not.toBeNull();
  expect(state.lat ?? Number.NaN).toBeCloseTo(point.lat, 6);
  expect(state.lng ?? Number.NaN).toBeCloseTo(point.lng, 6);
}

// ---------------------------------------------------------------------------
// demo.get and demo.setLocation
// ---------------------------------------------------------------------------

describe('demo.get', () => {
  it('starts off at ×1 for a new user and lists the town spots', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);

    const state = await server.caller(userId).demo.get();
    expect(state.available).toBe(true);
    expect(state.scenarioAvailable).toBe(false);
    expect(state.on).toBe(false);
    expect(state.clockSpeed).toBe(1);
    expect(state.lat).toBeNull();
    expect(state.lng).toBeNull();
    expect(state.spotName).toBeNull();
    expect(state.spots.map((spot) => spot.name)).toEqual(TOWN_SPOTS.map((spot) => spot.name));
    for (const [index, spot] of state.spots.entries()) {
      const expected = TOWN_SPOTS[index];
      expect(expected).toBeDefined();
      if (expected === undefined) continue;
      expect(spot.lat).toBeCloseTo(expected.lat, 9);
      expect(spot.lng).toBeCloseTo(expected.lng, 9);
    }
  });

  it('rejects anonymous callers', async () => {
    const h = newDb();
    await expect(makeServer(h).caller(null).demo.get()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('demo.setLocation', () => {
  it('turns on at a named spot and get agrees', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;

    const result = await server.caller(userId).demo.setLocation({ on: true, spotId: spot.id });
    expect(result.on).toBe(true);
    expectPosition(result, pointOf(spot));
    expect(result.spotName).toBe(spot.name);

    const state = await server.caller(userId).demo.get();
    expect(state.on).toBe(true);
    expectPosition(state, pointOf(spot));
    expect(state.spotName).toBe(spot.name);
  });

  it('accepts a point inside the town and names the nearest spot only when close', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spots = spotsOf(h);
    const spot = spots[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;

    const farInside = destination(TOWN.center, 180, TOWN.radiusM * 1.5);
    expect(haversineM(TOWN.center, farInside)).toBeLessThanOrEqual(TOWN.radiusM * 2);
    expect(nearestSpot(spots, farInside).distanceM).toBeGreaterThan(DEMO_SPOT_NEAR_RADIUS_M);
    const farResult = await server
      .caller(userId)
      .demo.setLocation({ on: true, lat: farInside.lat, lng: farInside.lng });
    expect(farResult.on).toBe(true);
    expectPosition(farResult, farInside);
    expect(farResult.spotName).toBeNull();

    const nearSpot = destination(pointOf(spot), 45, 20);
    const nearest = nearestSpot(spots, nearSpot);
    expect(nearest.distanceM).toBeLessThanOrEqual(DEMO_SPOT_NEAR_RADIUS_M);
    const nearResult = await server
      .caller(userId)
      .demo.setLocation({ on: true, lat: nearSpot.lat, lng: nearSpot.lng });
    expect(nearResult.on).toBe(true);
    expectPosition(nearResult, nearSpot);
    expect(nearResult.spotName).toBe(nearest.spot.name);
  });

  it('rejects points outside every town and unknown spots, and can turn off', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    const caller = server.caller(userId);

    await expect(
      caller.demo.setLocation({ on: true, lat: 24.0, lng: 121.0 }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'outside-town' });

    await expect(
      caller.demo.setLocation({ on: true, spotId: 'no-such-spot' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'not-found' });

    await caller.demo.setLocation({ on: true, spotId: spot.id });
    const off = await caller.demo.setLocation({ on: false });
    expect(off.on).toBe(false);
    const state = await caller.demo.get();
    expect(state.on).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// MOCK_WORLD and spoofed fixes
// ---------------------------------------------------------------------------

describe('demo: MOCK_WORLD off', () => {
  it('hides availability and forbids every demo action', async () => {
    const h = newDb();
    const server = makeServer(h, { mockWorld: false });
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    const caller = server.caller(userId);

    const state = await caller.demo.get();
    expect(state.available).toBe(false);

    await expect(caller.demo.setLocation({ on: true, spotId: spot.id })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'mock-world-off',
    });

    await expect(caller.demo.setClockSpeed({ x: 16 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'mock-world-off',
    });

    await expect(sendFix(server, userId, pointOf(spot), { spoofed: true })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'mock-world-off',
    });
  });
});

describe('presence.update: spoofed fixes', () => {
  it('rejects a spoofed fix while 示範位置 is off and stores nothing', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;

    await expect(sendFix(server, userId, pointOf(spot), { spoofed: true })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'spoof-off',
    });
    expect(server.presence.latest(userId)).toBeNull();
  });

  it('accepts non-spoofed fixes whether the demo location is on or off', async () => {
    const h = newDb();
    const server = makeServer(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;

    const offUser = createPerson(h);
    const offResult = await sendFix(server, offUser, TOWN.center);
    expect(offResult.inTown).toBe(true);

    const onUser = createPerson(h);
    await server.caller(onUser).demo.setLocation({ on: true, spotId: spot.id });
    const onResult = await sendFix(server, onUser, pointOf(spot), { advanceMs: STEP_MS });
    expect(onResult.inTown).toBe(true);
  });
});

describe('presence.update: spoof speed', () => {
  it('accepts the setLocation jump, then the boundary, and rejects and keeps the baseline', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    const caller = server.caller(userId);
    const start = pointOf(spot);
    const acceptedM = (DEMO_MAX_SPEED_MPS - 0.2) * (STEP_MS / 1_000);
    const rejectedM = (DEMO_MAX_SPEED_MPS + 0.2) * (STEP_MS / 1_000);

    await caller.demo.setLocation({ on: true, spotId: spot.id });

    // The setLocation jump itself is exempt.
    await sendFix(server, userId, start, { spoofed: true, advanceMs: STEP_MS });
    expectPosition(await caller.demo.get(), start);

    const first = destination(start, 0, acceptedM);
    expect(haversineM(start, first)).toBeCloseTo(acceptedM, 0);
    await sendFix(server, userId, first, { spoofed: true, advanceMs: STEP_MS });
    expectPosition(await caller.demo.get(), first);

    const tooFast = destination(first, 90, rejectedM);
    expect(haversineM(first, tooFast)).toBeCloseTo(rejectedM, 0);
    await expect(
      sendFix(server, userId, tooFast, { spoofed: true, advanceMs: STEP_MS }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'spoof-speed' });
    // The rejected fix is not stored: the previous accepted one is the position.
    expectPosition(await caller.demo.get(), first);

    // The baseline is still the last accepted fix, not the rejected point.
    const third = destination(first, 180, acceptedM);
    await sendFix(server, userId, third, { spoofed: true, advanceMs: STEP_MS });
    expectPosition(await caller.demo.get(), third);

    // A 1 km jump without setLocation implies ~200 m/s.
    const jump = destination(third, 270, 1_000);
    await expect(
      sendFix(server, userId, jump, { spoofed: true, advanceMs: STEP_MS }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'spoof-speed' });
    expectPosition(await caller.demo.get(), third);

    // A setLocation to another spot is exempt again, and the next fix there passes.
    const other = spotsOf(h).find((candidate) => candidate.id !== spot.id);
    expect(other).toBeDefined();
    if (other === undefined) return;
    expect(haversineM(pointOf(spot), pointOf(other))).toBeGreaterThan(0);
    await caller.demo.setLocation({ on: true, spotId: other.id });
    await sendFix(server, userId, pointOf(other), { spoofed: true, advanceMs: STEP_MS });
    expectPosition(await caller.demo.get(), pointOf(other));
  });

  it('accepts a resume fix within the radius after a server restart', async () => {
    const h = newDb();
    const first = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    await first.caller(userId).demo.setLocation({ on: true, spotId: spot.id });

    const restarted = makeServer(h, { now: NOW + STEP_MS });
    const resume = destination(pointOf(spot), 90, DEMO_RESUME_RADIUS_M - 10);
    await sendFix(restarted, userId, resume, { spoofed: true });
    expectPosition(await restarted.caller(userId).demo.get(), resume);
  });

  it('rejects a resume fix beyond the radius after a server restart', async () => {
    const h = newDb();
    const first = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    await first.caller(userId).demo.setLocation({ on: true, spotId: spot.id });

    const restarted = makeServer(h, { now: NOW + STEP_MS });
    const beyond = destination(pointOf(spot), 90, DEMO_RESUME_RADIUS_M + 10);
    await expect(sendFix(restarted, userId, beyond, { spoofed: true })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'spoof-speed',
    });
  });
});

describe('demo.setClockSpeed', () => {
  it('scales only that user dwell timer', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userA = createPerson(h);
    const userB = createPerson(h);
    const caller = server.caller(userA);

    expect(dwellMsForUser(h, userA)).toBe(DWELL_MS);
    expect(dwellMsForUser(h, userB)).toBe(DWELL_MS);

    const result = await caller.demo.setClockSpeed({ x: 16 });
    expect(result).toEqual({ x: 16 });
    const state = await caller.demo.get();
    expect(state.clockSpeed).toBe(16);
    expect(dwellMsForUser(h, userA)).toBe(DEMO_DWELL_MS);
    expect(dwellMsForUser(h, userB)).toBe(DWELL_MS);

    const back = await caller.demo.setClockSpeed({ x: 1 });
    expect(back).toEqual({ x: 1 });
    expect(dwellMsForUser(h, userA)).toBe(DWELL_MS);
  });
});

// ---------------------------------------------------------------------------
// A simulated joystick walk replay
// ---------------------------------------------------------------------------

describe('presence.update: joystick replay', () => {
  it('accepts every fix of a simulated walk sent every five seconds or more', async () => {
    const h = newDb();
    const server = makeServer(h);
    const userId = createPerson(h);
    const spot = spotsOf(h)[0];
    expect(spot).toBeDefined();
    if (spot === undefined) return;
    await server.caller(userId).demo.setLocation({ on: true, spotId: spot.id });

    const rng = mulberry32(0x77616c6b);
    const durationMs = 10 * 60 * 1_000;
    let pos: LatLng = pointOf(spot);
    let lastSent: LatLng = pointOf(spot);
    let t = 0;
    let lastSendAt = 0;
    let sends = 0;

    while (t < durationMs) {
      const dtMs = 8 + Math.floor(rng() * 113);
      const knob = { x: (rng() * 2 - 1) * 1.7, y: (rng() * 2 - 1) * 1.7 };
      pos = joystickStep(pos, knob, dtMs);
      t += dtMs;

      if (t - lastSendAt >= STEP_MS) {
        const elapsed = t - lastSendAt;
        await sendFix(server, userId, pos, { spoofed: true, advanceMs: elapsed });
        lastSent = pos;
        lastSendAt = t;
        sends += 1;
      }
    }

    expect(sends).toBeGreaterThan(1);
    expectPosition(await server.caller(userId).demo.get(), lastSent);
  });
});

describe('demo.resetScenario', () => {
  it('advertises scenarioAvailable only when the scenario flag is on', async () => {
    const h = newDb();
    const userId = createPerson(h);
    const off = await makeServer(h).caller(userId).demo.get();
    expect(off.scenarioAvailable).toBe(false);
    const on = await makeServer(h, { demoScenario: true }).caller(userId).demo.get();
    expect(on.scenarioAvailable).toBe(true);
  });

  it('rejects with FORBIDDEN while DEMO_SCENARIO is off', async () => {
    const h = newDb();
    const userId = createPerson(h);
    await expect(makeServer(h).caller(userId).demo.resetScenario()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      makeServer(h, { demoScenario: false }).caller(userId).demo.resetScenario(),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('restores the pristine stage-demo state for the signed-in demo user', async () => {
    const h = newDb();
    seedStageDemo(h, NOW);
    const server = makeServer(h, { demoScenario: true });
    const meRow = h.sqlite
      .prepare(`SELECT user_id AS userId FROM profiles WHERE handle = 'xiaoqing'`)
      .get() as { userId: string } | undefined;
    expect(meRow).toBeDefined();
    if (meRow === undefined) return;

    h.sqlite.prepare('UPDATE profiles SET total_xp = 0 WHERE user_id = ?').run(meRow.userId);
    const result = await server.caller(meRow.userId).demo.resetScenario();
    expect(result).toEqual({ ok: true, scenarioAvailable: true });

    const restored = h.sqlite
      .prepare(
        `SELECT total_xp AS totalXp, demo_location_on AS demoOn
           FROM profiles WHERE user_id = ?`,
      )
      .get(meRow.userId) as { totalXp: number; demoOn: number } | undefined;
    expect(restored?.totalXp).toBe(9_270);
    expect(restored?.demoOn).toBe(1);
  }, 120_000);
});
