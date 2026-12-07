/**
 * `friends` router acceptance tests (WP3.5): exact-only phone/handle search,
 * rolling search limits, request lifecycles, blocks, QR tokens, co-arrival
 * suggestions and the list/overview counters.
 */
import {
  DAY_MS,
  FRIEND_ERRORS,
  FRIEND_QR_TTL_MS,
  NEW_FRIEND_DAYS,
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  type FakeClock,
} from '@bitemap/shared';
import type { FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile, insertRow, validRow } from '../../db/test-fixtures';
import { createStarterPack } from '../../mock/starter-pack';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import type { ServerEvent } from '../../realtime/events';
import { DEV_APP_SECRET, deriveAppKeys } from '../../secrets';
import { seedBase } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { FriendSearchLimiter } from '../../social/friend-search-limiter';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = Date.parse('2026-12-07T12:00:00+08:00');
const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;

const handles: DbHandle[] = [];
const fixtureIds = createIdFactory(fixedClock(NOW), mulberry32(0x66726965));
let userSerial = 0;

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

interface Rig {
  h: DbHandle;
  clock: FakeClock;
  hub: EventHub;
  limiter: FriendSearchLimiter;
  caller: (userId: string | null) => ReturnType<typeof appRouter.createCaller>;
}

function makeRig(opts: { mockWorld?: boolean } = {}): Rig {
  const h = createTestDb();
  handles.push(h);
  const clock = createFakeClock(NOW);
  const hub = new EventHub({ clock });
  const limiter = new FriendSearchLimiter({ clock });
  const base: Context = {
    userId: null,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub,
    h,
    presence: new PresenceStore({ clock }),
    friendSearch: limiter,
    clock,
    keys: deriveAppKeys(DEV_APP_SECRET),
    ...(opts.mockWorld === undefined ? {} : { mockWorld: opts.mockWorld }),
  };
  return {
    h,
    clock,
    hub,
    limiter,
    caller: (userId) => appRouter.createCaller({ ...base, userId }),
  };
}

interface AddUserOptions {
  displayName?: string;
  handle?: string;
  phone?: string | null;
  phoneSearchable?: boolean;
  status?: 'active' | 'banned' | 'deleted';
  isMock?: boolean;
}

function addUser(h: DbHandle, opts: AddUserOptions = {}): string {
  userSerial += 1;
  const userId = createUserWithProfile(h.sqlite, {
    id: fixtureIds.next(),
    phone_e164: opts.phone ?? null,
    status: opts.status ?? 'active',
    is_mock: opts.isMock === true ? 1 : 0,
  });
  h.sqlite
    .prepare(
      'UPDATE profiles SET display_name = ?, handle = ?, phone_searchable = ? WHERE user_id = ?',
    )
    .run(
      opts.displayName ?? `使用者${userSerial}`,
      opts.handle ?? `user${String(userSerial).padStart(2, '0')}`,
      opts.phoneSearchable === false ? 0 : 1,
      userId,
    );
  return userId;
}

function addFriend(h: DbHandle, a: string, b: string, createdAt = NOW - 30 * DAY_MS): void {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: createdAt,
  });
}

function addBlock(h: DbHandle, blockerId: string, blockedId: string): void {
  insertRow(h.sqlite, 'blocks', {
    blocker_id: blockerId,
    blocked_id: blockedId,
    created_at: NOW,
  });
}

function addPlace(h: DbHandle, name: string): string {
  const placeId = fixtureIds.next();
  insertRow(h.sqlite, 'places', {
    ...validRow('places', { placeId }),
    id: placeId,
    name,
  });
  return placeId;
}

interface MemberSpec {
  userId: string;
  arrivedAt: number | null;
}

interface MealOptions {
  members: readonly MemberSpec[];
  meetAt?: number;
  state?: 'choosing' | 'decided' | 'done' | 'expired' | 'cancelled';
  placeId?: string | null;
  title?: string;
}

function addMeal(h: DbHandle, opts: MealOptions): string {
  const mealId = fixtureIds.next();
  const meetAt = opts.meetAt ?? NOW;
  const state = opts.state ?? 'done';
  const first = opts.members[0]?.userId;
  if (first === undefined) throw new Error('a meal needs at least one member');
  insertRow(h.sqlite, 'meals', {
    id: mealId,
    host_user_id: first,
    title: opts.title ?? '一起吃飯',
    meet_at: meetAt,
    meet_lat: 24.956,
    meet_lng: 121.24,
    meet_label: '校門口',
    meet_spot_id: null,
    mode: 'fixed',
    place_id: opts.placeId ?? null,
    state,
    budget_max: null,
    open_to_nearby: 0,
    approval_required: 0,
    women_only: 0,
    same_school_only: 0,
    capacity: 5,
    deck_round: 1,
    decided_at: state === 'done' || state === 'decided' ? meetAt : null,
    decision_kind: state === 'done' || state === 'decided' ? 'fixed' : null,
    roulette_seed: null,
    spin_start_at: null,
    done_at: state === 'done' ? meetAt : null,
    is_mock: 0,
    updated_at: meetAt,
    version: 1,
    created_at: meetAt,
  });
  opts.members.forEach((member, index) => {
    insertRow(h.sqlite, 'meal_members', {
      meal_id: mealId,
      member_key: `u:${member.userId}`,
      user_id: member.userId,
      guest_id: null,
      role: index === 0 ? 'host' : 'member',
      status: 'joined',
      joined_at: meetAt,
      swipe_done_at: null,
      eta_min: null,
      eta_at: null,
      arrived_at: member.arrivedAt,
      arrival_method: member.arrivedAt === null ? null : 'gps',
      created_at: meetAt,
    });
  });
  return mealId;
}

function addMealInvite(
  h: DbHandle,
  opts: {
    mealId: string;
    toUserId: string;
    fromUserId: string;
    status?: 'pending' | 'accepted' | 'declined' | 'expired';
  },
): void {
  insertRow(h.sqlite, 'meal_invites', {
    id: fixtureIds.next(),
    meal_id: opts.mealId,
    from_user_id: opts.fromUserId,
    to_user_id: opts.toUserId,
    note: '一起吃',
    status: opts.status ?? 'pending',
    responded_at: null,
    created_at: NOW,
  });
}

function addMessageRequest(
  h: DbHandle,
  opts: { fromUserId: string; toUserId: string; status?: 'pending' | 'accepted' | 'deleted' },
): void {
  insertRow(h.sqlite, 'message_requests', {
    id: fixtureIds.next(),
    from_user_id: opts.fromUserId,
    to_user_id: opts.toUserId,
    intent_id: null,
    body: '嗨',
    status: opts.status ?? 'pending',
    decided_at: null,
    created_at: NOW,
  });
}

async function captureError(promise: Promise<unknown>): Promise<{
  code?: string;
  message?: string;
  cause?: unknown;
}> {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message?: string; cause?: unknown };
  }
  throw new Error('expected the call to reject');
}

async function eventsDuring(
  hub: EventHub,
  userId: string,
  action: () => Promise<unknown>,
): Promise<ServerEvent[]> {
  const controller = new AbortController();
  const stream = hub.subscribeUser(userId, { signal: controller.signal });
  const events: ServerEvent[] = [];
  const pump = (async () => {
    for await (const item of stream) events.push(item.event);
  })();
  await action();
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await pump;
  return events;
}

function friendEvents(events: readonly ServerEvent[]) {
  return events.filter((event) => event.type === 'friend');
}

describe('friends.search', () => {
  it('finds a searchable phone by exact number only', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const target = addUser(rig.h, {
      displayName: '無尾熊',
      handle: 'koala_01',
      phone: '+886912345678',
    });
    const caller = rig.caller(me);

    for (const q of ['0912345678', '912345678', '+886 912 345 678']) {
      const result = await caller.friends.search({ q });
      expect(result.user).toMatchObject({ userId: target, relation: 'none' });
    }
    for (const q of ['091234567', '0912345', '12345678', '91234567', '0912345679']) {
      expect((await caller.friends.search({ q })).user).toBeNull();
    }
  });

  it('returns null for every phone form when the owner is not searchable', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    addUser(rig.h, { phone: '+886912345678', phoneSearchable: false });
    const caller = rig.caller(me);

    for (const q of ['0912345678', '912345678', '+886 912 345 678']) {
      expect((await caller.friends.search({ q })).user).toBeNull();
    }
  });

  it('matches a handle exactly, ignoring one leading @', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const target = addUser(rig.h, { handle: 'koala_01' });
    const caller = rig.caller(me);

    expect((await caller.friends.search({ q: '@Koala_01' })).user).toMatchObject({
      userId: target,
      relation: 'none',
    });
    for (const q of ['koala', 'koala_0', 'oala_01']) {
      expect((await caller.friends.search({ q })).user).toBeNull();
    }
  });
});

describe('friends.search rate limits', () => {
  it('allows the tenth phone search in the hour and rejects the eleventh', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    addUser(rig.h, { phone: '+886912345678' });
    const caller = rig.caller(me);

    for (let i = 0; i < 10; i += 1) {
      expect((await caller.friends.search({ q: '0912345678' })).user).not.toBeNull();
    }
    const error = await captureError(caller.friends.search({ q: '0912345678' }));
    expect(error).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      message: FRIEND_ERRORS.SEARCH_RATE_LIMITED,
    });
    expect((error.cause as { retryAt?: number }).retryAt).toBe(NOW + HOUR_MS);

    rig.clock.advance(HOUR_MS);
    expect((await caller.friends.search({ q: '0912345678' })).user).not.toBeNull();
  });

  it('allows the thirtieth search in ten minutes and rejects the thirty-first', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const caller = rig.caller(me);

    for (let i = 0; i < 30; i += 1) {
      expect((await caller.friends.search({ q: 'nobody' })).user).toBeNull();
    }
    const error = await captureError(caller.friends.search({ q: 'nobody' }));
    expect(error).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      message: FRIEND_ERRORS.SEARCH_RATE_LIMITED,
    });
    expect((error.cause as { retryAt?: number }).retryAt).toBe(NOW + 10 * MINUTE_MS);
  });

  it('counts phone searches toward the general window and keeps users independent', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const other = addUser(rig.h);
    addUser(rig.h, { phone: '+886912345678' });
    const caller = rig.caller(me);

    for (let i = 0; i < 20; i += 1) {
      await caller.friends.search({ q: 'nobody' });
    }
    for (let i = 0; i < 10; i += 1) {
      expect((await caller.friends.search({ q: '0912345678' })).user).not.toBeNull();
    }
    expect((await captureError(caller.friends.search({ q: 'nobody' }))).code).toBe(
      'TOO_MANY_REQUESTS',
    );

    expect((await rig.caller(other).friends.search({ q: 'nobody' })).user).toBeNull();
  });

  it('counts searches that find nobody', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const caller = rig.caller(me);

    for (let i = 0; i < 10; i += 1) {
      expect((await caller.friends.search({ q: '0912345678' })).user).toBeNull();
    }
    expect((await captureError(caller.friends.search({ q: '0912345678' }))).code).toBe(
      'TOO_MANY_REQUESTS',
    );
  });
});

describe('friends.search logging', () => {
  let app: FastifyInstance | undefined;
  let h: DbHandle | undefined;

  afterEach(async () => {
    if (app !== undefined) await app.close();
    if (h !== undefined && h.sqlite.open) h.close();
    app = undefined;
    h = undefined;
  });

  it('never logs the phone number from a GET query', async () => {
    const db = createTestDb();
    h = db;
    const userId = addUser(db, { phone: '+886912345678' });
    const logs: string[] = [];
    app = buildApp({
      db,
      clock: createFakeClock(NOW),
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
    const session = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: {
        host: '127.0.0.1:5181',
        origin: 'http://127.0.0.1:5181',
        'content-type': 'application/json',
      },
      payload: { userId },
    });
    const raw = session.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw : [raw ?? ''])
      .find((value) => value.startsWith('bm_sid='))
      ?.split(';')[0];
    expect(cookie).toBeDefined();

    const input = encodeURIComponent(JSON.stringify({ q: '0912345678' }));
    const response = await app.inject({
      method: 'GET',
      url: `/api/trpc/friends.search?input=${input}`,
      headers: { host: '127.0.0.1:5181', cookie: cookie ?? '' },
    });
    expect(response.statusCode).toBe(200);
    await new Promise<void>((resolve) => setImmediate(resolve));

    const all = logs.join('\n');
    expect(all).not.toContain('912345678');
    expect(all).not.toContain('0912345678');
  });
});

describe('friends requests', () => {
  it('creates a pending request, then accepts into a friendship', async () => {
    const rig = makeRig();
    const a = addUser(rig.h, { displayName: '阿甲' });
    const b = addUser(rig.h, { displayName: '阿乙' });
    const callerA = rig.caller(a);
    const callerB = rig.caller(b);

    const events = await eventsDuring(rig.hub, b, () => callerA.friends.request({ userId: b }));
    expect(friendEvents(events)).toEqual([{ type: 'friend', kind: 'request', userId: a }]);

    const incoming = await callerB.friends.incoming();
    expect(incoming.items).toHaveLength(1);
    expect(incoming.items[0]?.from.userId).toBe(a);
    const requestId = incoming.items[0]!.requestId;

    const acceptEvents = await eventsDuring(rig.hub, a, () =>
      callerB.friends.respond({ requestId, accept: true }),
    );
    expect(friendEvents(acceptEvents)).toEqual([{ type: 'friend', kind: 'accepted', userId: b }]);

    expect((await callerA.friends.list()).items.map((row) => row.userId)).toContain(b);
    expect((await callerB.friends.list()).items.map((row) => row.userId)).toContain(a);
  });

  it('auto-accepts crossed requests', async () => {
    const rig = makeRig();
    const a = addUser(rig.h);
    const b = addUser(rig.h);
    const callerA = rig.caller(a);
    const callerB = rig.caller(b);

    expect(await callerA.friends.request({ userId: b })).toEqual({ status: 'requested' });
    const events = await eventsDuring(rig.hub, a, () => callerB.friends.request({ userId: a }));
    expect(friendEvents(events)).toEqual([{ type: 'friend', kind: 'accepted', userId: b }]);
    expect((await callerA.friends.list()).items.map((row) => row.userId)).toContain(b);
    const rows = rig.h.sqlite
      .prepare('SELECT status FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?')
      .all(a, b) as Array<{ status: string }>;
    expect(rows.every((row) => row.status === 'accepted')).toBe(true);
  });

  it('does not create a second pending request for the same pair', async () => {
    const rig = makeRig();
    const a = addUser(rig.h);
    const b = addUser(rig.h);
    const caller = rig.caller(a);

    expect(await caller.friends.request({ userId: b })).toEqual({ status: 'requested' });
    expect(await caller.friends.request({ userId: b })).toEqual({ status: 'requested' });
    const row = rig.h.sqlite
      .prepare(
        'SELECT COUNT(*) AS n FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?',
      )
      .get(a, b) as { n: number };
    expect(row.n).toBe(1);
  });

  it('declines silently and rejects a stranger', async () => {
    const rig = makeRig();
    const a = addUser(rig.h);
    const b = addUser(rig.h);
    const stranger = addUser(rig.h);
    const callerA = rig.caller(a);
    const callerB = rig.caller(b);

    await callerA.friends.request({ userId: b });
    const requestId = (await callerB.friends.incoming()).items[0]!.requestId;

    const events = await eventsDuring(rig.hub, a, () =>
      callerB.friends.respond({ requestId, accept: false }),
    );
    expect(friendEvents(events)).toEqual([]);
    expect((await callerB.friends.incoming()).items).toHaveLength(0);

    const strangerError = await captureError(
      rig.caller(stranger).friends.respond({ requestId, accept: true }),
    );
    expect(strangerError.code).toBe('NOT_FOUND');
  });
});

describe('friends and blocks', () => {
  it('hides the pair both ways across search, requests, QR and suggestions', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const blockedByMe = addUser(rig.h, { phone: '+886912345678', handle: 'blocked_me' });
    const blockedMe = addUser(rig.h, { phone: '+886913456789', handle: 'blocked_mem' });
    addBlock(rig.h, me, blockedByMe);
    addBlock(rig.h, blockedMe, me);

    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 2 * DAY_MS },
        { userId: blockedByMe, arrivedAt: NOW - 2 * DAY_MS },
        { userId: blockedMe, arrivedAt: NOW - 2 * DAY_MS },
      ],
      meetAt: NOW - 2 * DAY_MS,
    });

    const caller = rig.caller(me);
    expect((await caller.friends.search({ q: '0912345678' })).user).toBeNull();
    expect((await caller.friends.search({ q: '0913456789' })).user).toBeNull();
    expect((await caller.friends.search({ q: 'blocked_me' })).user).toBeNull();
    expect((await caller.friends.search({ q: 'blocked_mem' })).user).toBeNull();
    expect((await captureError(caller.friends.request({ userId: blockedByMe }))).code).toBe(
      'NOT_FOUND',
    );
    expect((await captureError(caller.friends.request({ userId: blockedMe }))).code).toBe(
      'NOT_FOUND',
    );
    expect((await caller.friends.suggestions()).items).toHaveLength(0);

    for (const owner of [blockedByMe, blockedMe]) {
      const { token } = await rig.caller(owner).friends.myQr();
      expect((await captureError(caller.friends.addByQr({ token }))).code).toBe('NOT_FOUND');
    }
  });
});

describe('friends QR', () => {
  it('round-trips a token into a friendship both ways', async () => {
    const rig = makeRig();
    const a = addUser(rig.h, { displayName: '阿甲' });
    const b = addUser(rig.h, { displayName: '阿乙' });

    const qr = await rig.caller(a).friends.myQr();
    expect(qr.expiresAt).toBe(NOW + FRIEND_QR_TTL_MS);
    expect(qr.url).toBe(`/my-qr?add=${qr.token}`);

    expect(await rig.caller(b).friends.addByQr({ token: qr.token })).toMatchObject({
      user: { userId: a },
      status: 'friends',
    });
    expect((await rig.caller(a).friends.list()).items.map((row) => row.userId)).toContain(b);
    expect((await rig.caller(b).friends.list()).items.map((row) => row.userId)).toContain(a);
  });

  it('rejects a tampered payload or signature', async () => {
    const rig = makeRig();
    const a = addUser(rig.h);
    const b = addUser(rig.h);
    const caller = rig.caller(b);
    const { token } = await rig.caller(a).friends.myQr();
    const dot = token.indexOf('.');
    const payload = token.slice(0, dot);
    const signature = token.slice(dot + 1);

    const flip = (value: string): string => {
      const index = Math.floor(value.length / 2);
      const next = value[index] === 'A' ? 'B' : 'A';
      return value.slice(0, index) + next + value.slice(index + 1);
    };
    for (const tampered of [`${flip(payload)}.${signature}`, `${payload}.${flip(signature)}`]) {
      const error = await captureError(caller.friends.addByQr({ token: tampered }));
      expect(error).toMatchObject({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_INVALID });
    }

    const foreignPayload = Buffer.from(
      JSON.stringify({ u: a, e: NOW + FRIEND_QR_TTL_MS, n: 'x' }),
      'utf8',
    ).toString('base64url');
    const foreignSignature = createHmac('sha256', deriveAppKeys('a different secret').friendQr)
      .update(foreignPayload)
      .digest('base64url');
    const error = await captureError(
      caller.friends.addByQr({ token: `${foreignPayload}.${foreignSignature}` }),
    );
    expect(error).toMatchObject({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_INVALID });
  });

  it('expires at the token deadline and rejects my own token', async () => {
    const rig = makeRig();
    const a = addUser(rig.h);
    const b = addUser(rig.h);
    const { token, expiresAt } = await rig.caller(a).friends.myQr();

    const selfError = await captureError(rig.caller(a).friends.addByQr({ token }));
    expect(selfError).toMatchObject({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_SELF });

    rig.clock.set(expiresAt - 1);
    expect((await rig.caller(b).friends.addByQr({ token })).status).toBe('friends');

    rig.clock.set(expiresAt);
    const expired = await captureError(rig.caller(b).friends.addByQr({ token }));
    expect(expired).toMatchObject({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_EXPIRED });
  });
});

describe('friends suggestions', () => {
  it('suggests co-arrivers of done meals in the last seven days', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const recent = addUser(rig.h, { displayName: '最近' });
    const old = addUser(rig.h, { displayName: '很久' });
    const placeId = addPlace(rig.h, '拉麵職人');

    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 6 * DAY_MS },
        { userId: recent, arrivedAt: NOW - 6 * DAY_MS },
      ],
      meetAt: NOW - 6 * DAY_MS,
      placeId,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 8 * DAY_MS },
        { userId: old, arrivedAt: NOW - 8 * DAY_MS },
      ],
      meetAt: NOW - 8 * DAY_MS,
      placeId,
    });

    const items = (await rig.caller(me).friends.suggestions()).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      user: { userId: recent },
      placeName: '拉麵職人',
      at: NOW - 6 * DAY_MS,
    });
  });

  it('skips absent members, non-done meals, friends and pending requests', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const absent = addUser(rig.h);
    const undecided = addUser(rig.h);
    const friend = addUser(rig.h);
    const outgoing = addUser(rig.h);
    const incoming = addUser(rig.h);
    addFriend(rig.h, me, friend);

    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 2 * DAY_MS },
        { userId: absent, arrivedAt: null },
      ],
      meetAt: NOW - 2 * DAY_MS,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 2 * DAY_MS },
        { userId: undecided, arrivedAt: NOW - 2 * DAY_MS },
      ],
      meetAt: NOW - 2 * DAY_MS,
      state: 'choosing',
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 2 * DAY_MS },
        { userId: friend, arrivedAt: NOW - 2 * DAY_MS },
      ],
      meetAt: NOW - 2 * DAY_MS,
    });
    for (const peer of [outgoing, incoming]) {
      addMeal(rig.h, {
        members: [
          { userId: me, arrivedAt: NOW - 2 * DAY_MS },
          { userId: peer, arrivedAt: NOW - 2 * DAY_MS },
        ],
        meetAt: NOW - 2 * DAY_MS,
      });
    }
    insertRow(rig.h.sqlite, 'friend_requests', {
      ...validRow('friend_requests', { userId: me, otherUserId: outgoing }),
      id: fixtureIds.next(),
      from_user_id: me,
      to_user_id: outgoing,
      status: 'pending',
    });
    insertRow(rig.h.sqlite, 'friend_requests', {
      ...validRow('friend_requests', { userId: incoming, otherUserId: me }),
      id: fixtureIds.next(),
      from_user_id: incoming,
      to_user_id: me,
      status: 'pending',
    });

    expect((await rig.caller(me).friends.suggestions()).items).toHaveLength(0);
  });

  it('returns at most five cards, newest first', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const peers = Array.from({ length: 6 }, () => addUser(rig.h));
    peers.forEach((peer, index) => {
      const at = NOW - (index + 1) * DAY_MS;
      addMeal(rig.h, {
        members: [
          { userId: me, arrivedAt: at },
          { userId: peer, arrivedAt: at },
        ],
        meetAt: at,
      });
    });

    const items = (await rig.caller(me).friends.suggestions()).items;
    expect(items.map((item) => item.user.userId)).toEqual(peers.slice(0, 5));
  });
});

describe('friends list and overview', () => {
  it('counts only done meals where both arrived, and marks new connections', async () => {
    const rig = makeRig();
    const me = addUser(rig.h, { displayName: '我' });
    const friend = addUser(rig.h, { displayName: '阿甲' });
    const boundary = addUser(rig.h, { displayName: '阿乙' });
    const fresh = addUser(rig.h, { displayName: '阿丙' });
    addFriend(rig.h, me, friend, NOW - 30 * DAY_MS);
    addFriend(rig.h, me, boundary, NOW - NEW_FRIEND_DAYS * DAY_MS);
    addFriend(rig.h, me, fresh, NOW - NEW_FRIEND_DAYS * DAY_MS + 1);

    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 2 * DAY_MS },
        { userId: friend, arrivedAt: NOW - 2 * DAY_MS },
      ],
      meetAt: NOW - 2 * DAY_MS,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 3 * DAY_MS },
        { userId: friend, arrivedAt: NOW - 3 * DAY_MS },
      ],
      meetAt: NOW - 3 * DAY_MS,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 4 * DAY_MS },
        { userId: friend, arrivedAt: null },
      ],
      meetAt: NOW - 4 * DAY_MS,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: null },
        { userId: friend, arrivedAt: NOW - 5 * DAY_MS },
      ],
      meetAt: NOW - 5 * DAY_MS,
    });
    addMeal(rig.h, {
      members: [
        { userId: me, arrivedAt: NOW - 1 * DAY_MS },
        { userId: friend, arrivedAt: NOW - 1 * DAY_MS },
      ],
      meetAt: NOW - 1 * DAY_MS,
      state: 'decided',
    });

    const items = (await rig.caller(me).friends.list()).items;
    const byId = new Map(items.map((row) => [row.userId, row]));
    expect(byId.get(friend)?.ateTogether).toBe(2);
    expect(byId.get(friend)?.newConnection).toBe(false);
    expect(byId.get(friend)?.since).toBe(NOW - 30 * DAY_MS);
    expect(byId.get(boundary)?.newConnection).toBe(false);
    expect(byId.get(fresh)?.newConnection).toBe(true);
  });

  it('counts pending invites and message requests in overview', async () => {
    const rig = makeRig();
    const me = addUser(rig.h);
    const host = addUser(rig.h);
    const sender = addUser(rig.h);
    addFriend(rig.h, me, host, NOW - 20 * DAY_MS);

    const future = addMeal(rig.h, {
      members: [{ userId: me, arrivedAt: null }],
      meetAt: NOW + DAY_MS,
      state: 'choosing',
    });
    const cancelled = addMeal(rig.h, {
      members: [{ userId: me, arrivedAt: null }],
      meetAt: NOW + DAY_MS,
      state: 'cancelled',
    });
    const past = addMeal(rig.h, {
      members: [{ userId: me, arrivedAt: null }],
      meetAt: NOW - DAY_MS,
    });
    addMealInvite(rig.h, { mealId: future, toUserId: me, fromUserId: host });
    addMealInvite(rig.h, { mealId: cancelled, toUserId: me, fromUserId: host });
    addMealInvite(rig.h, { mealId: past, toUserId: me, fromUserId: host });
    addMessageRequest(rig.h, { fromUserId: sender, toUserId: me });
    addMessageRequest(rig.h, { fromUserId: sender, toUserId: me, status: 'deleted' });

    expect(await rig.caller(me).friends.overview()).toEqual({
      friendCount: 1,
      inviteCount: 1,
      requestCount: 1,
    });
  });

  it('lists starter-pack mock friends until 示範資料 is turned off', async () => {
    const rig = makeRig();
    seedBase(rig.h);
    seedMock(rig.h, { now: NOW, seed: MOCK_SEED });
    const me = addUser(rig.h);
    expect(createStarterPack(rig.h, me, rig.clock)).toEqual({ created: true });

    const listed = (await rig.caller(me).friends.list()).items;
    expect(listed).toHaveLength(4);
    expect((await rig.caller(me).friends.overview()).friendCount).toBe(4);

    rig.h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(me);
    expect((await rig.caller(me).friends.list()).items).toHaveLength(0);
    expect((await rig.caller(me).friends.overview()).friendCount).toBe(0);
  });
});
