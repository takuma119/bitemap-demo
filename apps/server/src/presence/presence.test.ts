import { PRESENCE_TTL_MS, createFakeClock, type FakeClock } from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp, sanitizeRequestUrl } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { seedBase } from '../seed/base';
import { PresenceStore } from './store';

const NOW = 1_800_000_000_000;
const HOST = '127.0.0.1:5181';
const ORIGIN = 'http://127.0.0.1:5181';
const MUTATION_HEADERS: Record<string, string> = {
  host: HOST,
  origin: ORIGIN,
  'content-type': 'application/json',
};

/** 校門口, the seeded town's first spot. */
const GATE = { lat: 24.957228, lng: 121.240428 };
/** Taipei main station, far outside the 900 m town radius × 2. */
const TAIPEI = { lat: 25.033, lng: 121.5654 };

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

function makeRig(): Rig {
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
      level: 'info',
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

function townId(rig: Rig): string {
  const row = rig.h.sqlite.prepare("SELECT id FROM towns WHERE slug = 'cycu'").get() as
    { id: string } | undefined;
  if (row === undefined) throw new Error('seedBase did not create the town');
  return row.id;
}

describe('presence.update', () => {
  it('stores the fix and reports the nearest town and the in-town flag', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, 'user-near');

    const near = await update(rig, cookie, GATE);
    expect(near.statusCode).toBe(200);
    expect(near.json()).toEqual({
      result: { data: { townId: townId(rig), inTown: true, visit: null } },
    });

    rig.clock.advance(5_000);
    const far = await update(rig, cookie, TAIPEI);
    expect(far.statusCode).toBe(200);
    expect(far.json()).toEqual({ result: { data: { townId: null, inTown: false, visit: null } } });
  });

  it('accepts at most one update per five seconds', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, 'user-rate');

    expect((await update(rig, cookie, GATE)).statusCode).toBe(200);

    rig.clock.advance(4_999);
    const tooSoon = await update(rig, cookie, GATE);
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.json()).toMatchObject({
      error: { data: { code: 'TOO_MANY_REQUESTS' } },
    });

    rig.clock.advance(1);
    expect((await update(rig, cookie, GATE)).statusCode).toBe(200);
  });

  it('never writes the coordinates to the logs', async () => {
    const rig = makeRig();
    const cookie = await signIn(rig, 'user-log');
    const fix = { lat: 24.957123, lng: 121.240987 };

    const response = await update(rig, cookie, fix);
    expect(response.statusCode).toBe(200);
    await new Promise<void>((resolve) => setImmediate(resolve));

    const all = rig.logs.join('\n');
    expect(all).not.toContain('24.957123');
    expect(all).not.toContain('121.240987');
    expect(all.toLowerCase()).not.toContain('"lat"');
    expect(all.toLowerCase()).not.toContain('"lng"');
  });
});

describe('PresenceStore spoof baselines', () => {
  it('has no baseline for an unknown user', () => {
    const store = new PresenceStore({ clock: createFakeClock(NOW) });
    expect(store.getSpoofBaseline('nobody')).toBeNull();
  });

  it('keeps a baseline long after the fix TTL would have expired it', () => {
    const clock = createFakeClock(NOW);
    const store = new PresenceStore({ clock });
    store.record('user-demo', {
      lat: 24.957228,
      lng: 121.240428,
      accuracy: 12,
      heading: null,
      speed: null,
      at: NOW,
      spoofed: true,
    });
    store.setSpoofBaseline('user-demo', { lat: 24.957228, lng: 121.240428, at: NOW });

    clock.advance(PRESENCE_TTL_MS * 4);

    expect(store.getSpoofBaseline('user-demo')).toEqual({
      lat: 24.957228,
      lng: 121.240428,
      at: NOW,
    });
    expect(store.latest('user-demo')).toBeNull();
  });

  it('clears on request and when the user is removed', () => {
    const store = new PresenceStore({ clock: createFakeClock(NOW) });
    store.setSpoofBaseline('a', { lat: 1, lng: 2, at: NOW });
    store.clearSpoofBaseline('a');
    expect(store.getSpoofBaseline('a')).toBeNull();

    store.setSpoofBaseline('b', { lat: 1, lng: 2, at: NOW });
    store.remove('b');
    expect(store.getSpoofBaseline('b')).toBeNull();
  });
});

describe('PresenceStore clear', () => {
  it('forgets every fix and spoof baseline', () => {
    const clock = createFakeClock(NOW);
    const store = new PresenceStore({ clock });
    for (const userId of ['a', 'b']) {
      store.record(userId, {
        lat: 24.957228,
        lng: 121.240428,
        accuracy: 12,
        heading: null,
        speed: null,
        at: NOW,
        spoofed: false,
      });
      store.setSpoofBaseline(userId, { lat: 24.957228, lng: 121.240428, at: NOW });
    }
    expect(store.userIds()).toEqual(['a', 'b']);

    store.clear();

    expect(store.userIds()).toEqual([]);
    expect(store.latest('a')).toBeNull();
    expect(store.getSpoofBaseline('a')).toBeNull();
  });
});

describe('sanitizeRequestUrl', () => {
  it('strips the query string from batched calls that carry coordinates', () => {
    const batched =
      '/api/trpc/me.whoami,places.forMap?batch=1&input=%7B%221%22%3A%7B%22lat%22%3A24.957%2C%22lng%22%3A121.240%7D%7D';
    const sanitized = sanitizeRequestUrl(batched);
    expect(sanitized).toBe('/api/trpc/me.whoami,places.forMap');
    expect(sanitized).not.toContain('lat');
    expect(sanitized).not.toContain('lng');
  });

  it('strips a friend-search phone number from the logged URL', () => {
    const search =
      '/api/trpc/friends.search?batch=1&input=%7B%220%22%3A%7B%22q%22%3A%220912345678%22%7D%7D';
    const sanitized = sanitizeRequestUrl(search);
    expect(sanitized).toBe('/api/trpc/friends.search');
    expect(sanitized).not.toContain('0912345678');
  });

  it('strips the query from both people procedures', () => {
    expect(sanitizeRequestUrl('/api/trpc/people.ghost?input=%7B%7D')).toBe(
      '/api/trpc/people.ghost',
    );
    expect(sanitizeRequestUrl('/api/trpc/friends.list?input=%7B%7D')).toBe(
      '/api/trpc/friends.list?input=%7B%7D',
    );
  });
});
