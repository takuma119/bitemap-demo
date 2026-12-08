/**
 * §5 block matrix acceptance tests (`rules.md` §5): a block hides the pair both
 * ways across the map, search, friends, message requests, DMs and precise
 * shares, and the blocked person is never told. Every row runs for both block
 * directions and checks both viewers.
 */
import { DAY_MS, REQUEST_ERRORS } from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addFriend,
  addFriendRequest,
  addMessageRequest,
  addPreciseShare,
  addUser,
  closeRigs,
  createDm,
  enterFix,
  eventsOfType,
  expectTrpcError,
  ghostCard,
  ghostIdOf,
  handleOf,
  makeRig,
  mutateRaw,
  nextId,
  queryRaw,
  readData,
  setIntent,
  signIn,
  snapshot,
  spyPublishes,
  trpcError,
  type Rig,
} from '../social/social-rig.fixture';
import { areFriends } from '../social/relations';

afterEach(closeRigs);

const DIRECTIONS = [
  { label: 'X blocks Y', blocker: 'x', blocked: 'y' },
  { label: 'Y blocks X', blocker: 'y', blocked: 'x' },
] as const;

type Direction = (typeof DIRECTIONS)[number];

interface Pair {
  rig: Rig;
  x: string;
  y: string;
  cookieX: string;
  cookieY: string;
  /** The handles `friends.search` matches exactly. */
  handleX: string;
  handleY: string;
}

async function makePair(): Promise<Pair> {
  const rig = makeRig();
  const x = addUser(rig.h, { displayName: '阿叉', handle: 'handle_x' });
  const y = addUser(rig.h, { displayName: '阿歪', handle: 'handle_y' });
  return {
    rig,
    x,
    y,
    cookieX: await signIn(rig, x),
    cookieY: await signIn(rig, y),
    handleX: handleOf(rig.h, x),
    handleY: handleOf(rig.h, y),
  };
}

interface Sides {
  blockerId: string;
  blockedId: string;
  cookieBlocker: string;
  cookieBlocked: string;
}

function sides(pair: Pair, direction: Direction): Sides {
  return direction.blocker === 'x'
    ? {
        blockerId: pair.x,
        blockedId: pair.y,
        cookieBlocker: pair.cookieX,
        cookieBlocked: pair.cookieY,
      }
    : {
        blockerId: pair.y,
        blockedId: pair.x,
        cookieBlocker: pair.cookieY,
        cookieBlocked: pair.cookieX,
      };
}

/** Blocks through the API, so the test also covers the mutation's own writes. */
async function applyBlock(pair: Pair, direction: Direction): Promise<Sides> {
  const result = sides(pair, direction);
  const response = await mutateRaw(pair.rig, result.cookieBlocker, 'safety.blocks.add', {
    userId: result.blockedId,
  });
  expect(response.statusCode).toBe(200);
  return result;
}

/** Any tRPC error is enough: the feature's code is the implementer's choice. */
function expectRejected(response: LightMyRequestResponse): void {
  expect(response.statusCode).toBeGreaterThanOrEqual(400);
  expect(trpcError(response).code).toBeDefined();
}

async function search(rig: Rig, cookie: string, q: string) {
  return readData<{ user: { userId: string } | null }>(
    await queryRaw(rig, cookie, 'friends.search', { q }),
  );
}

describe.each(DIRECTIONS)('§5 block matrix: $label', (direction) => {
  it('hides and uncounts the stranger ghosts from both viewers', async () => {
    const pair = await makePair();
    const { rig } = pair;
    expect((await enterFix(rig, pair.cookieX, GATE)).statusCode).toBe(200);
    expect((await enterFix(rig, pair.cookieY, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    const beforeX = await snapshot(rig, pair.cookieX, GATE);
    const beforeY = await snapshot(rig, pair.cookieY, GATE);
    expect(beforeX.ghosts.map((ghost) => ghost.ghostId)).toContain(ghostIdOf(rig, pair.y));
    expect(beforeY.ghosts.map((ghost) => ghost.ghostId)).toContain(ghostIdOf(rig, pair.x));
    expect(beforeX.nearbyCount).toBe(1);
    expect(beforeY.nearbyCount).toBe(1);

    await applyBlock(pair, direction);

    const afterX = await snapshot(rig, pair.cookieX, GATE);
    const afterY = await snapshot(rig, pair.cookieY, GATE);
    expect(afterX.ghosts.map((ghost) => ghost.ghostId)).not.toContain(ghostIdOf(rig, pair.y));
    expect(afterY.ghosts.map((ghost) => ghost.ghostId)).not.toContain(ghostIdOf(rig, pair.x));
    expect(afterX.nearbyCount).toBe(beforeX.nearbyCount - 1);
    expect(afterY.nearbyCount).toBe(beforeY.nearbyCount - 1);

    expectTrpcError(await ghostCard(rig, pair.cookieX, ghostIdOf(rig, pair.y)), 'NOT_FOUND');
    expectTrpcError(await ghostCard(rig, pair.cookieY, ghostIdOf(rig, pair.x)), 'NOT_FOUND');
  });

  it('removes friend pins when the pair were friends before the block', async () => {
    const pair = await makePair();
    const { rig } = pair;
    addFriend(rig.h, pair.x, pair.y, NOW - 3 * DAY_MS);
    expect((await enterFix(rig, pair.cookieX, GATE)).statusCode).toBe(200);
    expect((await enterFix(rig, pair.cookieY, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    const beforeX = await snapshot(rig, pair.cookieX, GATE);
    const beforeY = await snapshot(rig, pair.cookieY, GATE);
    expect(beforeX.friends.some((friend) => friend.userId === pair.y)).toBe(true);
    expect(beforeY.friends.some((friend) => friend.userId === pair.x)).toBe(true);

    await applyBlock(pair, direction);

    const afterX = await snapshot(rig, pair.cookieX, GATE);
    const afterY = await snapshot(rig, pair.cookieY, GATE);
    expect(afterX.friends.some((friend) => friend.userId === pair.y)).toBe(false);
    expect(afterY.friends.some((friend) => friend.userId === pair.x)).toBe(false);
    expect(afterX.ghosts).toHaveLength(0);
    expect(afterY.ghosts).toHaveLength(0);
  });

  it('hides the other from friend search both ways', async () => {
    const pair = await makePair();
    expect((await search(pair.rig, pair.cookieX, pair.handleY)).user?.userId).toBe(pair.y);

    await applyBlock(pair, direction);

    expect((await search(pair.rig, pair.cookieX, pair.handleY)).user).toBeNull();
    expect((await search(pair.rig, pair.cookieY, pair.handleX)).user).toBeNull();
  });

  it('removes the friendship, cancels pending requests and rejects new links', async () => {
    const pair = await makePair();
    const { rig } = pair;
    addFriend(rig.h, pair.x, pair.y, NOW - 3 * DAY_MS);
    const qrX = readData<{ token: string }>(await queryRaw(rig, pair.cookieX, 'friends.myQr'));
    const qrY = readData<{ token: string }>(await queryRaw(rig, pair.cookieY, 'friends.myQr'));
    addFriendRequest(rig.h, { from: pair.x, to: pair.y, createdAt: NOW });
    addFriendRequest(rig.h, { from: pair.y, to: pair.x, createdAt: NOW });

    await applyBlock(pair, direction);

    expect(areFriends(rig.h, pair.x, pair.y)).toBe(false);
    const listX = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(rig, pair.cookieX, 'friends.list'),
    );
    const listY = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(rig, pair.cookieY, 'friends.list'),
    );
    expect(listX.items.some((row) => row.userId === pair.y)).toBe(false);
    expect(listY.items.some((row) => row.userId === pair.x)).toBe(false);

    expectRejected(await mutateRaw(rig, pair.cookieX, 'friends.request', { userId: pair.y }));
    expectRejected(await mutateRaw(rig, pair.cookieY, 'friends.request', { userId: pair.x }));
    expectRejected(await mutateRaw(rig, pair.cookieX, 'friends.addByQr', { token: qrY.token }));
    expectRejected(await mutateRaw(rig, pair.cookieY, 'friends.addByQr', { token: qrX.token }));

    const statuses = rig.h.sqlite
      .prepare('SELECT status FROM friend_requests ORDER BY from_user_id')
      .all() as Array<{ status: string }>;
    expect(statuses.map((row) => row.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('drops pending message requests both ways and refuses new ones', async () => {
    const pair = await makePair();
    const { rig } = pair;
    setIntent(rig.h, pair.x, { untilAt: NOW + 2 * 3_600_000, at: NOW });
    setIntent(rig.h, pair.y, { untilAt: NOW + 2 * 3_600_000, at: NOW });
    expect((await enterFix(rig, pair.cookieX, GATE)).statusCode).toBe(200);
    expect((await enterFix(rig, pair.cookieY, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    addMessageRequest(rig.h, { from: pair.x, to: pair.y, createdAt: NOW });
    addMessageRequest(rig.h, { from: pair.y, to: pair.x, createdAt: NOW });

    await applyBlock(pair, direction);

    const inboxX = readData<{ items: unknown[] }>(
      await queryRaw(rig, pair.cookieX, 'requests.inbox'),
    );
    const inboxY = readData<{ items: unknown[] }>(
      await queryRaw(rig, pair.cookieY, 'requests.inbox'),
    );
    expect(inboxX.items).toEqual([]);
    expect(inboxY.items).toEqual([]);

    expectTrpcError(
      await mutateRaw(rig, pair.cookieX, 'requests.send', {
        ghostId: ghostIdOf(rig, pair.y),
        body: '嗨',
      }),
      'NOT_FOUND',
      REQUEST_ERRORS.notFound,
    );
    expectTrpcError(
      await mutateRaw(rig, pair.cookieY, 'requests.send', {
        ghostId: ghostIdOf(rig, pair.x),
        body: '嗨',
      }),
      'NOT_FOUND',
      REQUEST_ERRORS.notFound,
    );
  });

  it('hides the existing DM, rejects sends and refuses a new DM both ways', async () => {
    const pair = await makePair();
    const { rig } = pair;
    addFriend(rig.h, pair.x, pair.y, NOW - 3 * DAY_MS);
    const dm = createDm(rig.h, pair.x, pair.y);
    const before = readData<{ items: Array<{ id: string }> }>(
      await queryRaw(rig, pair.cookieX, 'conversations.list', {}),
    );
    expect(before.items.some((row) => row.id === dm)).toBe(true);

    await applyBlock(pair, direction);

    const afterX = readData<{ items: Array<{ id: string }> }>(
      await queryRaw(rig, pair.cookieX, 'conversations.list', {}),
    );
    const afterY = readData<{ items: Array<{ id: string }> }>(
      await queryRaw(rig, pair.cookieY, 'conversations.list', {}),
    );
    expect(afterX.items.some((row) => row.id === dm)).toBe(false);
    expect(afterY.items.some((row) => row.id === dm)).toBe(false);

    for (const response of [
      await mutateRaw(rig, pair.cookieX, 'conversations.send', {
        conversationId: dm,
        body: '還在嗎',
        clientId: nextId(),
      }),
      await mutateRaw(rig, pair.cookieY, 'conversations.send', {
        conversationId: dm,
        body: '還在嗎',
        clientId: nextId(),
      }),
    ]) {
      expectTrpcError(response, 'FORBIDDEN');
    }
    expectRejected(await mutateRaw(rig, pair.cookieX, 'conversations.openDm', { userId: pair.y }));
    expectRejected(await mutateRaw(rig, pair.cookieY, 'conversations.openDm', { userId: pair.x }));
  });

  it('stops precise sharing after the block', async () => {
    const pair = await makePair();
    const { rig } = pair;
    addFriend(rig.h, pair.x, pair.y, NOW - 3 * DAY_MS);
    addPreciseShare(rig.h, {
      userId: pair.x,
      targetId: pair.y,
      startedAt: NOW - 2 * DAY_MS,
      endsAt: NOW + 3_600_000,
    });

    await applyBlock(pair, direction);

    const active = readData<{ visible: Array<{ sharerId: string }> }>(
      await queryRaw(rig, pair.cookieY, 'precise.active'),
    );
    expect(active.visible.some((row) => row.sharerId === pair.x)).toBe(false);

    const spy = spyPublishes();
    expect((await enterFix(rig, pair.cookieX, GATE)).statusCode).toBe(200);
    expect(eventsOfType(spy, pair.y, 'precise')).toHaveLength(0);

    expectRejected(
      await mutateRaw(rig, pair.cookieX, 'precise.start', {
        friendIds: [pair.y],
        duration: '1h',
        consent: true,
      }),
    );
    expectRejected(
      await mutateRaw(rig, pair.cookieY, 'precise.start', {
        friendIds: [pair.x],
        duration: '1h',
        consent: true,
      }),
    );
  });

  it('does not tell the blocked person and only lists the blocker’s blocks', async () => {
    const pair = await makePair();
    const spy = spyPublishes();
    const result = await applyBlock(pair, direction);

    expect(spy.countFor(result.blockedId)).toBe(0);
    const blockedList = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(pair.rig, result.cookieBlocked, 'safety.blocks.list'),
    );
    expect(blockedList.items).toEqual([]);
    const blockerList = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(pair.rig, result.cookieBlocker, 'safety.blocks.list'),
    );
    expect(blockerList.items.map((row) => row.userId)).toEqual([result.blockedId]);
  });

  it('does not restore the friendship on unblock', async () => {
    const pair = await makePair();
    const { rig } = pair;
    addFriend(rig.h, pair.x, pair.y, NOW - 3 * DAY_MS);
    const result = await applyBlock(pair, direction);

    expect(
      readData<{ ok: true }>(
        await mutateRaw(rig, result.cookieBlocker, 'safety.blocks.remove', {
          userId: result.blockedId,
        }),
      ),
    ).toEqual({ ok: true });

    expect(areFriends(rig.h, pair.x, pair.y)).toBe(false);
    const listX = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(rig, pair.cookieX, 'friends.list'),
    );
    const listY = readData<{ items: Array<{ userId: string }> }>(
      await queryRaw(rig, pair.cookieY, 'friends.list'),
    );
    expect(listX.items.some((row) => row.userId === pair.y)).toBe(false);
    expect(listY.items.some((row) => row.userId === pair.x)).toBe(false);
  });
});

describe('§5 block matrix: features that do not exist yet', () => {
  describe.each(DIRECTIONS)('Phase 4 meals ($label)', (direction) => {
    interface MealValues {
      [column: string]: string | number | null;
    }

    function insertMeal(
      rig: Rig,
      hostId: string,
      overrides: { meetAt?: number; state?: string; openToNearby?: number } = {},
    ): string {
      const id = nextId();
      const values: MealValues = {
        id,
        host_user_id: hostId,
        title: '封鎖測試飯局',
        meet_at: overrides.meetAt ?? NOW + 3_600_000,
        meet_lat: GATE.lat,
        meet_lng: GATE.lng,
        meet_label: '校門口',
        meet_spot_id: null,
        mode: 'swipe',
        place_id: null,
        state: overrides.state ?? 'choosing',
        budget_max: null,
        open_to_nearby: overrides.openToNearby ?? 1,
        approval_required: 0,
        women_only: 0,
        same_school_only: 0,
        capacity: 5,
        deck_round: 1,
        decided_at: null,
        decision_kind: null,
        roulette_seed: null,
        spin_start_at: null,
        done_at: null,
        is_mock: 0,
        updated_at: NOW,
        version: 1,
        created_at: NOW,
      };
      const keys = Object.keys(values);
      rig.h.sqlite
        .prepare(
          `INSERT INTO meals (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${keys
            .map(() => '?')
            .join(', ')})`,
        )
        .run(...keys.map((key) => values[key] ?? null));
      return id;
    }

    function insertMember(rig: Rig, mealId: string, userId: string, role = 'member'): void {
      rig.h.sqlite
        .prepare(
          `INSERT INTO meal_members
             (meal_id, member_key, user_id, guest_id, role, status, joined_at,
              swipe_done_at, eta_min, eta_at, arrived_at, arrival_method, created_at)
           VALUES (?, ?, ?, NULL, ?, 'joined', ?, NULL, NULL, NULL, NULL, NULL, ?)`,
        )
        .run(mealId, `u:${userId}`, userId, role, NOW, NOW);
    }

    function insertChat(rig: Rig, mealId: string, userIds: readonly string[]): void {
      const conversationId = nextId();
      rig.h.sqlite
        .prepare(
          `INSERT INTO conversations (id, kind, meal_id, dm_key, last_message_at, created_at)
           VALUES (?, 'meal', ?, NULL, ?, ?)`,
        )
        .run(conversationId, mealId, NOW, NOW);
      for (const userId of userIds) {
        rig.h.sqlite
          .prepare(
            `INSERT INTO conversation_members
               (conversation_id, member_key, last_read_message_id, muted, joined_at, left_at, created_at)
             VALUES (?, ?, NULL, 0, ?, NULL, ?)`,
          )
          .run(conversationId, `u:${userId}`, NOW, NOW);
      }
    }

    function insertInvite(rig: Rig, mealId: string, fromId: string, toId: string): string {
      const id = nextId();
      rig.h.sqlite
        .prepare(
          `INSERT INTO meal_invites
             (id, meal_id, from_user_id, to_user_id, note, status, responded_at, created_at)
           VALUES (?, ?, ?, ?, NULL, 'pending', NULL, ?)`,
        )
        .run(id, mealId, fromId, toId, NOW);
      return id;
    }

    function ack(rig: Rig, userId: string): void {
      rig.h.sqlite
        .prepare('UPDATE profiles SET table_rules_ack_at = ? WHERE user_id = ?')
        .run(NOW, userId);
    }

    it('skips invites between the pair after the block, both ways', async () => {
      const pair = await makePair();
      const { rig } = pair;
      addFriend(rig.h, pair.x, pair.y, NOW - DAY_MS);
      await applyBlock(pair, direction);

      const xMeal = insertMeal(rig, pair.x);
      insertMember(rig, xMeal, pair.x, 'host');
      insertChat(rig, xMeal, [pair.x]);
      const fromX = readData<{ invited: string[]; skipped: string[] }>(
        await mutateRaw(rig, pair.cookieX, 'meals.invite', {
          id: xMeal,
          userIds: [pair.y],
        }),
      );
      expect(fromX.invited).not.toContain(pair.y);
      expect(fromX.skipped).toContain(pair.y);

      const yMeal = insertMeal(rig, pair.y);
      insertMember(rig, yMeal, pair.y, 'host');
      insertChat(rig, yMeal, [pair.y]);
      const fromY = readData<{ invited: string[]; skipped: string[] }>(
        await mutateRaw(rig, pair.cookieY, 'meals.invite', {
          id: yMeal,
          userIds: [pair.x],
        }),
      );
      expect(fromY.invited).not.toContain(pair.x);
      expect(fromY.skipped).toContain(pair.x);

      const rows = rig.h.sqlite
        .prepare('SELECT to_user_id FROM meal_invites WHERE meal_id IN (?, ?)')
        .all(xMeal, yMeal) as Array<{ to_user_id: string }>;
      expect(rows).toEqual([]);
    });

    it('drops a pending pre-block invite and answers MEAL_INVITE_GONE', async () => {
      const pair = await makePair();
      const { rig } = pair;
      const mealId = insertMeal(rig, pair.x);
      insertMember(rig, mealId, pair.x, 'host');
      insertChat(rig, mealId, [pair.x]);
      const inviteId = insertInvite(rig, mealId, pair.x, pair.y);

      await applyBlock(pair, direction);

      const listed = readData<{ items: Array<{ inviteId: string }> }>(
        await queryRaw(rig, pair.cookieY, 'meals.invitesForMe', {}),
      );
      expect(listed.items.some((item) => item.inviteId === inviteId)).toBe(false);

      const response = await mutateRaw(rig, pair.cookieY, 'meals.respondInvite', {
        inviteId,
        action: 'accept',
      });
      expect(response.statusCode).toBe(404);
      expect(trpcError(response)).toEqual({
        httpStatus: 404,
        code: 'NOT_FOUND',
        message: '這個邀請已經不在了',
      });
    });

    it('hides an open table whose member is blocked and answers like a nonexistent meal', async () => {
      const pair = await makePair();
      const { rig } = pair;
      const sides = await applyBlock(pair, direction);
      ack(rig, sides.blockerId);

      const hostId = addUser(rig.h);
      const mealId = insertMeal(rig, hostId);
      insertMember(rig, mealId, hostId, 'host');
      insertMember(rig, mealId, sides.blockedId);
      insertChat(rig, mealId, [hostId, sides.blockedId]);

      const joinable = readData<{ tables: Array<{ id: string }> }>(
        await queryRaw(rig, sides.cookieBlocker, 'meals.joinable', {
          lat: GATE.lat,
          lng: GATE.lng,
        }),
      );
      expect(joinable.tables.some((table) => table.id === mealId)).toBe(false);

      const missingId = nextId();
      const table = await queryRaw(rig, sides.cookieBlocker, 'meals.table', { id: mealId });
      const missingTable = await queryRaw(rig, sides.cookieBlocker, 'meals.table', {
        id: missingId,
      });
      expect(table.statusCode).toBe(404);
      expect(trpcError(table)).toEqual(trpcError(missingTable));

      const request = await mutateRaw(rig, sides.cookieBlocker, 'meals.requestJoin', {
        id: mealId,
      });
      expect(request.statusCode).toBe(404);
      expect(trpcError(request)).toEqual({
        httpStatus: 404,
        code: 'NOT_FOUND',
        message: '找不到這個飯局',
      });

      const strangerId = addUser(rig.h);
      const strangerCookie = await signIn(rig, strangerId);
      ack(rig, strangerId);
      const strangerMissing = await mutateRaw(rig, strangerCookie, 'meals.requestJoin', {
        id: missingId,
      });
      expect(trpcError(request)).toEqual(trpcError(strangerMissing));
    });
  });
  describe.each(DIRECTIONS)('餐客榜: $label', (direction) => {
    it('excludes blocked pairs from rank.friends for both viewers', async () => {
      const pair = await makePair();
      const { rig } = pair;
      addFriend(rig.h, pair.x, pair.y);
      const s = await applyBlock(pair, direction);

      const blockerRank = readData<{ items: Array<{ userId: string }> }>(
        await queryRaw(rig, s.cookieBlocker, 'rank.friends'),
      );
      const blockedRank = readData<{ items: Array<{ userId: string }> }>(
        await queryRaw(rig, s.cookieBlocked, 'rank.friends'),
      );

      expect(blockerRank.items.some((item) => item.userId === s.blockedId)).toBe(false);
      expect(blockedRank.items.some((item) => item.userId === s.blockerId)).toBe(false);
    });
  });
});
