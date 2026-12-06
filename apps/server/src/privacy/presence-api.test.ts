/**
 * §3 integration acceptance tests through `buildApp` + `app.inject`. Fixes
 * enter only through `POST /api/trpc/presence.update` (never by writing the
 * store), each user's fixes are at least 5 s apart, and time comes from the
 * injected fake clock.
 */
import {
  DAY_MS,
  addDays,
  createFakeClock,
  createIdFactory,
  destination,
  fixedClock,
  haversineM,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  type FakeClock,
  type PresenceSnapshotOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow } from '../db/test-fixtures';
import { seedBase } from '../seed/base';
import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { dailyAlias, ghostIdFor } from './alias';

/** Monday 12:00 Taipei, the tests' frozen weekday noon. */
const NOW = taipeiTimeAt('2026-12-07', 12 * 60);
const HOST = '127.0.0.1:5181';
const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};
const KEYS = deriveAppKeys(DEV_APP_SECRET);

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
  logs: string[];
}

const rigs: Rig[] = [];

afterEach(async () => {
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
  const rig: Rig = { app, h, clock, logs };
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

function queryUrl(path: string, input: unknown): string {
  return `/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`;
}

function bboxAround(point: { lat: number; lng: number }, halfDeg = 0.02) {
  return {
    west: point.lng - halfDeg,
    south: point.lat - halfDeg,
    east: point.lng + halfDeg,
    north: point.lat + halfDeg,
  };
}

async function snapshot(
  rig: Rig,
  cookie: string,
  point: { lat: number; lng: number },
): Promise<PresenceSnapshotOutput> {
  const response = await rig.app.inject({
    method: 'GET',
    url: queryUrl('presence.snapshot', { bbox: bboxAround(point) }),
    headers: { host: HOST, cookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ result: { data: PresenceSnapshotOutput } }>().result.data;
}

function ghostCard(rig: Rig, cookie: string, ghostId: string): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'GET',
    url: queryUrl('people.ghost', { ghostId }),
    headers: { host: HOST, cookie },
  });
}

function setVisibility(h: DbHandle, userId: string, visibility: string): void {
  h.sqlite.prepare('UPDATE profiles SET visibility = ? WHERE user_id = ?').run(visibility, userId);
}

function block(h: DbHandle, blockerId: string, blockedId: string, now: number): void {
  insertRow(h.sqlite, 'blocks', {
    blocker_id: blockerId,
    blocked_id: blockedId,
    created_at: now,
  });
}

function expectNotFound(response: LightMyRequestResponse): void {
  expect(response.statusCode).toBe(404);
  expect(response.body).toContain('NOT_FOUND');
}

describe('presence.snapshot stranger delay and counts', () => {
  it('shows nothing at 9 minutes, then exactly A at 10:01 with nearbyCount 2', async () => {
    const rig = makeRig();
    const viewerD = addUser(rig.h, { displayName: '檢視者D' });
    const subjectA = addUser(rig.h, { displayName: '匿名A' });
    const subjectB = addUser(rig.h, { displayName: '只算B' });
    const subjectC = addUser(rig.h, { displayName: '隱身C' });
    setVisibility(rig.h, subjectB, 'count');
    setVisibility(rig.h, subjectC, 'hidden');

    const cookieD = await signIn(rig, viewerD);
    const cookieA = await signIn(rig, subjectA);
    const cookieB = await signIn(rig, subjectB);
    const cookieC = await signIn(rig, subjectC);

    expect((await update(rig, cookieA, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieB, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieC, GATE)).statusCode).toBe(200);

    rig.clock.advance(9 * 60_000);
    const early = await snapshot(rig, cookieD, GATE);
    expect(early.ghosts).toHaveLength(0);

    rig.clock.advance(61_000);
    expect((await update(rig, cookieD, GATE)).statusCode).toBe(200);
    const later = await snapshot(rig, cookieD, GATE);

    expect(later.ghosts).toHaveLength(1);
    const ghostIdA = ghostIdFor(subjectA, taipeiDay(rig.clock.now()), KEYS.ghost);
    expect(later.ghosts[0]?.ghostId).toBe(ghostIdA);
    expect(later.nearbyCount).toBe(2);

    const text = JSON.stringify(later);
    expect(text).not.toContain(subjectB);
    expect(text).not.toContain(subjectC);
    expect(text).not.toContain(ghostIdFor(subjectB, taipeiDay(rig.clock.now()), KEYS.ghost));
    expect(text).not.toContain(ghostIdFor(subjectC, taipeiDay(rig.clock.now()), KEYS.ghost));
  });
});

describe('§3.8-7 blocked pairs', () => {
  for (const direction of ['viewer blocks subject', 'subject blocks viewer'] as const) {
    it(`hides and uncounts across a block (${direction})`, async () => {
      const rig = makeRig();
      const viewerD = addUser(rig.h, { displayName: '檢視者D' });
      const subjectA = addUser(rig.h, { displayName: '匿名A' });
      const cookieD = await signIn(rig, viewerD);
      const cookieA = await signIn(rig, subjectA);

      expect((await update(rig, cookieA, GATE)).statusCode).toBe(200);
      expect((await update(rig, cookieD, GATE)).statusCode).toBe(200);
      if (direction === 'viewer blocks subject') block(rig.h, viewerD, subjectA, NOW);
      else block(rig.h, subjectA, viewerD, NOW);

      rig.clock.advance(11 * 60_000);
      const data = await snapshot(rig, cookieD, GATE);
      expect(data.ghosts).toHaveLength(0);
      expect(data.nearbyCount).toBe(0);

      expectNotFound(
        await ghostCard(rig, cookieD, ghostIdFor(subjectA, taipeiDay(rig.clock.now()), KEYS.ghost)),
      );
    });
  }
});

describe('§3.8-8 people.ghost', () => {
  it('resolves today’s id, but not yesterday’s, a random id or a count-mode ghost', async () => {
    const rig = makeRig();
    const viewerD = addUser(rig.h, { displayName: '檢視者D' });
    const subjectA = addUser(rig.h, { displayName: '匿名A' });
    const cookieD = await signIn(rig, viewerD);
    const cookieA = await signIn(rig, subjectA);

    expect((await update(rig, cookieA, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    const today = taipeiDay(rig.clock.now());

    const cardResponse = await ghostCard(rig, cookieD, ghostIdFor(subjectA, today, KEYS.ghost));
    expect(cardResponse.statusCode).toBe(200);
    const card = cardResponse.json<{
      result: { data: Record<string, unknown> };
    }>().result.data;
    expect(card.alias).toBe(dailyAlias(subjectA, today, KEYS.alias));
    expect(card).not.toHaveProperty('lat');
    expect(card).not.toHaveProperty('lng');

    expectNotFound(
      await ghostCard(rig, cookieD, ghostIdFor(subjectA, addDays(today, -1), KEYS.ghost)),
    );
    expectNotFound(await ghostCard(rig, cookieD, 'AbCdEfGh_-012345'));

    setVisibility(rig.h, subjectA, 'count');
    expectNotFound(await ghostCard(rig, cookieD, ghostIdFor(subjectA, today, KEYS.ghost)));
  });
});

describe('friend pins', () => {
  it('shows a friend named with accessory from the latest fix, never as a ghost', async () => {
    const rig = makeRig();
    const viewerD = addUser(rig.h, { displayName: '檢視者D' });
    const friendA = addUser(rig.h, { displayName: '朋友A' });
    addFriend(rig.h, viewerD, friendA);
    rig.h.sqlite
      .prepare('UPDATE profiles SET acc = ?, hat = ? WHERE user_id = ?')
      .run('chopsticks', 'ramen', friendA);

    const cookieD = await signIn(rig, viewerD);
    const cookieA = await signIn(rig, friendA);

    expect((await update(rig, cookieD, GATE)).statusCode).toBe(200);
    expect((await update(rig, cookieA, GATE)).statusCode).toBe(200);
    rig.clock.advance(6_000);
    const latestFix = destination(GATE, 90, 1_400);
    expect((await update(rig, cookieA, latestFix)).statusCode).toBe(200);

    rig.clock.advance(54_000);
    const data = await snapshot(rig, cookieD, GATE);

    const pin = data.friends.find((friend) => friend.userId === friendA);
    expect(pin).toBeDefined();
    expect(pin?.displayName).toBe('朋友A');
    expect(pin?.acc).toBe('chopsticks');
    if (pin === undefined) throw new Error('friend pin missing');
    expect(haversineM(pin, latestFix)).toBeLessThanOrEqual(450);

    const ghostIdA = ghostIdFor(friendA, taipeiDay(rig.clock.now()), KEYS.ghost);
    expect(data.ghosts.some((ghost) => ghost.ghostId === ghostIdA)).toBe(false);
  });
});

describe('§3.8-10 presence logs', () => {
  it('never logs coordinates or tRPC input query strings', async () => {
    const rig = makeRig('trace');
    const userId = addUser(rig.h, { displayName: '記錄測試' });
    const cookie = await signIn(rig, userId);

    const fixes = [
      { lat: 24.957123, lng: 121.240987 },
      { lat: 24.958456, lng: 121.241234 },
      { lat: 24.955678, lng: 121.239876 },
    ];
    for (const [index, fix] of fixes.entries()) {
      if (index > 0) rig.clock.advance(5_000);
      expect((await update(rig, cookie, fix)).statusCode).toBe(200);
    }

    const response = await rig.app.inject({
      method: 'GET',
      url: queryUrl('presence.snapshot', {
        bbox: { west: 121.239, south: 24.954, east: 121.243, north: 24.96 },
      }),
      headers: { host: HOST, cookie },
    });
    expect(response.statusCode).toBe(200);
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
