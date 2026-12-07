/**
 * Retention of precise fixes (`rules.md` §3.7): the last raw fix of a sharer
 * lives in memory only while one of their shares is active. Stopping,
 * expiring, going hidden or deleting the account must drop it. Everything runs
 * through `buildApp` + `app.inject`, fixes enter only through `presence.update`
 * and time comes from the fake clock.
 */
import {
  DAY_MS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type FakeClock,
  type LatLng,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow } from '../db/test-fixtures';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { seedBase } from '../seed/base';
import { hasRememberedPreciseFix } from './precise';

/** Monday 12:00 Taipei, the frozen weekday noon. */
const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const HOST = '127.0.0.1:5181';
const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};

/** 校門口, the seeded town's first spot. */
const GATE: LatLng = { lat: 24.957228, lng: 121.240428 };

/** Friendships normally established 25 h ago. */
const FRIEND_SINCE = NOW - 25 * 60 * 60_000;

/** UUIDv7 ids: every user id on the wire must satisfy the `id` schema. */
const IDS = createIdFactory(fixedClock(NOW), mulberry32(0x50eef1ce));

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  pushes: { userId: string; event: ServerEvent }[];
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

function makeRig(): Rig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
  const pushes: { userId: string; event: ServerEvent }[] = [];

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
    logger: { level: 'silent' },
  });
  const rig: Rig = { app, h, clock, pushes };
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

function addUser(rig: Rig): string {
  const userId = IDS.next();
  createUserWithProfile(rig.h.sqlite, { id: userId, created_at: NOW - 2 * DAY_MS });
  return userId;
}

function addFriend(rig: Rig, a: string, b: string): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(rig.h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: FRIEND_SINCE,
  });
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
    headers: { host: HOST, origin: ORIGIN, cookie },
  });
}

function active(rig: Rig, cookie: string): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'GET',
    url: '/api/trpc/precise.active',
    headers: { host: HOST, cookie },
  });
}

/** A sharer with one eligible friend and a running 1 h share. */
async function startSharing(
  rig: Rig,
  duration: '15m' | '1h' | '8h' = '1h',
): Promise<{ sharer: string; friend: string; cookie: string }> {
  const sharer = addUser(rig);
  const friend = addUser(rig);
  addFriend(rig, sharer, friend);
  const cookie = await signIn(rig, sharer);
  const started = await mutation(rig, cookie, 'precise.start', {
    friendIds: [friend],
    duration,
    consent: true,
  });
  expect(started.statusCode).toBe(200);
  return { sharer, friend, cookie };
}

/** Sends one fix through `presence.update`; the sharer's share must be running. */
async function sendFix(rig: Rig, cookie: string): Promise<void> {
  const response = await mutation(rig, cookie, 'presence.update', {
    ...GATE,
    accuracy: 12,
    at: rig.clock.now(),
  });
  expect(response.statusCode).toBe(200);
}

describe('remembered precise fixes', () => {
  it('remembers a fix while a share is active', async () => {
    const rig = makeRig();
    const { sharer, cookie } = await startSharing(rig);
    expect(hasRememberedPreciseFix(sharer)).toBe(false);

    await sendFix(rig, cookie);
    expect(hasRememberedPreciseFix(sharer)).toBe(true);
  });

  it('forgets the fix when precise.stop ends the share', async () => {
    const rig = makeRig();
    const { sharer, cookie } = await startSharing(rig);
    await sendFix(rig, cookie);
    expect(hasRememberedPreciseFix(sharer)).toBe(true);

    expect((await noInputMutation(rig, cookie, 'precise.stop')).statusCode).toBe(200);
    expect(hasRememberedPreciseFix(sharer)).toBe(false);
  });

  it('forgets the fix when safety.goInvisible ends the share', async () => {
    const rig = makeRig();
    const { sharer, cookie } = await startSharing(rig);
    await sendFix(rig, cookie);
    expect(hasRememberedPreciseFix(sharer)).toBe(true);

    expect((await noInputMutation(rig, cookie, 'safety.goInvisible')).statusCode).toBe(200);
    expect(hasRememberedPreciseFix(sharer)).toBe(false);
  });

  it('forgets the fix when the share expires and the next update arrives', async () => {
    const rig = makeRig();
    const { sharer, cookie } = await startSharing(rig);
    await sendFix(rig, cookie);

    rig.clock.advance(60 * 60_000);
    expect(hasRememberedPreciseFix(sharer)).toBe(true);

    await sendFix(rig, cookie);
    expect(hasRememberedPreciseFix(sharer)).toBe(false);
  });

  it('forgets the fix when the sharer asks precise.active after expiry', async () => {
    const rig = makeRig();
    const { sharer, cookie } = await startSharing(rig);
    await sendFix(rig, cookie);

    rig.clock.advance(60 * 60_000);
    const response = await active(rig, cookie);
    expect(response.statusCode).toBe(200);
    expect(response.json<{ result: { data: { mine: unknown } } }>().result.data.mine).toBeNull();
    expect(hasRememberedPreciseFix(sharer)).toBe(false);
  });
});
