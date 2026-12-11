/**
 * WP5.9 mock-driver meal arrival walk tests (`rules.md` §20.3).
 */
import {
  CHENGJU_BITES,
  MEAL_MEET_STEP_MS,
  MOCK_ARRIVE_WINDOW_MS,
  MOCK_FIX_INTERVAL_MS,
  haversineM,
  type LatLng,
} from '@bitemap/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import { num, one, str } from '../../db/test-fixtures';
import { FakeRoutingProvider } from '../../routing/fake';
import {
  NOW,
  addFriend,
  addUser,
  capturePresence,
  makeDriverApp,
  mutate,
  personas,
  rows,
  seedDriverDb,
  signIn,
  type DriverRig,
  type PersonaInfo,
  type RealUserOptions,
} from './driver-rig.fixture';
import {
  firstPlaceId,
  firstSpotId,
  reactJobsByKey,
  reactJobsByPrefix,
  tickAt,
} from './meal-driver-rig.fixture';
import {
  WALK_LATE_START_DELAY_MS,
  pickWalkStart,
  planMealWalk,
  type MealWalkPayload,
} from './meal-walks';

/** Distance from point `p` to the closest point on segment `a`–`b` (metres). */
function pointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  const cosLat = Math.cos((a.lat * Math.PI) / 180);
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * cosLat;
  const bx = (b.lng - a.lng) * mPerDegLng;
  const by = (b.lat - a.lat) * mPerDegLat;
  const px = (p.lng - a.lng) * mPerDegLng;
  const py = (p.lat - a.lat) * mPerDegLat;
  const len2 = bx * bx + by * by;
  if (len2 === 0) return haversineM(p, a);
  const t = Math.min(1, Math.max(0, (px * bx + py * by) / len2));
  const proj: LatLng = {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
  return haversineM(p, proj);
}

function pointToPolylineM(p: LatLng, coords: readonly LatLng[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < coords.length; i += 1) {
    const d = pointToSegmentM(p, coords[i - 1]!, coords[i]!);
    if (d < best) best = d;
  }
  return best;
}

function roundUpGrid(ms: number): number {
  return Math.ceil(ms / MEAL_MEET_STEP_MS) * MEAL_MEET_STEP_MS;
}

function personaByName(h: DbHandle, name: string): PersonaInfo {
  const found = personas(h, 'friend').find((p) => p.displayName === name);
  if (found === undefined) throw new Error(`missing friend persona ${name}`);
  return found;
}

async function createRealUser(
  rig: DriverRig,
  displayName: string,
  opts: RealUserOptions = {},
): Promise<{ userId: string; cookie: string }> {
  const userId = addUser(rig.h, { displayName, ...opts });
  const cookie = await signIn(rig, userId);
  return { userId, cookie };
}

async function createFixedMealWithPersona(
  rig: DriverRig,
  userId: string,
  userCookie: string,
  placeId: string,
  personaId: string,
  meetAt: number,
): Promise<string> {
  addFriend(rig.h, userId, personaId, NOW);
  const created = await mutate<{ id: string }>(rig, userCookie, 'meals.create', {
    mode: 'fixed',
    placeId,
    meetAt,
    meet: { spotId: firstSpotId(rig.h) },
    foodKeys: [],
    inviteUserIds: [personaId],
    openToNearby: false,
    approvalRequired: false,
    womenOnly: false,
    sameSchoolOnly: false,
    capacity: 6,
  });
  // Advance until the persona accepts the invite (max 25 s at ×1).
  for (let i = 0; i < 30; i += 1) {
    rig.clock.advance(1_000);
    await rig.app.mockDriver!.tick();
    const row = rows(
      rig.h,
      `SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?`,
      created.id,
      `u:${personaId}`,
    )[0];
    if (row !== undefined && str(row['status']) === 'joined') return created.id;
  }
  throw new Error('persona did not join the meal');
}

async function arriveRealUser(
  rig: DriverRig,
  userCookie: string,
  placeId: string,
  place: LatLng,
): Promise<void> {
  await mutate(rig, userCookie, 'presence.update', {
    lat: place.lat,
    lng: place.lng,
    accuracy: 10,
    at: Math.trunc(rig.clock.now()),
    navPlaceId: placeId,
  });
  rig.clock.advance(MOCK_FIX_INTERVAL_MS);
  await mutate(rig, userCookie, 'presence.update', {
    lat: place.lat,
    lng: place.lng,
    accuracy: 10,
    at: Math.trunc(rig.clock.now()),
    navPlaceId: placeId,
  });
}

describe('WP5.9 planMealWalk (pure)', () => {
  it('×1 arrival is within [meet - 10 min, meet + 10 min] for 200 seeded pairs', () => {
    const decidedAt = NOW;
    const meetAt = NOW + 60 * 60_000;
    const routeDurationMs = 10 * 60_000;
    for (let i = 0; i < 200; i += 1) {
      const mealId = `meal-${i}`;
      const personaId = `persona-${i % 17}`;
      const plan = planMealWalk({
        seed: 0x1234,
        mealId,
        personaId,
        decidedAt,
        meetAt,
        speed: 1,
        routeDurationMs,
      });
      expect(plan.arrivalAt).toBeGreaterThanOrEqual(meetAt - MOCK_ARRIVE_WINDOW_MS);
      expect(plan.arrivalAt).toBeLessThanOrEqual(meetAt + MOCK_ARRIVE_WINDOW_MS);
      expect(plan.walkStart).toBe(plan.arrivalAt - routeDurationMs);
      expect(plan.stayUntil).toBe(plan.arrivalAt + 20 * 60_000);
    }
  });

  it('late decision starts at decidedAt + 60 s and arrives routeDurationMs later', () => {
    const decidedAt = NOW;
    const meetAt = NOW + 2 * 60_000; // only 2 min ahead
    const routeDurationMs = 20 * 60_000; // 20 min walk
    const plan = planMealWalk({
      seed: 0x5678,
      mealId: 'late-meal',
      personaId: 'persona-a',
      decidedAt,
      meetAt,
      speed: 1,
      routeDurationMs,
    });
    expect(plan.walkStart).toBe(decidedAt + WALK_LATE_START_DELAY_MS);
    expect(plan.arrivalAt).toBe(plan.walkStart + routeDurationMs);
  });

  it('×16 arrival is within [decidedAt + 95 s, decidedAt + 170 s]', () => {
    const decidedAt = NOW;
    const meetAt = NOW + 30 * 60_000;
    for (let i = 0; i < 200; i += 1) {
      const plan = planMealWalk({
        seed: 0x9abc,
        mealId: `fast-${i}`,
        personaId: `p-${i}`,
        decidedAt,
        meetAt,
        speed: 16,
        routeDurationMs: 600_000,
      });
      expect(plan.walkStart).toBeGreaterThanOrEqual(decidedAt + 5_000);
      expect(plan.walkStart).toBeLessThanOrEqual(decidedAt + 20_000);
      expect(plan.arrivalAt).toBeGreaterThanOrEqual(decidedAt + 95_000);
      expect(plan.arrivalAt).toBeLessThanOrEqual(decidedAt + 170_000);
      expect(plan.stayUntil).toBe(plan.arrivalAt + 90_000);
    }
  });

  it('same inputs produce the exact same plan and start point', () => {
    const a = planMealWalk({
      seed: 42,
      mealId: 'm1',
      personaId: 'p1',
      decidedAt: NOW,
      meetAt: NOW + 40 * 60_000,
      speed: 1,
      routeDurationMs: 300_000,
    });
    const b = planMealWalk({
      seed: 42,
      mealId: 'm1',
      personaId: 'p1',
      decidedAt: NOW,
      meetAt: NOW + 40 * 60_000,
      speed: 1,
      routeDurationMs: 300_000,
    });
    expect(a).toEqual(b);

    const place = { lat: 24.957, lng: 121.241 };
    const farHome = { lat: 25.0, lng: 121.3 };
    const vertices = [
      { lat: 24.962, lng: 121.244 },
      { lat: 24.952, lng: 121.238 },
    ];
    const s1 = pickWalkStart({
      seed: 42,
      mealId: 'm1',
      personaId: 'p1',
      personaHome: farHome,
      place,
      vertices,
    });
    const s2 = pickWalkStart({
      seed: 42,
      mealId: 'm1',
      personaId: 'p1',
      personaHome: farHome,
      place,
      vertices,
    });
    expect(s1).toEqual(s2);
  });
});

describe('WP5.9 mock driver meal walks (integration)', () => {
  let baseDb: DbHandle;
  let rig: DriverRig | null = null;

  // One seeded DB for all integration tests: each test builds disjoint
  // meals/users keyed by meal id, and the polyline test ticks its walk past
  // `stayUntil` so no pending walk job leaks into later tests' ticks.
  beforeAll(() => {
    baseDb = seedDriverDb(NOW);
  });

  afterEach(async () => {
    if (rig !== null) {
      await rig.app.close();
      rig = null;
    }
  });

  afterAll(() => {
    baseDb.close();
  });

  it('walks along polyline (≤ 1 m), fixes ≥ 5 s apart, non-increasing ETAs reaching null at arrival', async () => {
    rig = makeDriverApp(baseDb, NOW);
    const user = await createRealUser(rig, '小測', { clockSpeed: 16 });
    const azhe = personaByName(rig.h, '阿哲');
    const placeId = firstPlaceId(rig.h);
    const meetAt = roundUpGrid(NOW + 20 * 60_000);

    const mealId = await createFixedMealWithPersona(
      rig,
      user.userId,
      user.cookie,
      placeId,
      azhe.userId,
      meetAt,
    );
    await rig.app.mockDriver!.tick();

    const walkJobs = reactJobsByKey(rig.h, `mealWalk:${mealId}:${azhe.userId}`);
    expect(walkJobs).toHaveLength(1);
    const plan = walkJobs[0]!.payload as unknown as MealWalkPayload;

    const route = await new FakeRoutingProvider().route({
      from: { lat: plan.startLat, lng: plan.startLng },
      to: { lat: plan.placeLat, lng: plan.placeLng },
    });

    const captured = capturePresence(rig.clock);
    const etaReadings: Array<number | null> = [];
    let lastRecordedEta: number | null | undefined = undefined;

    try {
      // Tick past stayUntil so the walk job completes (done) and cannot leak
      // fixes into later tests sharing this DB.
      const endMs = plan.stayUntil + 5_000;
      for (let t = plan.walkStart; t <= endMs; t += MOCK_FIX_INTERVAL_MS) {
        await tickAt(rig, t);
        const row = one(
          rig.h.sqlite,
          `SELECT eta_min FROM meal_members WHERE meal_id = ? AND member_key = ?`,
          mealId,
          `u:${azhe.userId}`,
        );
        const eta = row['eta_min'] === null ? null : num(row['eta_min']);
        if (eta !== lastRecordedEta) {
          etaReadings.push(eta);
          lastRecordedEta = eta;
        }
      }
    } finally {
      captured.restore();
    }

    const azheFixes = captured.fixes.filter((f) => f.userId === azhe.userId);
    expect(azheFixes.length).toBeGreaterThanOrEqual(10);

    // Fixes ≥ 5 s apart.
    for (let i = 1; i < azheFixes.length; i += 1) {
      expect(azheFixes[i]!.receivedAt - azheFixes[i - 1]!.receivedAt).toBeGreaterThanOrEqual(
        MOCK_FIX_INTERVAL_MS,
      );
    }

    // Positions while walking are ≤ 1 m from the route polyline.
    const walkingFixes = azheFixes.filter(
      (f) => f.receivedAt >= plan.walkStart && f.receivedAt < plan.arrivalAt,
    );
    expect(walkingFixes.length).toBeGreaterThan(0);
    for (const f of walkingFixes) {
      expect(pointToPolylineM({ lat: f.lat, lng: f.lng }, route.coords)).toBeLessThanOrEqual(1);
    }

    // Non-increasing ETAs while walking, ending in null at arrival.
    const numericEtas = etaReadings.filter((v): v is number => v !== null);
    expect(numericEtas.length).toBeGreaterThan(0);
    for (let i = 1; i < numericEtas.length; i += 1) {
      expect(numericEtas[i]!).toBeLessThanOrEqual(numericEtas[i - 1]!);
    }
    expect(etaReadings[etaReadings.length - 1]).toBeNull();
  });

  for (const speed of [1, 16] as const) {
    it(`completes 成局 (+40 Bites to both) at ×${speed} through real presence → visit path`, async () => {
      rig = makeDriverApp(baseDb, NOW);
      const user = await createRealUser(rig, `成局測試${speed}`, { clockSpeed: speed });
      // Shared DB: a fresh persona per speed keeps the daily Bites cap
      // accounting identical to a fresh DB (the ×1 persona's chengju earn
      // would otherwise cap the ×16 earn on the same simulated day).
      const azhe = personaByName(rig.h, speed === 1 ? '小美' : 'Mia');
      const placeId = firstPlaceId(rig.h);
      const placeRow = one(rig.h.sqlite, 'SELECT lat, lng FROM places WHERE id = ?', placeId);
      const place: LatLng = { lat: num(placeRow['lat']), lng: num(placeRow['lng']) };
      const meetAt = roundUpGrid(NOW + 20 * 60_000);

      const mealId = await createFixedMealWithPersona(
        rig,
        user.userId,
        user.cookie,
        placeId,
        azhe.userId,
        meetAt,
      );
      await rig.app.mockDriver!.tick();

      const walkJob = reactJobsByKey(rig.h, `mealWalk:${mealId}:${azhe.userId}`)[0]!;
      const plan = walkJob.payload as unknown as MealWalkPayload;

      // Real user arrives inside W = [meetAt - 30m, meetAt + 90m] before 阿哲 finishes staying.
      await tickAt(rig, Math.max(rig.clock.now() + 5_000, plan.walkStart));
      await arriveRealUser(rig, user.cookie, placeId, place);

      // Step the driver through 阿哲's arrival (at arrivalAt and +5 s for 2nd nav fix).
      await tickAt(rig, Math.max(rig.clock.now() + MOCK_FIX_INTERVAL_MS, plan.arrivalAt));
      await tickAt(rig, rig.clock.now() + MOCK_FIX_INTERVAL_MS);

      const meal = one(rig.h.sqlite, 'SELECT state FROM meals WHERE id = ?', mealId);
      expect(str(meal['state'])).toBe('done');

      const members = rows(
        rig.h,
        `SELECT member_key, arrived_at FROM meal_members WHERE meal_id = ? AND status = 'joined'`,
        mealId,
      );
      expect(members).toHaveLength(2);
      for (const m of members) {
        expect(m['arrived_at']).not.toBeNull();
      }

      const ledgerRows = rows(
        rig.h,
        `SELECT user_id, delta FROM ledger WHERE reason = 'chengju' AND currency = 'bites' AND ref_id = ?`,
        mealId,
      );
      expect(ledgerRows).toHaveLength(2);
      for (const l of ledgerRows) {
        expect(num(l['delta'])).toBe(CHENGJU_BITES);
      }
    });
  }

  it('gating: 示範資料 off → no walk job; cancelled meal mid-walk → fixes stop and ETA cleared', async () => {
    rig = makeDriverApp(baseDb, NOW);
    const userOff = await createRealUser(rig, '關示範', { mockVisible: false });
    const azhe = personaByName(rig.h, '阿哲');
    const placeId = firstPlaceId(rig.h);
    const meetAt = roundUpGrid(NOW + 20 * 60_000);

    // Create meal with 示範資料 off and manually insert 阿哲 as joined (since invite join is also gated).
    const createdOff = await mutate<{ id: string }>(rig, userOff.cookie, 'meals.create', {
      mode: 'fixed',
      placeId,
      meetAt,
      meet: { spotId: firstSpotId(rig.h) },
      foodKeys: [],
      inviteUserIds: [],
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
      capacity: 6,
    });
    rig.h.sqlite
      .prepare(
        `INSERT INTO meal_members (meal_id, member_key, user_id, role, status, joined_at, created_at)
         VALUES (?, ?, ?, 'member', 'joined', ?, ?)`,
      )
      .run(createdOff.id, `u:${azhe.userId}`, azhe.userId, NOW, NOW);

    await rig.app.mockDriver!.tick();
    expect(reactJobsByPrefix(rig.h, `mealWalk:${createdOff.id}:`)).toHaveLength(0);

    // Now test cancel mid-walk with 示範資料 on.
    const userOn = await createRealUser(rig, '開示範', { clockSpeed: 16 });
    const mealId = await createFixedMealWithPersona(
      rig,
      userOn.userId,
      userOn.cookie,
      placeId,
      azhe.userId,
      meetAt,
    );
    await rig.app.mockDriver!.tick();
    const walkJob = reactJobsByKey(rig.h, `mealWalk:${mealId}:${azhe.userId}`)[0]!;
    const plan = walkJob.payload as unknown as MealWalkPayload;

    // Advance into the walk so ETA is set.
    await tickAt(rig, plan.walkStart + 5_000);
    const midEta = one(
      rig.h.sqlite,
      `SELECT eta_min FROM meal_members WHERE meal_id = ? AND member_key = ?`,
      mealId,
      `u:${azhe.userId}`,
    );
    expect(midEta['eta_min']).not.toBeNull();

    // Cancel the meal.
    await mutate(rig, userOn.cookie, 'meals.cancel', { id: mealId });

    const captured = capturePresence(rig.clock);
    try {
      await tickAt(rig, plan.walkStart + 15_000);
      await tickAt(rig, plan.walkStart + 25_000);
    } finally {
      captured.restore();
    }

    expect(captured.fixes.filter((f) => f.userId === azhe.userId)).toHaveLength(0);
    const clearedEta = one(
      rig.h.sqlite,
      `SELECT eta_min FROM meal_members WHERE meal_id = ? AND member_key = ?`,
      mealId,
      `u:${azhe.userId}`,
    );
    expect(clearedEta['eta_min']).toBeNull();
  });
});
