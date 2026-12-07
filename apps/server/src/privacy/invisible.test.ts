/**
 * 立刻隱身 and the hidden mode (`rules.md` §3.1, §3.7, §7,
 * `data-and-api.md` §2 `safety`, `me`): goInvisible ends the active intent and
 * every active precise share in one transaction and tells each share target;
 * setVisibility hidden does the same while anon/count leave both alone.
 * Everything runs through `buildApp` + `app.inject`, fixes enter only through
 * `presence.update`, and time comes from the fake clock.
 */
import {
  createFakeClock,
  destination,
  taipeiDay,
  taipeiTimeAt,
  type FakeClock,
  type GoInvisibleOutput,
  type LatLng,
  type MePrivacyOutput,
  type PresenceSnapshotOutput,
  type SetHomeZoneOutput,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow, validRow } from '../db/test-fixtures';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { seedBase } from '../seed/base';
import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { dailyAlias } from './alias';

/** Monday 12:00 Taipei, the frozen weekday noon. */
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
const GATE: LatLng = { lat: 24.957228, lng: 121.240428 };

type Visibility = 'anon' | 'count' | 'hidden';

interface Push {
  userId: string;
  event: ServerEvent;
}

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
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

function makeRig(): Rig {
  const h = createTestDb();
  seedBase(h);
  const clock = createFakeClock(NOW);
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

function addUser(rig: Rig, displayName: string): string {
  const userId = createUserWithProfile(rig.h.sqlite);
  rig.h.sqlite
    .prepare('UPDATE profiles SET display_name = ? WHERE user_id = ?')
    .run(displayName, userId);
  return userId;
}

function setVisibilityRow(rig: Rig, userId: string, visibility: Visibility): void {
  rig.h.sqlite
    .prepare('UPDATE profiles SET visibility = ? WHERE user_id = ?')
    .run(visibility, userId);
}

function addIntent(
  rig: Rig,
  userId: string,
  opts: { endedAt?: number | null; untilAt?: number } = {},
): string {
  const intentId = `intent-${String(Math.random()).slice(2)}`;
  insertRow(rig.h.sqlite, 'intents', {
    ...validRow('intents', { userId, intentId }),
    until_at: opts.untilAt ?? NOW + 60 * 60_000,
    ended_at: opts.endedAt ?? null,
  });
  return intentId;
}

function addShare(
  rig: Rig,
  userId: string,
  opts: { endsAt?: number; stoppedAt?: number | null; targets?: string[] } = {},
): string {
  const shareId = `share-${String(Math.random()).slice(2)}`;
  insertRow(rig.h.sqlite, 'precise_shares', {
    ...validRow('precise_shares', { userId, shareId }),
    ends_at: opts.endsAt ?? NOW + 60 * 60_000,
    stopped_at: opts.stoppedAt ?? null,
  });
  for (const friendId of opts.targets ?? []) {
    insertRow(rig.h.sqlite, 'precise_share_targets', {
      share_id: shareId,
      friend_id: friendId,
      created_at: NOW,
    });
  }
  return shareId;
}

interface ShareRow {
  user_id: string;
  stopped_at: number | null;
}

interface TargetRow {
  share_id: string;
  friend_id: string;
}

interface IntentRow {
  user_id: string;
  ended_at: number | null;
}

function shares(rig: Rig): ShareRow[] {
  return rig.h.sqlite
    .prepare('SELECT user_id, stopped_at FROM precise_shares ORDER BY id')
    .all() as ShareRow[];
}

function shareIdByStop(rig: Rig, stoppedAt: number | null): string[] {
  return (
    rig.h.sqlite
      .prepare('SELECT id FROM precise_shares WHERE stopped_at IS ? ORDER BY id')
      .all(stoppedAt) as { id: string }[]
  ).map((row) => row.id);
}

function intents(rig: Rig): IntentRow[] {
  return rig.h.sqlite
    .prepare('SELECT user_id, ended_at FROM intents ORDER BY id')
    .all() as IntentRow[];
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
    headers: { ...MUTATION_HEADERS, cookie },
    payload: {},
  });
}

function query(
  rig: Rig,
  cookie: string,
  path: string,
  input: unknown,
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'GET',
    url: `/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`,
    headers: { host: HOST, cookie },
  });
}

function dataOf<T>(response: LightMyRequestResponse): T {
  return response.json<{ result: { data: T } }>().result.data;
}

function endedPushes(rig: Rig): Push[] {
  return rig.pushes.filter(
    (push) => push.event.type === 'precise' && 'ended' in push.event && push.event.ended,
  );
}

function endedTargets(rig: Rig): string[] {
  return endedPushes(rig)
    .map((push) => push.userId)
    .sort();
}

describe('goInvisible', () => {
  it('ends the active intent, stops active shares and tells exactly their targets', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const friendA = addUser(rig, '朋友A');
    const friendB = addUser(rig, '朋友B');
    const stranger = addUser(rig, '路人');
    const other = addUser(rig, '別人');
    const cookie = await signIn(rig, me);

    addIntent(rig, me);
    addIntent(rig, me, { endedAt: NOW - 1_000 });

    const activeShare = addShare(rig, me, { targets: [friendA, friendB] });
    const expiredShare = addShare(rig, me, { endsAt: NOW - 1_000, targets: [stranger] });
    const stoppedShare = addShare(rig, me, {
      stoppedAt: NOW - 1_000,
      targets: [stranger],
    });
    addShare(rig, other, { targets: [friendA] });
    addIntent(rig, other);

    const response = await noInputMutation(rig, cookie, 'safety.goInvisible');
    expect(response.statusCode).toBe(200);
    expect(dataOf<GoInvisibleOutput>(response)).toEqual({ previousMode: 'anon' });

    const profile = rig.h.sqlite
      .prepare('SELECT visibility FROM profiles WHERE user_id = ?')
      .get(me) as { visibility: string };
    expect(profile.visibility).toBe('hidden');

    const intentRows = intents(rig);
    expect(intentRows.find((row) => row.ended_at === NOW)).toBeDefined();
    expect(intentRows.filter((row) => row.user_id === other)).toEqual([
      { user_id: other, ended_at: null },
    ]);
    expect(intentRows.filter((row) => row.user_id === me).map((row) => row.ended_at)).toEqual(
      expect.arrayContaining([NOW, NOW - 1_000]),
    );
    expect(intentRows).toHaveLength(3);

    // Active shares from me stop at `now`; expired/stopped/other rows do not move.
    expect(shareIdByStop(rig, NOW)).toContain(activeShare);
    const untouched = shares(rig).filter((row) => row.stopped_at !== NOW);
    expect(untouched.map((row) => row.user_id).sort()).toEqual([me, me, other].sort());
    expect(untouched.map((row) => row.stopped_at)).toContain(null);

    const targetRows = rig.h.sqlite
      .prepare('SELECT share_id, friend_id FROM precise_share_targets')
      .all() as TargetRow[];
    expect(targetRows).toHaveLength(5);
    // Expired and stopped shares keep their target rows; only the active stops.
    expect(
      targetRows.filter((row) => row.share_id === expiredShare || row.share_id === stoppedShare),
    ).toHaveLength(2);

    expect(endedTargets(rig)).toEqual([friendA, friendB].sort());
    for (const push of endedPushes(rig)) {
      expect(push.event).toEqual({ type: 'precise', sharerId: me, ended: true });
    }
  });

  it('is idempotent: already hidden returns hidden and changes nothing', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const friend = addUser(rig, '朋友');
    const cookie = await signIn(rig, me);

    const share = addShare(rig, me, { targets: [friend] });
    expect((await noInputMutation(rig, cookie, 'safety.goInvisible')).statusCode).toBe(200);
    const stoppedAt = NOW;
    expect(shareIdByStop(rig, stoppedAt)).toEqual([share]);

    rig.clock.advance(60_000);
    const mark = rig.pushes.length;
    const again = await noInputMutation(rig, cookie, 'safety.goInvisible');
    expect(dataOf<GoInvisibleOutput>(again)).toEqual({ previousMode: 'hidden' });
    expect(rig.pushes.length).toBe(mark);
    expect(shareIdByStop(rig, stoppedAt)).toEqual([share]);
  });

  it('returns the mode it left behind', async () => {
    for (const mode of ['count', 'hidden'] as const) {
      const rig = makeRig();
      const me = addUser(rig, '我');
      setVisibilityRow(rig, me, mode);
      const cookie = await signIn(rig, me);
      const response = await noInputMutation(rig, cookie, 'safety.goInvisible');
      expect(dataOf<GoInvisibleOutput>(response)).toEqual({ previousMode: mode });
    }
  });
});

describe('me.setVisibility', () => {
  it('hidden carries goInvisible side effects', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const friend = addUser(rig, '朋友');
    const cookie = await signIn(rig, me);

    addIntent(rig, me);
    const share = addShare(rig, me, { targets: [friend] });

    const response = await mutation(rig, cookie, 'me.setVisibility', { mode: 'hidden' });
    expect(dataOf<{ mode: string }>(response)).toEqual({ mode: 'hidden' });
    expect(intents(rig).map((row) => row.ended_at)).toEqual([NOW]);
    expect(shareIdByStop(rig, NOW)).toEqual([share]);
    expect(endedTargets(rig)).toEqual([friend]);
  });

  it('anon and count leave the active intent and share untouched', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const friend = addUser(rig, '朋友');
    const cookie = await signIn(rig, me);

    addIntent(rig, me);
    addShare(rig, me, { targets: [friend] });

    for (const mode of ['anon', 'count'] as const) {
      const response = await mutation(rig, cookie, 'me.setVisibility', { mode });
      expect(dataOf<{ mode: string }>(response)).toEqual({ mode });
    }
    expect(intents(rig).map((row) => row.ended_at)).toEqual([null]);
    expect(shares(rig).map((row) => row.stopped_at)).toEqual([null]);
    expect(endedPushes(rig)).toHaveLength(0);
  });
});

describe('me.setHomeZone', () => {
  it('round trips a zone and clears it', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const cookie = await signIn(rig, me);
    const zone = destination(GATE, 45, 120);

    const set = await mutation(rig, cookie, 'me.setHomeZone', { zone });
    expect(dataOf<SetHomeZoneOutput>(set)).toEqual({ homeZone: zone });
    const saved = rig.h.sqlite
      .prepare('SELECT home_lat, home_lng FROM profiles WHERE user_id = ?')
      .get(me) as { home_lat: number; home_lng: number };
    expect(saved.home_lat).toBeCloseTo(zone.lat, 9);
    expect(saved.home_lng).toBeCloseTo(zone.lng, 9);

    const cleared = await mutation(rig, cookie, 'me.setHomeZone', { zone: null });
    expect(dataOf<SetHomeZoneOutput>(cleared)).toEqual({ homeZone: null });
    expect(
      rig.h.sqlite.prepare('SELECT home_lat, home_lng FROM profiles WHERE user_id = ?').get(me),
    ).toEqual({ home_lat: null, home_lng: null });
  });
});

describe('me.privacy', () => {
  it('returns my mode, today’s alias and home zone', async () => {
    const rig = makeRig();
    const me = addUser(rig, '我');
    const cookie = await signIn(rig, me);
    const zone = destination(GATE, 90, 40);
    await mutation(rig, cookie, 'me.setHomeZone', { zone });

    const response = await query(rig, cookie, 'me.privacy', undefined);
    expect(response.statusCode).toBe(200);
    expect(dataOf<MePrivacyOutput>(response)).toEqual({
      mode: 'anon',
      alias: dailyAlias(me, taipeiDay(NOW), KEYS.alias),
      homeZone: zone,
    });
  });
});

describe('home zone in presence.snapshot', () => {
  it('hides the delayed ghost at 299 m and shows it at 301 m', async () => {
    const rig = makeRig();
    const viewer = addUser(rig, '檢視者');
    const subject = addUser(rig, '匿名');
    const cookieViewer = await signIn(rig, viewer);
    const cookieSubject = await signIn(rig, subject);

    expect(
      (
        await mutation(rig, cookieSubject, 'presence.update', {
          ...GATE,
          accuracy: 12,
          at: NOW,
        })
      ).statusCode,
    ).toBe(200);
    rig.clock.advance(11 * 60_000);

    const bbox = {
      west: GATE.lng - 0.02,
      south: GATE.lat - 0.02,
      east: GATE.lng + 0.02,
      north: GATE.lat + 0.02,
    };
    const snapshot = async (): Promise<PresenceSnapshotOutput> => {
      const response = await query(rig, cookieViewer, 'presence.snapshot', { bbox });
      expect(response.statusCode).toBe(200);
      return dataOf<PresenceSnapshotOutput>(response);
    };

    expect((await snapshot()).ghosts).toHaveLength(1);

    const inside = destination(GATE, 0, 299);
    await mutation(rig, cookieSubject, 'me.setHomeZone', { zone: inside });
    expect((await snapshot()).ghosts).toHaveLength(0);

    const justOutside = destination(GATE, 0, 301);
    await mutation(rig, cookieSubject, 'me.setHomeZone', { zone: justOutside });
    expect((await snapshot()).ghosts).toHaveLength(1);
  });
});
