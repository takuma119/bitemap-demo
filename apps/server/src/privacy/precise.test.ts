/**
 * Precise-share acceptance tests (`rules.md` §3.7, §3.8 test 9, D15;
 * `data-and-api.md` §2 `precise`). Everything runs through `buildApp` +
 * `app.inject`: fixes enter only through `presence.update` (>= 5 s apart per
 * user), friendships and meals are fixture rows, and time comes from the fake
 * clock. Pushes are observed by spying on `EventHub.publishToUser`.
 */
import {
  DAY_MS,
  HOME_ZONE_RADIUS_M,
  PRECISE_ERRORS,
  PRECISE_SHARE_15M_MS,
  PRECISE_SHARE_1H_MS,
  PRECISE_SHARE_8H_MS,
  PRECISE_SHARE_DECIMALS,
  PRECISE_SHARE_MAX_TARGETS,
  PRECISE_SHARE_MEAL_MAX_AFTER_MEET_MS,
  PRECISE_SHARE_MIN_FRIENDSHIP_MS,
  PRECISE_SHARE_PUSH_INTERVAL_MS,
  PRESENCE_UPDATE_MIN_INTERVAL_MS,
  createFakeClock,
  createIdFactory,
  destination,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type FakeClock,
  type GoInvisibleOutput,
  type LatLng,
  type PreciseActiveOutput,
  type PreciseStartOutput,
  type PreciseVisible,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createMealMember, createUserWithProfile, insertRow, validRow } from '../db/test-fixtures';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { seedBase } from '../seed/base';

/** Monday 12:00 Taipei, the frozen weekday noon. */
const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const HOST = '127.0.0.1:5181';
const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};
const NO_INPUT_HEADERS: Record<string, string> = { host: HOST, origin: ORIGIN };

/** 校門口, the seeded town's first spot. */
const GATE: LatLng = { lat: 24.957228, lng: 121.240428 };

/** Friendships normally established 25 h ago unless a test says otherwise. */
const FRIEND_SINCE = NOW - 25 * 60 * 60_000;

/** UUIDv7 ids: every user (and meal) id on the wire must satisfy the `id` schema. */
const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x70ec15e));

/** The rounding oracle for `PRECISE_SHARE_DECIMALS` decimal places. */
const COORD_SCALE = 10 ** PRECISE_SHARE_DECIMALS;

type PreciseEvent = Extract<ServerEvent, { type: 'precise' }>;
type PrecisePositionEvent = Extract<PreciseEvent, { lat: number }>;
type PreciseEndedEvent = Extract<PreciseEvent, { ended: true }>;

interface Push {
  userId: string;
  event: ServerEvent;
}

interface PrecisePush {
  userId: string;
  event: PreciseEvent;
}

function isPrecisePush(push: Push): push is PrecisePush {
  return push.event.type === 'precise';
}

function isPositionPush(
  push: PrecisePush,
): push is { userId: string; event: PrecisePositionEvent } {
  return 'lat' in push.event;
}

function isEndedPush(push: PrecisePush): push is { userId: string; event: PreciseEndedEvent } {
  return 'ended' in push.event;
}

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  logs: string[];
  pushes: Push[];
}

const rigs: Rig[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
});

function makeRig(level: 'info' | 'trace' = 'info'): Rig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const logs: string[] = [];
  const pushes: Push[] = [];

  const originalPublish = Object.getOwnPropertyDescriptor(EventHub.prototype, 'publishToUser')
    ?.value as EventHub['publishToUser'] | undefined;
  vi.spyOn(EventHub.prototype, 'publishToUser').mockImplementation(function (
    this: EventHub,
    userId: string,
    event: ServerEvent,
  ) {
    pushes.push({ userId, event });
    if (originalPublish === undefined) throw new Error('publishToUser missing');
    return originalPublish.call(this, userId, event);
  });

  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
    logger: {
      level,
      stream: {
        write(chunk: string) {
          logs.push(chunk);
        },
      },
    },
  });
  const rig: Rig = { app, h, clock, logs, pushes };
  rigs.push(rig);
  return rig;
}

async function signIn(rig: Rig, userId: string): Promise<string> {
  const response = await rig.app.inject({
    method: 'POST',
    url: '/api/dev/session',
    headers: MUTATION_HEADERS,
    payload: { userId },
  });
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const session = cookies.find((cookie) => cookie.startsWith('bm_sid='));
  if (session === undefined) throw new Error('dev session set no cookie');
  return session.split(';')[0] ?? '';
}

function addUser(h: DbHandle, opts: { displayName?: string } = {}): string {
  const userId = IDS.next();
  createUserWithProfile(h.sqlite, { id: userId, created_at: NOW - 2 * DAY_MS });
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?')
    .run(opts.displayName ?? '測試使用者', userId);
  return userId;
}

function addFriend(h: DbHandle, a: string, b: string, createdAt = FRIEND_SINCE): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: createdAt,
  });
}

function setFriendshipCreatedAt(h: DbHandle, a: string, b: string, createdAt: number): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  h.sqlite
    .prepare('UPDATE friendships SET created_at = ? WHERE user_low = ? AND user_high = ?')
    .run(createdAt, low, high);
}

function setHome(h: DbHandle, userId: string, home: LatLng): void {
  h.sqlite
    .prepare('UPDATE profiles SET home_lat = ?, home_lng = ? WHERE user_id = ?')
    .run(home.lat, home.lng, userId);
}

type MealState = 'choosing' | 'decided' | 'done' | 'expired' | 'cancelled';

/** A meal with a v7 id (the fixture helper mints v4 ids, which the wire rejects). */
function addMeal(
  h: DbHandle,
  opts: { hostId: string; state?: MealState; meetAt?: number },
): string {
  const mealId = IDS.next();
  insertRow(h.sqlite, 'meals', {
    ...validRow('meals', { mealId, userId: opts.hostId }),
    state: opts.state ?? 'choosing',
    meet_at: opts.meetAt ?? NOW,
  });
  return mealId;
}

function setMealState(h: DbHandle, mealId: string, state: MealState): void {
  h.sqlite.prepare('UPDATE meals SET state = ? WHERE id = ?').run(state, mealId);
}

function mutation(
  rig: Rig,
  cookie: string,
  path: string,
  payload: object,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...MUTATION_HEADERS, cookie },
    payload,
  });
}

function noInputMutation(rig: Rig, cookie: string, path: string): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...NO_INPUT_HEADERS, cookie },
  });
}

function update(
  rig: Rig,
  cookie: string,
  fix: { lat: number; lng: number },
): Promise<LightMyRequestResponse> {
  return mutation(rig, cookie, 'presence.update', {
    ...fix,
    accuracy: 12,
    at: rig.clock.now(),
  });
}

function resultData<T>(response: LightMyRequestResponse): T {
  return response.json<{ result: { data: T } }>().result.data;
}

interface TrpcErrorBody {
  error: {
    message: string;
    data: { code: string; httpStatus: number };
  };
}

function errorBody(response: LightMyRequestResponse): TrpcErrorBody {
  return response.json<TrpcErrorBody>();
}

/** Rejected at the API (a 4xx, not the stub's 501). */
function expectRejected(response: LightMyRequestResponse): void {
  expect(response.statusCode).toBeGreaterThanOrEqual(400);
  expect(response.statusCode).toBeLessThan(500);
}

async function startShare(
  rig: Rig,
  cookie: string,
  input: Record<string, unknown>,
): Promise<LightMyRequestResponse> {
  return mutation(rig, cookie, 'precise.start', input);
}

async function startOk(
  rig: Rig,
  cookie: string,
  input: Record<string, unknown>,
): Promise<PreciseStartOutput> {
  const response = await startShare(rig, cookie, input);
  expect(response.statusCode).toBe(200);
  return resultData<PreciseStartOutput>(response);
}

async function active(rig: Rig, cookie: string): Promise<PreciseActiveOutput> {
  const response = await rig.app.inject({
    method: 'GET',
    url: '/api/trpc/precise.active',
    headers: { host: HOST, cookie },
  });
  expect(response.statusCode).toBe(200);
  return resultData<PreciseActiveOutput>(response);
}

function sharesFrom(data: PreciseActiveOutput, sharerId: string): PreciseVisible[] {
  return data.visible.filter((item) => item.sharerId === sharerId);
}

async function visibleShare(rig: Rig, cookie: string, sharerId: string): Promise<PreciseVisible> {
  const matches = sharesFrom(await active(rig, cookie), sharerId);
  expect(matches).toHaveLength(1);
  const item = matches[0];
  if (item === undefined) throw new Error('visible share missing');
  return item;
}

function precisePushes(rig: Rig, since: number): PrecisePush[] {
  return rig.pushes.slice(since).filter(isPrecisePush);
}

function bboxAround(point: LatLng, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

async function snapshot(rig: Rig, cookie: string, point: LatLng): Promise<PresenceSnapshotOutput> {
  const input = encodeURIComponent(JSON.stringify({ bbox: bboxAround(point) }));
  const response = await rig.app.inject({
    method: 'GET',
    url: `/api/trpc/presence.snapshot?input=${input}`,
    headers: { host: HOST, cookie },
  });
  expect(response.statusCode).toBe(200);
  return resultData<PresenceSnapshotOutput>(response);
}

function roundCoord(value: number): number {
  return Math.round(value * COORD_SCALE) / COORD_SCALE;
}

interface Sharers {
  S: string;
  T1: string;
  T2: string;
  N: string;
  Z: string;
  cookieS: string;
  cookieT1: string;
  cookieT2: string;
  cookieN: string;
  cookieZ: string;
}

/** Sasharer S with two targets, one non-target friend and one stranger. */
async function makeSharers(rig: Rig): Promise<Sharers> {
  const S = addUser(rig.h, { displayName: '分享者' });
  const T1 = addUser(rig.h, { displayName: '目標一' });
  const T2 = addUser(rig.h, { displayName: '目標二' });
  const N = addUser(rig.h, { displayName: '非目標' });
  const Z = addUser(rig.h, { displayName: '陌生人' });
  addFriend(rig.h, S, T1);
  addFriend(rig.h, S, T2);
  addFriend(rig.h, S, N);
  return {
    S,
    T1,
    T2,
    N,
    Z,
    cookieS: await signIn(rig, S),
    cookieT1: await signIn(rig, T1),
    cookieT2: await signIn(rig, T2),
    cookieN: await signIn(rig, N),
    cookieZ: await signIn(rig, Z),
  };
}

describe('precise.start friendship rules', () => {
  it('rejects a friendship 1 ms younger than 24 h and accepts one exactly 24 h old', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const input = { friendIds: [sharers.T1], duration: '15m', consent: true };

    setFriendshipCreatedAt(rig.h, sharers.S, sharers.T1, NOW - PRECISE_SHARE_MIN_FRIENDSHIP_MS + 1);
    const tooNew = await startShare(rig, sharers.cookieS, input);
    expect(tooNew.statusCode).toBe(403);
    expect(errorBody(tooNew).error.message).toBe(PRECISE_ERRORS.tooNew);
    expect((await active(rig, sharers.cookieS)).mine).toBeNull();

    setFriendshipCreatedAt(rig.h, sharers.S, sharers.T1, NOW - PRECISE_SHARE_MIN_FRIENDSHIP_MS);
    const startedAt = rig.clock.now();
    const started = await startOk(rig, sharers.cookieS, input);
    expect(started.endsAt).toBe(startedAt + PRECISE_SHARE_15M_MS);
    const mine = (await active(rig, sharers.cookieS)).mine;
    expect(mine?.startedAt).toBe(startedAt);
    expect(mine?.endsAt).toBe(started.endsAt);
  });

  it('rejects a non-friend with notFriend', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const response = await startShare(rig, sharers.cookieS, {
      friendIds: [sharers.Z],
      duration: '15m',
      consent: true,
    });
    expect(response.statusCode).toBe(403);
    expect(errorBody(response).error.message).toBe(PRECISE_ERRORS.notFriend);
  });

  it(`accepts ${PRECISE_SHARE_MAX_TARGETS} targets and rejects ${PRECISE_SHARE_MAX_TARGETS + 1}`, async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const friends: string[] = [sharers.T1, sharers.T2, sharers.N];
    while (friends.length < PRECISE_SHARE_MAX_TARGETS + 1) {
      const friendId = addUser(rig.h);
      addFriend(rig.h, sharers.S, friendId);
      friends.push(friendId);
    }

    const okay = await startOk(rig, sharers.cookieS, {
      friendIds: friends.slice(0, PRECISE_SHARE_MAX_TARGETS),
      duration: '15m',
      consent: true,
    });
    expect(okay.shareId).toBeTruthy();

    const tooMany = await startShare(rig, sharers.cookieS, {
      friendIds: friends,
      duration: '15m',
      consent: true,
    });
    expect(tooMany.statusCode).toBe(400);
    expect(errorBody(tooMany).error.data.code).toBe('BAD_REQUEST');
  });

  it('rejects duplicate target ids', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const response = await startShare(rig, sharers.cookieS, {
      friendIds: [sharers.T1, sharers.T1],
      duration: '15m',
      consent: true,
    });
    expect(response.statusCode).toBe(400);
    expect(errorBody(response).error.message).toBe(PRECISE_ERRORS.duplicate);
  });

  it('requires the consent flag', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const response = await startShare(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '15m',
      consent: false,
    });
    expect(response.statusCode).toBe(400);
    expect(errorBody(response).error.data.code).toBe('BAD_REQUEST');
  });

  for (const direction of ['sharer blocks target', 'target blocks sharer'] as const) {
    it(`rejects a blocked friend (${direction})`, async () => {
      const rig = makeRig();
      const sharers = await makeSharers(rig);
      if (direction === 'sharer blocks target') {
        const blocked = await mutation(rig, sharers.cookieS, 'safety.blocks.add', {
          userId: sharers.T1,
        });
        expect(blocked.statusCode).toBe(200);
      } else {
        const blocked = await mutation(rig, sharers.cookieT1, 'safety.blocks.add', {
          userId: sharers.S,
        });
        expect(blocked.statusCode).toBe(200);
      }

      const response = await startShare(rig, sharers.cookieS, {
        friendIds: [sharers.T1],
        duration: '15m',
        consent: true,
      });
      expectRejected(response);
      expect((await active(rig, sharers.cookieS)).mine).toBeNull();
    });
  }
});

describe('precise.start durations and meal shares', () => {
  for (const [duration, durationMs] of [
    ['15m', PRECISE_SHARE_15M_MS],
    ['1h', PRECISE_SHARE_1H_MS],
    ['8h', PRECISE_SHARE_8H_MS],
  ] as const) {
    it(`ends a ${duration} share exactly ${durationMs} ms after it starts`, async () => {
      const rig = makeRig();
      const sharers = await makeSharers(rig);
      const startedAt = rig.clock.now();
      const started = await startOk(rig, sharers.cookieS, {
        friendIds: [sharers.T1],
        duration,
        consent: true,
      });
      expect(started.endsAt).toBe(startedAt + durationMs);
      const mine = (await active(rig, sharers.cookieS)).mine;
      expect(mine?.duration).toBe(duration);
      expect(mine?.startedAt).toBe(startedAt);
      expect(mine?.endsAt).toBe(startedAt + durationMs);
    });
  }

  it('accepts a joined member while the meal is choosing or decided', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const meetAt = NOW + 30 * 60_000;
    for (const state of ['choosing', 'decided'] as const) {
      const mealId = addMeal(rig.h, { hostId: sharers.N, state, meetAt });
      createMealMember(rig.h.sqlite, mealId, sharers.S, { role: 'member' });
      const startedAt = rig.clock.now();
      const started = await startOk(rig, sharers.cookieS, {
        friendIds: [sharers.T1],
        duration: 'meal',
        mealId,
        consent: true,
      });
      expect(started.endsAt).toBe(meetAt + PRECISE_SHARE_MEAL_MAX_AFTER_MEET_MS);
      const mine = (await active(rig, sharers.cookieS)).mine;
      expect(mine?.duration).toBe('meal');
      expect(mine?.startedAt).toBe(startedAt);
    }
  });

  it('counts the share as ended when the meal is done, expired or cancelled', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const meetAt = NOW + 30 * 60_000;
    const mealId = addMeal(rig.h, { hostId: sharers.S, state: 'choosing', meetAt });
    createMealMember(rig.h.sqlite, mealId, sharers.S, { role: 'host' });

    for (const state of ['done', 'expired', 'cancelled'] as const) {
      setMealState(rig.h, mealId, 'choosing');
      await startOk(rig, sharers.cookieS, {
        friendIds: [sharers.T1],
        duration: 'meal',
        mealId,
        consent: true,
      });
      expect((await active(rig, sharers.cookieS)).mine).not.toBeNull();
      expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(1);

      setMealState(rig.h, mealId, state);
      expect((await active(rig, sharers.cookieS)).mine).toBeNull();
      expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
    }
  });

  it('rejects a meal the sharer is not a joined member of', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const mealId = addMeal(rig.h, {
      hostId: sharers.N,
      state: 'choosing',
      meetAt: NOW + 30 * 60_000,
    });
    createMealMember(rig.h.sqlite, mealId, sharers.N, { role: 'host' });
    const response = await startShare(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: 'meal',
      mealId,
      consent: true,
    });
    expectRejected(response);
  });

  it('rejects an already cancelled meal', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const mealId = addMeal(rig.h, {
      hostId: sharers.S,
      state: 'cancelled',
      meetAt: NOW + 30 * 60_000,
    });
    createMealMember(rig.h.sqlite, mealId, sharers.S, { role: 'host' });
    const response = await startShare(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: 'meal',
      mealId,
      consent: true,
    });
    expectRejected(response);
  });
});

describe('precise visibility', () => {
  it('shows exactly one share to each target, rounded to 4 decimals, and none to others', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1, sharers.T2],
      duration: '1h',
      consent: true,
    });

    const fix = { lat: GATE.lat + 0.00043, lng: GATE.lng - 0.00127 };
    expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);

    const visible = await visibleShare(rig, sharers.cookieT1, sharers.S);
    expect(visible.position).not.toBeNull();
    if (visible.position === null) throw new Error('position missing');
    expect(visible.position.lat).toBe(roundCoord(fix.lat));
    expect(visible.position.lng).toBe(roundCoord(fix.lng));
    expect(visible.position.at).toBe(rig.clock.now());

    expect(sharesFrom(await active(rig, sharers.cookieN), sharers.S)).toHaveLength(0);
    expect(sharesFrom(await active(rig, sharers.cookieZ), sharers.S)).toHaveLength(0);

    const seenByT2 = await visibleShare(rig, sharers.cookieT2, sharers.S);
    expect(seenByT2.position?.lat).toBe(roundCoord(fix.lat));

    const mine = (await active(rig, sharers.cookieS)).mine;
    expect(mine?.targets.map((target) => target.userId).sort()).toEqual(
      [sharers.T1, sharers.T2].sort(),
    );
    expect(new Map(mine?.targets.map((target) => [target.userId, target.displayName]))).toEqual(
      new Map([
        [sharers.T1, '目標一'],
        [sharers.T2, '目標二'],
      ]),
    );
    expect((await active(rig, sharers.cookieT1)).mine).toBeNull();
  });

  it('rounds 200 seeded random fixes and never drifts more than half a decimal', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });

    const rng = mulberry32(0x5eed);
    for (let index = 0; index < 200; index += 1) {
      if (index > 0) rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS);
      const fix = {
        lat: GATE.lat + (rng() - 0.5) * 0.02,
        lng: GATE.lng + (rng() - 0.5) * 0.02,
      };
      expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
      const position = (await visibleShare(rig, sharers.cookieT1, sharers.S)).position;
      if (position === null) throw new Error(`position missing at fix ${index}`);
      expect(position.at).toBe(rig.clock.now());
      expect(position.lat).toBe(roundCoord(fix.lat));
      expect(position.lng).toBe(roundCoord(fix.lng));
      expect(Math.abs(position.lat - fix.lat)).toBeLessThanOrEqual(0.5 / COORD_SCALE + 1e-12);
      expect(Math.abs(position.lng - fix.lng)).toBeLessThanOrEqual(0.5 / COORD_SCALE + 1e-12);
      expect(
        Math.abs(position.lat * COORD_SCALE - Math.round(position.lat * COORD_SCALE)),
      ).toBeLessThanOrEqual(1e-6);
      expect(
        Math.abs(position.lng * COORD_SCALE - Math.round(position.lng * COORD_SCALE)),
      ).toBeLessThanOrEqual(1e-6);
    }
  });
});

describe('precise expiry and stop', () => {
  it('is visible until endsAt - 1 and gone at endsAt for targets and for me', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });
    const endsAt = rig.clock.now() + PRECISE_SHARE_1H_MS;

    expect((await update(rig, sharers.cookieS, GATE)).statusCode).toBe(200);
    rig.clock.advance(endsAt - 1 - rig.clock.now());
    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(1);
    expect((await active(rig, sharers.cookieS)).mine).not.toBeNull();

    rig.clock.advance(1);
    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
    expect((await active(rig, sharers.cookieS)).mine).toBeNull();
  });

  it('stop() ends the share at once and tells every target', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1, sharers.T2],
      duration: '1h',
      consent: true,
    });
    expect((await update(rig, sharers.cookieS, GATE)).statusCode).toBe(200);
    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(1);

    const mark = rig.pushes.length;
    const stopped = await noInputMutation(rig, sharers.cookieS, 'precise.stop');
    expect(stopped.statusCode).toBe(200);

    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
    expect(sharesFrom(await active(rig, sharers.cookieT2), sharers.S)).toHaveLength(0);
    expect((await active(rig, sharers.cookieS)).mine).toBeNull();

    const ended = precisePushes(rig, mark).filter(isEndedPush);
    expect(ended.map((push) => push.userId).sort()).toEqual([sharers.T1, sharers.T2].sort());
    for (const push of ended) {
      expect(push.event).toEqual({ type: 'precise', sharerId: sharers.S, ended: true });
    }

    const afterMark = rig.pushes.length;
    rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS);
    expect((await update(rig, sharers.cookieS, destination(GATE, 90, 100))).statusCode).toBe(200);
    expect(precisePushes(rig, afterMark)).toHaveLength(0);
  });
});

describe('precise push', () => {
  it('pushes each accepted fix to targets only, throttled to one per 10 s', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1, sharers.T2],
      duration: '1h',
      consent: true,
    });

    const fixes = [
      { lat: GATE.lat + 0.001, lng: GATE.lng + 0.001 },
      { lat: GATE.lat + 0.002, lng: GATE.lng + 0.002 },
      { lat: GATE.lat + 0.003, lng: GATE.lng + 0.003 },
    ] as const;
    const ats: number[] = [];
    const mark = rig.pushes.length;
    for (const [index, fix] of fixes.entries()) {
      if (index > 0) rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS);
      ats.push(rig.clock.now());
      expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
      const shown = (await visibleShare(rig, sharers.cookieT1, sharers.S)).position;
      if (shown === null) throw new Error('throttled fix not in active()');
      expect(shown.lat).toBe(roundCoord(fix.lat));
      expect(shown.lng).toBe(roundCoord(fix.lng));
      expect(shown.at).toBe(ats[index]);
    }

    const pushes = precisePushes(rig, mark);
    const byTarget = new Map<string, PreciseEvent[]>();
    for (const push of pushes) {
      const list = byTarget.get(push.userId) ?? [];
      list.push(push.event);
      byTarget.set(push.userId, list);
    }
    expect(Array.from(byTarget.keys()).sort()).toEqual([sharers.T1, sharers.T2].sort());
    expect(byTarget.get(sharers.T1)).toHaveLength(2);
    expect(byTarget.get(sharers.T2)).toHaveLength(2);

    const firstFix = fixes[0];
    const firstAt = ats[0];
    if (firstFix === undefined || firstAt === undefined) throw new Error('fix fixtures missing');
    expect(byTarget.get(sharers.T1)?.[0]).toEqual({
      type: 'precise',
      sharerId: sharers.S,
      lat: roundCoord(firstFix.lat),
      lng: roundCoord(firstFix.lng),
      at: firstAt,
    });
    const lastFix = fixes[2];
    const lastAt = ats[2];
    if (lastFix === undefined || lastAt === undefined) throw new Error('fix fixtures missing');
    expect(byTarget.get(sharers.T1)?.[1]).toEqual({
      type: 'precise',
      sharerId: sharers.S,
      lat: roundCoord(lastFix.lat),
      lng: roundCoord(lastFix.lng),
      at: lastAt,
    });
    const [at0, at1, at2] = ats;
    if (at0 === undefined || at1 === undefined || at2 === undefined) {
      throw new Error('fix times missing');
    }
    expect(at2 - at1).toBe(PRESENCE_UPDATE_MIN_INTERVAL_MS);
    expect(at1 - at0).toBeLessThan(PRECISE_SHARE_PUSH_INTERVAL_MS);
  });
});

describe('D15 night rule', () => {
  it('keeps a precise share running at 23:30 while the friend pin is hidden', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    rig.clock.advance(11 * 60 * 60_000);
    expect(rig.clock.now()).toBe(taipeiTimeAt('2026-12-07', 23 * 60));

    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });
    rig.clock.advance(30 * 60_000);

    const fix = { lat: GATE.lat + 0.004, lng: GATE.lng + 0.004 };
    const mark = rig.pushes.length;
    expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
    expect((await update(rig, sharers.cookieT1, GATE)).statusCode).toBe(200);

    const visible = await visibleShare(rig, sharers.cookieT1, sharers.S);
    expect(visible.position?.lat).toBe(roundCoord(fix.lat));
    expect(visible.position?.at).toBe(rig.clock.now());

    const positionPushes = precisePushes(rig, mark).filter(isPositionPush);
    expect(positionPushes.map((push) => push.userId)).toEqual([sharers.T1]);
    expect(positionPushes[0]?.event.lat).toBe(roundCoord(fix.lat));

    const data = await snapshot(rig, sharers.cookieT1, GATE);
    expect(data.friends.some((friend) => friend.userId === sharers.S)).toBe(false);
  });
});

describe('precise home zone', () => {
  it('hides coordinates 299 m from home and shows them at 301 m', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    setHome(rig.h, sharers.S, GATE);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });

    const inside = destination(GATE, 0, HOME_ZONE_RADIUS_M - 1);
    const markInside = rig.pushes.length;
    expect((await update(rig, sharers.cookieS, inside)).statusCode).toBe(200);
    const hidden = await visibleShare(rig, sharers.cookieT1, sharers.S);
    expect(hidden.position).toBeNull();
    expect(hidden.privacyZone).toBe(true);

    const hiddenPush = precisePushes(rig, markInside).find((push) => push.userId === sharers.T1);
    if (hiddenPush === undefined) throw new Error('no privacy-zone push');
    expect(hiddenPush.event).toEqual({
      type: 'precise',
      sharerId: sharers.S,
      privacyZone: true,
      at: rig.clock.now(),
    });
    expect(hiddenPush.event).not.toHaveProperty('lat');
    expect(hiddenPush.event).not.toHaveProperty('lng');

    rig.clock.advance(PRECISE_SHARE_PUSH_INTERVAL_MS);
    const outside = destination(GATE, 0, HOME_ZONE_RADIUS_M + 1);
    const markOutside = rig.pushes.length;
    expect((await update(rig, sharers.cookieS, outside)).statusCode).toBe(200);
    const shown = await visibleShare(rig, sharers.cookieT1, sharers.S);
    expect(shown.privacyZone).toBe(false);
    expect(shown.position?.lat).toBe(roundCoord(outside.lat));
    expect(shown.position?.lng).toBe(roundCoord(outside.lng));

    const shownPush = precisePushes(rig, markOutside).filter(isPositionPush);
    expect(shownPush.map((push) => push.userId)).toEqual([sharers.T1]);
    expect(shownPush[0]?.event.lat).toBe(roundCoord(outside.lat));
  });
});

describe('precise last point', () => {
  it('keeps the last point (and its original at) 30 minutes after the last fix', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });

    const fix = { lat: GATE.lat + 0.006, lng: GATE.lng - 0.006 };
    expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
    const fixAt = rig.clock.now();

    rig.clock.advance(30 * 60_000);
    const position = (await visibleShare(rig, sharers.cookieT1, sharers.S)).position;
    expect(position?.lat).toBe(roundCoord(fix.lat));
    expect(position?.lng).toBe(roundCoord(fix.lng));
    expect(position?.at).toBe(fixAt);
  });
});

describe('precise versus invisibility', () => {
  it('goInvisible returns the previous mode and stops the share everywhere', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });
    expect((await update(rig, sharers.cookieS, GATE)).statusCode).toBe(200);

    const mark = rig.pushes.length;
    const response = await noInputMutation(rig, sharers.cookieS, 'safety.goInvisible');
    expect(response.statusCode).toBe(200);
    expect(resultData<GoInvisibleOutput>(response).previousMode).toBe('anon');

    expect((await active(rig, sharers.cookieS)).mine).toBeNull();
    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
    const ended = precisePushes(rig, mark).filter(isEndedPush);
    expect(ended.map((push) => push.userId)).toEqual([sharers.T1]);
  });

  it('switching to hidden stops the share, while count or anon keep it running', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });

    for (const mode of ['count', 'anon'] as const) {
      const changed = await mutation(rig, sharers.cookieS, 'me.setVisibility', { mode });
      expect(changed.statusCode).toBe(200);
      expect((await active(rig, sharers.cookieS)).mine).not.toBeNull();
      expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(1);
    }

    const mark = rig.pushes.length;
    const hidden = await mutation(rig, sharers.cookieS, 'me.setVisibility', { mode: 'hidden' });
    expect(hidden.statusCode).toBe(200);
    expect((await active(rig, sharers.cookieS)).mine).toBeNull();
    expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
    expect(
      precisePushes(rig, mark)
        .filter(isEndedPush)
        .map((push) => push.userId),
    ).toEqual([sharers.T1]);
  });
});

describe('precise replaces the active share', () => {
  it('drops only the targets absent from the new list and keeps a single share', async () => {
    const rig = makeRig();
    const sharers = await makeSharers(rig);
    const first = await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1, sharers.T2],
      duration: '15m',
      consent: true,
    });
    expect((await update(rig, sharers.cookieS, GATE)).statusCode).toBe(200);

    const mark = rig.pushes.length;
    const second = await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });
    expect(second.shareId).not.toBe(first.shareId);

    const visible = await visibleShare(rig, sharers.cookieT1, sharers.S);
    expect(visible.endsAt).toBe(second.endsAt);
    expect(sharesFrom(await active(rig, sharers.cookieT2), sharers.S)).toHaveLength(0);
    expect((await active(rig, sharers.cookieS)).mine?.shareId).toBe(second.shareId);

    const ended = precisePushes(rig, mark).filter(isEndedPush);
    expect(ended.map((push) => push.userId)).toEqual([sharers.T2]);
    expect(ended[0]?.event).toEqual({ type: 'precise', sharerId: sharers.S, ended: true });
  });
});

describe('precise after the friendship ends', () => {
  for (const removal of ['friends.remove', 'block'] as const) {
    it(`stops showing and pushing to a target removed by ${removal}`, async () => {
      const rig = makeRig();
      const sharers = await makeSharers(rig);
      await startOk(rig, sharers.cookieS, {
        friendIds: [sharers.T1, sharers.T2],
        duration: '1h',
        consent: true,
      });
      expect((await update(rig, sharers.cookieS, GATE)).statusCode).toBe(200);
      expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(1);

      const removed =
        removal === 'friends.remove'
          ? await mutation(rig, sharers.cookieT1, 'friends.remove', { userId: sharers.S })
          : await mutation(rig, sharers.cookieT1, 'safety.blocks.add', { userId: sharers.S });
      expect(removed.statusCode).toBe(200);

      expect(sharesFrom(await active(rig, sharers.cookieT1), sharers.S)).toHaveLength(0);
      expect(sharesFrom(await active(rig, sharers.cookieT2), sharers.S)).toHaveLength(1);

      const mark = rig.pushes.length;
      rig.clock.advance(PRECISE_SHARE_PUSH_INTERVAL_MS);
      const fix = { lat: GATE.lat + 0.008, lng: GATE.lng + 0.008 };
      expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
      const positionPushes = precisePushes(rig, mark).filter(isPositionPush);
      expect(positionPushes.map((push) => push.userId)).toEqual([sharers.T2]);

      const shown = (await visibleShare(rig, sharers.cookieT2, sharers.S)).position;
      expect(shown?.lat).toBe(roundCoord(fix.lat));
      expect(shown?.at).toBe(rig.clock.now());
    });
  }
});

describe('§3.8-10 precise logs', () => {
  it('never logs coordinates during start, active or presence.update', async () => {
    const rig = makeRig('trace');
    const sharers = await makeSharers(rig);
    await startOk(rig, sharers.cookieS, {
      friendIds: [sharers.T1],
      duration: '1h',
      consent: true,
    });

    const fixes = [
      { lat: 24.957123, lng: 121.240987 },
      { lat: 24.958456, lng: 121.241234 },
      { lat: 24.955678, lng: 121.239876 },
    ];
    for (const [index, fix] of fixes.entries()) {
      if (index > 0) rig.clock.advance(PRESENCE_UPDATE_MIN_INTERVAL_MS);
      expect((await update(rig, sharers.cookieS, fix)).statusCode).toBe(200);
    }
    await active(rig, sharers.cookieT1);
    await new Promise<void>((resolve) => setImmediate(resolve));

    const all = rig.logs.join('\n');
    expect(all).not.toContain('input=');
    for (const fix of fixes) {
      for (let digits = 4; digits <= 8; digits += 1) {
        expect(all).not.toContain(fix.lat.toFixed(digits));
        expect(all).not.toContain(fix.lng.toFixed(digits));
      }
      const latDigits = fix.lat.toFixed(6).split('.')[1] ?? '';
      const lngDigits = fix.lng.toFixed(6).split('.')[1] ?? '';
      expect(all).not.toContain(latDigits);
      expect(all).not.toContain(lngDigits);
    }
  });
});
