/**
 * §7 intent acceptance tests through `buildApp` + `app.inject`: the quarter
 * hour grid at every boundary, one active row per user, end/expiry and what
 * strangers and friends may see of an intent.
 */
import {
  DAY_MS,
  INTENT_ERRORS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type FakeClock,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow } from '../../db/test-fixtures';
import { seedBase } from '../../seed/base';

/** Monday 12:00 Taipei, the tests' frozen weekday noon. */
const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const DAY = '2026-12-07';
const HOST = '127.0.0.1:5181';
const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};
const STRANGER_OFFSET_MS = 10 * 60_000 + 5_000;

/** 校門口, the seeded town's first spot. */
const GATE = { lat: 24.957228, lng: 121.240428 };

/** UUIDv7 ids: every user id on the wire must satisfy the shared `id` schema. */
const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x77ee));

function addUser(h: DbHandle, opts: { displayName?: string } = {}): string {
  const userId = IDS.next();
  createUserWithProfile(h.sqlite, { id: userId, created_at: NOW - 2 * DAY_MS });
  h.sqlite
    .prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?')
    .run(opts.displayName ?? '測試使用者', userId);
  return userId;
}

function addFriend(h: DbHandle, a: string, b: string): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: NOW,
  });
}

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
}

const rigs: Rig[] = [];

afterEach(async () => {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
});

function makeRig(): Rig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const app = buildApp({
    db: h,
    clock,
    devAuth: true,
    nodeEnv: 'test',
    cookieSecure: false,
  });
  const rig: Rig = { app, h, clock };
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

function update(
  rig: Rig,
  cookie: string,
  fix: { lat: number; lng: number },
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: '/api/trpc/presence.update',
    headers: { ...MUTATION_HEADERS, cookie },
    payload: { ...fix, accuracy: 12, at: rig.clock.now() },
  });
}

function mutation(
  rig: Rig,
  cookie: string,
  path: string,
  input: Record<string, unknown>,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...MUTATION_HEADERS, cookie },
    payload: input,
  });
}

function query(
  rig: Rig,
  cookie: string,
  path: string,
  input?: unknown,
): Promise<LightMyRequestResponse> {
  const suffix = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  return rig.app.inject({
    method: 'GET',
    url: `/api/trpc/${path}${suffix}`,
    headers: { host: HOST, cookie },
  });
}

interface TrpcData<T> {
  result: { data: T };
}

interface TrpcErrorBody {
  error: { message: string; data: { code: string } };
}

function body<T>(response: LightMyRequestResponse): T {
  return response.json<TrpcData<T>>().result.data;
}

interface MyIntent {
  id: string;
  foodKey: string;
  untilAt: number;
  seats: number;
  audience: string;
  createdAt: number;
}

function upsertInput(
  minute: number,
  opts: { extraMs?: number; audience?: 'nearby' | 'friends'; foodKey?: string } = {},
): Record<string, unknown> {
  return {
    foodKey: opts.foodKey ?? 'ramen',
    untilAt: taipeiTimeAt(DAY, minute) + (opts.extraMs ?? 0),
    seats: 2,
    audience: opts.audience ?? 'nearby',
  };
}

async function upsert(
  rig: Rig,
  cookie: string,
  minute: number,
  opts: { extraMs?: number; audience?: 'nearby' | 'friends'; foodKey?: string } = {},
): Promise<LightMyRequestResponse> {
  return mutation(rig, cookie, 'intents.upsert', upsertInput(minute, opts));
}

async function mine(rig: Rig, cookie: string): Promise<MyIntent | null> {
  const response = await query(rig, cookie, 'intents.mine');
  expect(response.statusCode).toBe(200);
  return body<MyIntent | null>(response);
}

function bboxAround(point: { lat: number; lng: number }, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

async function snapshot(rig: Rig, cookie: string, point: { lat: number; lng: number }) {
  const response = await query(rig, cookie, 'presence.snapshot', { bbox: bboxAround(point) });
  expect(response.statusCode).toBe(200);
  return body<PresenceSnapshotOutput>(response);
}

function setVisibility(h: DbHandle, userId: string, visibility: string): void {
  h.sqlite.prepare('UPDATE profiles SET visibility = ? WHERE user_id = ?').run(visibility, userId);
}

describe('§7 intent until grid through the router', () => {
  it('accepts the first quarter after the lead and rejects 15:00 at 12:00', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    expect((await upsert(rig, cookie, 12 * 60)).statusCode).toBe(400);
    const rejected = await upsert(rig, cookie, 12 * 60);
    expect(rejected.json<TrpcErrorBody>().error.data.code).toBe('BAD_REQUEST');
    expect(rejected.json<TrpcErrorBody>().error.message).toBe(INTENT_ERRORS.untilInvalid);

    expect((await upsert(rig, cookie, 12 * 60 + 15)).statusCode).toBe(200);
  });

  it('rejects 12:15 just after noon and accepts 12:30', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    rig.clock.set(NOW + 1);
    expect((await upsert(rig, cookie, 12 * 60 + 15)).statusCode).toBe(400);
    expect((await upsert(rig, cookie, 12 * 60 + 30)).statusCode).toBe(200);

    rig.clock.set(taipeiTimeAt(DAY, 12 * 60 + 14) + 59_000);
    expect((await upsert(rig, cookie, 12 * 60 + 15)).statusCode).toBe(400);
    expect((await upsert(rig, cookie, 12 * 60 + 30)).statusCode).toBe(200);
  });

  it('takes 22:45 at 22:29:59 but nothing from 22:30:00.001 on', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    rig.clock.set(taipeiTimeAt(DAY, 22 * 60 + 29) + 59_000);
    expect((await upsert(rig, cookie, 22 * 60 + 45)).statusCode).toBe(200);

    rig.clock.set(taipeiTimeAt(DAY, 22 * 60 + 30) + 1);
    const late = await upsert(rig, cookie, 22 * 60 + 45);
    expect(late.statusCode).toBe(400);
    expect(late.json<TrpcErrorBody>().error.message).toBe(INTENT_ERRORS.untilInvalid);

    rig.clock.set(taipeiTimeAt(DAY, 22 * 60 + 45));
    expect((await upsert(rig, cookie, 22 * 60 + 45)).statusCode).toBe(400);
  });

  it('reports the night message through 23:00–07:00 and opens at 07:00', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    rig.clock.set(taipeiTimeAt(DAY, 6 * 60 + 59) + 59_000);
    const night = await upsert(rig, cookie, 7 * 60 + 15);
    expect(night.statusCode).toBe(400);
    expect(night.json<TrpcErrorBody>().error.message).toBe(INTENT_ERRORS.night);

    rig.clock.set(taipeiTimeAt(DAY, 23 * 60));
    expect((await upsert(rig, cookie, 7 * 60 + 15)).statusCode).toBe(400);

    rig.clock.set(taipeiTimeAt(DAY, 7 * 60));
    expect((await upsert(rig, cookie, 7 * 60 + 15)).statusCode).toBe(200);
    expect((await upsert(rig, cookie, 22 * 60 + 45)).statusCode).toBe(200);
  });
});

describe('§7 one active intent per user', () => {
  it('updates the active row in place and keeps the same id', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    const created = body<MyIntent>(await upsert(rig, cookie, 13 * 60, { foodKey: 'ramen' }));
    const updated = body<MyIntent>(
      await upsert(rig, cookie, 14 * 60, { foodKey: 'curry', audience: 'friends' }),
    );

    expect(updated.id).toBe(created.id);
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.foodKey).toBe('curry');
    expect(updated.untilAt).toBe(taipeiTimeAt(DAY, 14 * 60));
    expect(updated.audience).toBe('friends');

    const row = rig.h.sqlite
      .prepare('SELECT COUNT(*) AS c FROM intents WHERE user_id = ? AND ended_at IS NULL')
      .get(userId) as { c: number };
    expect(row.c).toBe(1);
    expect(await mine(rig, cookie)).toMatchObject({ id: created.id, foodKey: 'curry' });
  });

  it('inserts a new row after the previous one expired', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    const created = body<MyIntent>(await upsert(rig, cookie, 13 * 60));
    rig.clock.advance(60 * 60_000);
    const next = body<MyIntent>(await upsert(rig, cookie, 13 * 60 + 15));
    expect(next.id).not.toBe(created.id);

    const rows = rig.h.sqlite
      .prepare('SELECT COUNT(*) AS c FROM intents WHERE user_id = ? AND ended_at IS NULL')
      .get(userId) as { c: number };
    expect(rows.c).toBe(1);
  });
});

describe('§7 end and expiry', () => {
  it('ends the active intent and is idempotent', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    expect((await mutation(rig, cookie, 'intents.end', {})).statusCode).toBe(200);
    await upsert(rig, cookie, 13 * 60);
    expect((await mutation(rig, cookie, 'intents.end', {})).statusCode).toBe(200);
    expect(await mine(rig, cookie)).toBeNull();
    expect((await mutation(rig, cookie, 'intents.end', {})).statusCode).toBe(200);
  });

  it('stays visible until untilAt − 1 ms and is gone at untilAt', async () => {
    const rig = makeRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);

    const untilAt = taipeiTimeAt(DAY, 13 * 60);
    await upsert(rig, cookie, 13 * 60);

    rig.clock.set(untilAt - 1);
    expect(await mine(rig, cookie)).toMatchObject({ untilAt });

    rig.clock.set(untilAt);
    expect(await mine(rig, cookie)).toBeNull();
  });
});

describe('§7 what others see of an intent', () => {
  it('puts a nearby intent on the stranger ghost but never a friends one', async () => {
    const rig = makeRig();
    const viewer = addUser(rig.h);
    const subject = addUser(rig.h, { displayName: '想約飯' });
    const cookieViewer = await signIn(rig, viewer);
    const cookieSubject = await signIn(rig, subject);

    const untilAt = taipeiTimeAt(DAY, 13 * 60);
    await upsert(rig, cookieSubject, 13 * 60, { foodKey: 'ramen', audience: 'nearby' });
    expect((await update(rig, cookieSubject, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieViewer, GATE)).statusCode).toBe(200);

    rig.clock.advance(STRANGER_OFFSET_MS);
    const seen = await snapshot(rig, cookieViewer, GATE);
    expect(seen.ghosts).toHaveLength(1);
    expect(seen.ghosts[0]?.intent).toEqual({ foodKey: 'ramen', untilAt, seats: 2 });

    await upsert(rig, cookieSubject, 13 * 60, { audience: 'friends' });
    const hidden = await snapshot(rig, cookieViewer, GATE);
    expect(hidden.ghosts).toHaveLength(1);
    expect(hidden.ghosts[0]?.intent).toBeNull();
  });

  it('never shows a count-mode subject or its intent to strangers', async () => {
    const rig = makeRig();
    const viewer = addUser(rig.h);
    const subject = addUser(rig.h);
    const cookieViewer = await signIn(rig, viewer);
    const cookieSubject = await signIn(rig, subject);
    setVisibility(rig.h, subject, 'count');

    await upsert(rig, cookieSubject, 13 * 60, { foodKey: 'curry' });
    expect((await update(rig, cookieSubject, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieViewer, GATE)).statusCode).toBe(200);

    rig.clock.advance(STRANGER_OFFSET_MS);
    const seen = await snapshot(rig, cookieViewer, GATE);
    expect(seen.ghosts).toHaveLength(0);
    expect(JSON.stringify(seen)).not.toContain('curry');
  });

  it('carries either audience on a friend pin', async () => {
    const rig = makeRig();
    const viewer = addUser(rig.h);
    const nearbyFriend = addUser(rig.h);
    const friendsFriend = addUser(rig.h);
    addFriend(rig.h, viewer, nearbyFriend);
    addFriend(rig.h, viewer, friendsFriend);
    const cookieViewer = await signIn(rig, viewer);
    const cookieNearby = await signIn(rig, nearbyFriend);
    const cookieFriends = await signIn(rig, friendsFriend);

    await upsert(rig, cookieNearby, 13 * 60, { foodKey: 'ramen', audience: 'nearby' });
    await upsert(rig, cookieFriends, 14 * 60, { foodKey: 'curry', audience: 'friends' });
    expect((await update(rig, cookieNearby, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieFriends, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieViewer, GATE)).statusCode).toBe(200);

    const seen = await snapshot(rig, cookieViewer, GATE);
    const byUser = new Map(seen.friends.map((friend) => [friend.userId, friend]));
    expect(byUser.get(nearbyFriend)?.intent).toEqual({
      foodKey: 'ramen',
      untilAt: taipeiTimeAt(DAY, 13 * 60),
      seats: 2,
      audience: 'nearby',
    });
    expect(byUser.get(friendsFriend)?.intent).toEqual({
      foodKey: 'curry',
      untilAt: taipeiTimeAt(DAY, 14 * 60),
      seats: 2,
      audience: 'friends',
    });
  });
});
