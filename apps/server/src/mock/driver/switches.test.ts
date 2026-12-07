/**
 * §20.4/§20.5 switch acceptance tests: with 示範資料 off a viewer sees zero
 * persona rows on every surface while real users' rows stay, and with
 * `MOCK_WORLD=off` the driver does nothing and every persona row disappears.
 */
import { DAY_MS } from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import {
  createMealMember,
  createMealWithHost,
  insertRow,
  num,
  one,
  str,
} from '../../db/test-fixtures';
import { pairKey } from '../../social/relations';
import {
  NOW,
  addDm,
  addFriend,
  addFriendRequest,
  addIntent,
  addMessage,
  addMessageRequest,
  addUser,
  bootDriver,
  capturePresence,
  deleteJobs,
  dmConversation,
  enterFix,
  errorCode,
  makeDriverApp,
  mutate,
  mutateRaw,
  nextId,
  onboard,
  personaByHandle,
  personas,
  query,
  queryRaw,
  rows,
  seedDriverDb,
  signIn,
  snapshot,
  type DriverRig,
  type PersonaInfo,
} from './driver-rig.fixture';

interface FriendsList {
  items: Array<{ userId: string; displayName: string }>;
}
interface FriendsOverview {
  friendCount: number;
  inviteCount: number;
  requestCount: number;
}
interface FriendSearch {
  user: { userId: string; displayName: string } | null;
}
interface FriendIncoming {
  items: Array<{ from: { userId: string } }>;
}
interface FriendSuggestions {
  items: Array<{ user: { userId: string } }>;
}
interface RequestInbox {
  items: Array<{ body: string }>;
}
interface ConversationsList {
  items: Array<{ id: string; peer: { userId: string } | null }>;
}
interface Badge {
  meals: number;
  requests: number;
  bell: number;
}
interface PreciseActive {
  mine: { targets: Array<{ userId: string; displayName: string }> } | null;
  visible: Array<{ sharerId: string }>;
}
interface Nearby {
  items: Array<{ id: string; name: string; social: string | null }>;
}
interface PlaceDetail {
  id: string;
  name: string;
  social: string | null;
}

let h: DbHandle;
let mockIds: Set<string>;
let ramenId: string;
let amabentoId: string;
const rigs: DriverRig[] = [];

beforeAll(() => {
  h = seedDriverDb();
  mockIds = new Set(personas(h).map((persona) => persona.userId));
  ramenId = str(one(h.sqlite, `SELECT id FROM places WHERE name = '拉麵職人'`)['id']);
  amabentoId = str(one(h.sqlite, `SELECT id FROM places WHERE name = '阿嬤便當'`)['id']);
}, 180_000);

afterAll(() => {
  if (h.sqlite.open) h.close();
});

function newRig(startMs = NOW, opts: { mockWorld?: boolean } = {}): DriverRig {
  const rig = makeDriverApp(h, startMs, opts);
  rigs.push(rig);
  return rig;
}

interface SwitchWorld {
  rig: DriverRig;
  U: string;
  cookie: string;
  R: string;
  Q: string;
  R2: string;
  X: string;
  azhe: PersonaInfo;
  danbing: PersonaInfo;
  zhennai: PersonaInfo;
  realDm: string;
  mockDm: string;
  foreignDm: string;
  realMeal: string;
  mockMeal: string;
}

/**
 * A real viewer U with the starter pack, a real friend R (friendship, DM, an
 * intent, a fix), a real sender Q, a real incoming request R2, a real and a
 * mock co-arrival suggestion, and one mock incoming friend request.
 */
async function makeSwitchWorld(): Promise<SwitchWorld> {
  const rig = newRig();
  const { userId: U, cookie } = await onboard(rig, { displayName: '開關測試者' });

  const R = addUser(h, { displayName: '真實好友' });
  addFriend(h, U, R, NOW - 2 * DAY_MS);
  const realDm = addDm(h, U, R);
  addMessage(h, realDm, R, '晚上吃嗎？', NOW - 60_000);
  addIntent(h, R, { foodKey: 'bento', untilAt: NOW + 2 * 3_600_000, at: NOW - 3_600_000 });
  const rCookie = await signIn(rig, R);
  await enterFix(rig, rCookie);

  const Q = addUser(h, { displayName: '真實寄件人' });
  addMessageRequest(h, { from: Q, to: U, body: '真實的請求', createdAt: NOW - 120_000 });

  const R2 = addUser(h, { displayName: '真實加友' });
  addFriendRequest(h, { from: R2, to: U, createdAt: NOW - 120_000 });

  const X = addUser(h, { displayName: '真實飯友' });
  const realMeal = createMealWithHost(h.sqlite, X, { placeId: ramenId });
  h.sqlite
    .prepare('UPDATE meals SET state = ?, meet_at = ?, is_mock = 0 WHERE id = ?')
    .run('done', NOW - 3_600_000, realMeal.mealId);
  h.sqlite
    .prepare('UPDATE meal_members SET arrived_at = ? WHERE meal_id = ? AND user_id = ?')
    .run(NOW - 3_600_000, realMeal.mealId, X);
  createMealMember(h.sqlite, realMeal.mealId, U, { arrived_at: NOW - 3_500_000 });

  const zhennai = personaByHandle(h, 'zhennai');
  const mockMeal = createMealWithHost(h.sqlite, zhennai.userId, { placeId: ramenId });
  h.sqlite
    .prepare('UPDATE meals SET state = ?, meet_at = ?, is_mock = 1 WHERE id = ?')
    .run('done', NOW - 7_200_000, mockMeal.mealId);
  h.sqlite
    .prepare('UPDATE meal_members SET arrived_at = ? WHERE meal_id = ? AND user_id = ?')
    .run(NOW - 7_200_000, mockMeal.mealId, zhennai.userId);
  createMealMember(h.sqlite, mockMeal.mealId, U, { arrived_at: NOW - 7_100_000 });

  const danbing = personaByHandle(h, 'danbing');
  addFriendRequest(h, { from: danbing.userId, to: U, createdAt: NOW - 120_000 });

  // A visible real open table at 阿嬤便當 that must survive every toggle.
  const tableHost = createMealWithHost(h.sqlite, R, { placeId: amabentoId });
  h.sqlite
    .prepare(
      'UPDATE meals SET state = ?, meet_at = ?, open_to_nearby = 1, is_mock = 0 WHERE id = ?',
    )
    .run('decided', NOW + 3_600_000, tableHost.mealId);

  const xiaomei = personaByHandle(h, 'xiaomei');
  const mockDm = dmConversation(h, U, xiaomei.userId);
  if (mockDm === null) throw new Error('starter pack has no DM with 小美');
  const foreignDm = addDm(h, R, X);

  await bootDriver(rig);
  expect((await enterFix(rig, cookie)).statusCode).toBe(200);

  return {
    rig,
    U,
    cookie,
    R,
    Q,
    R2,
    X,
    azhe: personaByHandle(h, 'azhe'),
    danbing,
    zhennai,
    realDm,
    mockDm,
    foreignDm,
    realMeal: realMeal.mealId,
    mockMeal: mockMeal.mealId,
  };
}

interface Surfaces {
  friends: string[];
  overview: FriendsOverview;
  search: boolean;
  incoming: string[];
  suggestions: string[];
  inbox: string[];
  conversations: string[];
  badge: Badge;
}

async function readSurfaces(world: SwitchWorld): Promise<Surfaces> {
  const { rig, cookie } = world;
  const friends = await query<FriendsList>(rig, cookie, 'friends.list');
  const overview = await query<FriendsOverview>(rig, cookie, 'friends.overview');
  const search = await query<FriendSearch>(rig, cookie, 'friends.search', { q: '@azhe' });
  const incoming = await query<FriendIncoming>(rig, cookie, 'friends.incoming');
  const suggestions = await query<FriendSuggestions>(rig, cookie, 'friends.suggestions');
  const inbox = await query<RequestInbox>(rig, cookie, 'requests.inbox');
  const conversations = await query<ConversationsList>(rig, cookie, 'conversations.list', {});
  const badge = await query<Badge>(rig, cookie, 'conversations.badge');
  return {
    friends: friends.items.map((item) => item.userId),
    overview,
    search: search.user !== null,
    incoming: incoming.items.map((item) => item.from.userId),
    suggestions: suggestions.items.map((item) => item.user.userId),
    inbox: inbox.items.map((item) => item.body),
    conversations: conversations.items.map((item) => item.id),
    badge,
  };
}

function mockConversationIdsOf(h: DbHandle, userId: string): string[] {
  return rows(
    h,
    `SELECT c.id AS id
       FROM conversations c
       LEFT JOIN meals m ON m.id = c.meal_id
       WHERE c.id IN (SELECT conversation_id FROM conversation_members WHERE member_key = 'u:' || ?)
         AND (m.is_mock = 1
              OR c.id IN (
                SELECT cm.conversation_id
                  FROM conversation_members cm
                  JOIN users u ON u.id = substr(cm.member_key, 3)
                 WHERE cm.member_key LIKE 'u:%'
                   AND cm.member_key <> 'u:' || ?
                   AND u.is_mock = 1))`,
    userId,
    userId,
  ).map((row) => str(row['id']));
}

describe('§20.4 示範資料 switch', () => {
  it('hides exactly the persona rows and restores them when turned back on', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie, U, R, R2, X } = world;

    const on = await readSurfaces(world);
    expect(on.friends).toEqual(expect.arrayContaining([R]));
    expect(on.friends.length).toBeGreaterThanOrEqual(5);
    expect(on.friends.some((id) => mockIds.has(id))).toBe(true);
    expect(on.overview.friendCount).toBeGreaterThanOrEqual(5);
    expect(on.overview.requestCount).toBeGreaterThanOrEqual(2);
    expect(on.overview.inviteCount).toBeGreaterThanOrEqual(1);
    expect(on.search).toBe(true);
    expect(on.incoming).toEqual(expect.arrayContaining([R2]));
    expect(on.incoming.some((id) => mockIds.has(id))).toBe(true);
    expect(on.suggestions).toEqual(expect.arrayContaining([X]));
    expect(on.suggestions.some((id) => mockIds.has(id))).toBe(true);
    expect(on.inbox).toEqual(expect.arrayContaining(['真實的請求']));
    expect(on.inbox.some((body) => body.includes('拉麵'))).toBe(true);
    expect(on.conversations).toEqual(expect.arrayContaining([world.realDm]));
    expect(on.conversations.some((id) => mockConversationIdsOf(h, U).includes(id))).toBe(true);
    expect(on.badge.requests).toBe(2);

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });
    const off = await readSurfaces(world);

    expect(off.friends).toEqual([R]);
    expect(off.overview.friendCount).toBe(1);
    expect(off.overview.inviteCount).toBe(0);
    expect(off.overview.requestCount).toBe(1);
    expect(off.search).toBe(false);
    expect(off.incoming).toEqual([R2]);
    expect(off.suggestions).toEqual([X]);
    expect(off.inbox).toEqual(['真實的請求']);
    expect(off.conversations).toEqual([world.realDm]);
    expect(off.badge.requests).toBe(1);

    // A second viewer with 示範資料 on still sees the persona rows.
    const { userId: V, cookie: vCookie } = await onboard(rig, { displayName: '另一位' });
    expect(V).not.toBe(U);
    const vFriends = await query<FriendsList>(rig, vCookie, 'friends.list');
    expect(vFriends.items).toHaveLength(4);
    expect(vFriends.items.some((item) => mockIds.has(item.userId))).toBe(true);

    // Back on: every persona row returns and the real rows never changed.
    await mutate(rig, cookie, 'me.setMockVisible', { on: true });
    expect(await readSurfaces(world)).toEqual(on);
  }, 60_000);

  it('hides persona ghosts, counts and pins but keeps real friends in the snapshot', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie, R } = world;

    const on = await snapshot(rig, cookie);
    expect(on.ghosts.length).toBeGreaterThanOrEqual(1);
    const rPinOn = on.friends.find((pin) => pin.userId === R);
    expect(rPinOn).toBeDefined();
    expect(rPinOn?.intent).not.toBeNull();

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });
    const off = await snapshot(rig, cookie);
    expect(off.ghosts).toHaveLength(0);
    expect(off.nearbyCount).toBe(0);
    expect(off.friends).toHaveLength(1);
    expect(off.friends[0]).toEqual(rPinOn);

    // Another viewer V sees the personas meanwhile.
    const { cookie: vCookie } = await onboard(rig, { displayName: '旁觀者' });
    await enterFix(rig, vCookie);
    const vSnap = await snapshot(rig, vCookie);
    expect(vSnap.ghosts.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('resolves a persona ghost id while on and treats it as unknown while off', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie } = world;

    const on = await snapshot(rig, cookie);
    const ghost = on.ghosts[0];
    if (ghost === undefined) throw new Error('no persona ghost at noon');
    expect(
      (await queryRaw(rig, cookie, 'people.ghost', { ghostId: ghost.ghostId })).statusCode,
    ).toBe(200);

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });
    const hidden = await queryRaw(rig, cookie, 'people.ghost', { ghostId: ghost.ghostId });
    const unknown = await queryRaw(rig, cookie, 'people.ghost', { ghostId: 'AAAAAAAAAAAAAAAA' });
    expect(hidden.statusCode).not.toBe(200);
    expect(errorCode(hidden)).toBe(errorCode(unknown));
  }, 60_000);

  it('refuses precise shares to personas and never lists them while off', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie, U, R, X, azhe } = world;

    // Make 阿哲 an old friend so only the switch can differ.
    const { low, high } = pairKey(U, azhe.userId);
    h.sqlite
      .prepare('UPDATE friendships SET created_at = ? WHERE user_low = ? AND user_high = ?')
      .run(NOW - 2 * DAY_MS, low, high);

    // A share from 阿哲 to U that is running while 示範資料 is on.
    addPreciseShare(h, azhe.userId, U, NOW - 3_600_000, NOW + 3_600_000);

    const shareOn = await mutate<{ shareId: string }>(rig, cookie, 'precise.start', {
      friendIds: [azhe.userId, R],
      duration: '1h',
      consent: true,
    });
    expect(shareOn.shareId).toBeTruthy();

    const activeOn = await query<PreciseActive>(rig, cookie, 'precise.active');
    expect(activeOn.mine?.targets.map((target) => target.userId)).toEqual(
      expect.arrayContaining([azhe.userId, R]),
    );
    expect(activeOn.visible.map((share) => share.sharerId)).toContain(azhe.userId);

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });

    const nonFriend = await mutateRaw(rig, cookie, 'precise.start', {
      friendIds: [X],
      duration: '1h',
      consent: true,
    });
    const persona = await mutateRaw(rig, cookie, 'precise.start', {
      friendIds: [azhe.userId],
      duration: '1h',
      consent: true,
    });
    expect(nonFriend.statusCode).not.toBe(200);
    expect(persona.statusCode).not.toBe(200);
    expect(errorCode(persona)).toBe(errorCode(nonFriend));

    const activeOff = await query<PreciseActive>(rig, cookie, 'precise.active');
    expect(activeOff.mine?.targets.map((target) => target.userId)).toEqual([R]);
    expect(activeOff.visible.map((share) => share.sharerId)).not.toContain(azhe.userId);
  }, 60_000);

  it('hides messages of a mock conversation and keeps the real one', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie, realDm, mockDm, foreignDm } = world;

    expect(
      (await queryRaw(rig, cookie, 'conversations.get', { conversationId: mockDm })).statusCode,
    ).toBe(200);
    const realOn = await query<{ items: unknown[] }>(rig, cookie, 'conversations.messages', {
      conversationId: realDm,
    });

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });

    const mockGet = await queryRaw(rig, cookie, 'conversations.get', { conversationId: mockDm });
    const foreignGet = await queryRaw(rig, cookie, 'conversations.get', {
      conversationId: foreignDm,
    });
    expect(mockGet.statusCode).not.toBe(200);
    expect(errorCode(mockGet)).toBe(errorCode(foreignGet));

    const mockMessages = await queryRaw(rig, cookie, 'conversations.messages', {
      conversationId: mockDm,
    });
    const foreignMessages = await queryRaw(rig, cookie, 'conversations.messages', {
      conversationId: foreignDm,
    });
    expect(mockMessages.statusCode).not.toBe(200);
    expect(errorCode(mockMessages)).toBe(errorCode(foreignMessages));

    // The real DM stays readable in both states, unchanged.
    const realOff = await query<{ items: unknown[] }>(rig, cookie, 'conversations.messages', {
      conversationId: realDm,
    });
    expect(realOff.items).toEqual(realOn.items);
    expect(realOff.items.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('hides mock stall/meal lines on a place but keeps a real meal line', async () => {
    const world = await makeSwitchWorld();
    const { rig, cookie } = world;
    const ramen = one(h.sqlite, 'SELECT lat, lng FROM places WHERE id = ?', ramenId);
    const ramenCenter = { lat: num(ramen['lat']), lng: num(ramen['lng']) };
    const amabento = one(h.sqlite, 'SELECT lat, lng FROM places WHERE id = ?', amabentoId);
    const amabentoCenter = { lat: num(amabento['lat']), lng: num(amabento['lng']) };

    const readPlaces = async () => {
      const nearby = await query<Nearby>(rig, cookie, 'places.nearby', {
        ...ramenCenter,
        radiusM: 200,
        limit: 50,
      });
      const realNearby = await query<Nearby>(rig, cookie, 'places.nearby', {
        ...amabentoCenter,
        radiusM: 200,
        limit: 50,
      });
      const ramenItem = nearby.items.find((item) => item.id === ramenId);
      const detail = await query<PlaceDetail>(rig, cookie, 'places.get', {
        id: ramenId,
        ...ramenCenter,
      });
      const realDetail = await query<PlaceDetail>(rig, cookie, 'places.get', {
        id: amabentoId,
        ...amabentoCenter,
      });
      return {
        nearbyRamen: ramenItem?.social ?? null,
        detailRamen: detail.social,
        nearbyReal: realNearby.items.find((item) => item.id === amabentoId)?.social ?? null,
        detailReal: realDetail.social,
      };
    };

    const on = await readPlaces();
    expect(on.nearbyRamen).not.toBeNull();
    expect(on.detailRamen).not.toBeNull();
    expect(on.nearbyReal).not.toBeNull();

    await mutate(rig, cookie, 'me.setMockVisible', { on: false });
    const off = await readPlaces();
    expect(off.nearbyRamen).toBeNull();
    expect(off.detailRamen).toBeNull();
    expect(off.nearbyReal).toBe(on.nearbyReal);
    expect(off.detailReal).toBe(on.detailReal);
  }, 60_000);
});

describe('§20.4 MOCK_WORLD=off', () => {
  it('leaves the driver inert and hides every persona row', async () => {
    const rig = newRig(NOW, { mockWorld: false });
    deleteJobs(h);
    insertRow(h.sqlite, 'jobs', {
      id: nextId(),
      kind: 'mock.react',
      run_at: NOW - 1_000,
      payload: JSON.stringify({ dedupe: 'pending-before-off' }),
      status: 'pending',
      attempts: 0,
      last_error: null,
      created_at: NOW - 2_000,
    });

    const intentsBefore = rows(h, 'SELECT * FROM intents ORDER BY id');
    rig.app.mockDriver!.start();
    expect(rig.app.mockDriver!.running).toBe(false);

    const cap = capturePresence(rig.clock);
    try {
      for (let step = 0; step < 60; step += 1) {
        rig.clock.advance(1_000);
        await rig.app.mockDriver!.tick();
      }
      expect(cap.fixes).toHaveLength(0);
    } finally {
      cap.restore();
    }

    expect(rows(h, 'SELECT * FROM intents ORDER BY id')).toEqual(intentsBefore);
    const job = one(h.sqlite, `SELECT status FROM jobs WHERE kind = 'mock.react'`);
    expect(str(job['status'])).toBe('pending');

    const { userId: U, cookie } = await onboard(rig, { displayName: '示範資料仍開' });
    h.sqlite.prepare('UPDATE profiles SET mock_visible = 1 WHERE user_id = ?').run(U);
    await enterFix(rig, cookie);

    const friends = await query<FriendsList>(rig, cookie, 'friends.list');
    expect(friends.items).toEqual([]);
    const inbox = await query<RequestInbox>(rig, cookie, 'requests.inbox');
    expect(inbox.items).toEqual([]);
    const conversations = await query<ConversationsList>(rig, cookie, 'conversations.list', {});
    expect(conversations.items).toEqual([]);
    const snap = await snapshot(rig, cookie);
    expect(snap.ghosts).toHaveLength(0);
  }, 60_000);
});

function addPreciseShare(
  h: DbHandle,
  sharer: string,
  target: string,
  startedAt: number,
  endsAt: number,
): string {
  const id = nextId();
  insertRow(h.sqlite, 'precise_shares', {
    id,
    user_id: sharer,
    meal_id: null,
    started_at: startedAt,
    ends_at: endsAt,
    stopped_at: null,
    created_at: startedAt,
  });
  insertRow(h.sqlite, 'precise_share_targets', {
    share_id: id,
    friend_id: target,
    created_at: startedAt,
  });
  return id;
}
