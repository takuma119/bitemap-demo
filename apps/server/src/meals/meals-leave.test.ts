/**
 * §8.1/§8.9 leave and cancel acceptance tests: the leave line, host hand-off
 * via `afterLeave`, cancelling the last signed-in member, leave-triggered
 * decisions, re-join clearing swipes, and cancel in every state.
 */
import {
  MEAL_ERRORS,
  MEAL_EXPIRE_AFTER_MEET_MS,
  afterLeave,
  decide,
  type DecideCandidate,
  type MealMemberRule,
} from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { nodeHmacSha256 } from './hmac';
import {
  GATE,
  NOW,
  addFriend,
  addPlaceNear,
  addUser,
  call,
  closeMealRigs,
  createMeal,
  data,
  errorOf,
  getDeck,
  getMeal,
  inviteAndAccept,
  joinAsGuest,
  makeMealRig,
  signIn,
  swipeEveryCard,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

const SECRET = deriveAppKeys(DEV_APP_SECRET).roulette.toString('hex');

function expectMealError(
  response: LightMyRequestResponse,
  code: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN',
  httpStatus: number,
  message: string,
): void {
  expect(response.statusCode).toBe(httpStatus);
  expect(errorOf(response)).toEqual({ code, message, httpStatus });
}

function seedDessert(rig: MealRig, n: number): void {
  for (let index = 0; index < n; index += 1) {
    addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 40 + index * 40, category: 'dessert' });
  }
}

function memberRules(rig: MealRig, mealId: string): MealMemberRule[] {
  const rows = rig.h.sqlite
    .prepare(
      `SELECT member_key AS key, user_id AS userId, role, status,
              joined_at AS joinedAt, swipe_done_at AS done
         FROM meal_members WHERE meal_id = ? ORDER BY member_key`,
    )
    .all(mealId) as Array<{
    key: string;
    userId: string | null;
    role: MealMemberRule['role'];
    status: MealMemberRule['status'];
    joinedAt: number;
    done: number | null;
  }>;
  return rows.map((row) => ({
    key: row.key,
    userId: row.userId,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt,
    finished: row.done !== null,
  }));
}

function systemMessages(rig: MealRig, conversationId: string): string[] {
  return (
    rig.h.sqlite
      .prepare(
        `SELECT body FROM messages WHERE conversation_id = ? AND kind = 'system'
          ORDER BY rowid`,
      )
      .all(conversationId) as Array<{ body: string }>
  ).map((row) => row.body);
}

function inviteStatus(rig: MealRig, mealId: string, userId: string): string | undefined {
  const row = rig.h.sqlite
    .prepare('SELECT status FROM meal_invites WHERE meal_id = ? AND to_user_id = ?')
    .get(mealId, userId) as { status: string } | undefined;
  return row?.status;
}

function storedCandidates(rig: MealRig, mealId: string): DecideCandidate[] {
  return rig.h.sqlite
    .prepare(
      `SELECT place_id AS placeId, position, score FROM meal_candidates
        WHERE meal_id = ? AND deck_round = 1 ORDER BY position`,
    )
    .all(mealId) as DecideCandidate[];
}

function decisionOracle(rig: MealRig, mealId: string, decidedAt: number) {
  const members = memberRules(rig, mealId)
    .filter((member) => member.status === 'joined')
    .map((member) => ({ key: member.key, finished: member.finished }));
  const swipes = (
    rig.h.sqlite
      .prepare(
        `SELECT member_key AS memberKey, place_id AS placeId, liked FROM meal_swipes
          WHERE meal_id = ? AND deck_round = 1 ORDER BY member_key, place_id`,
      )
      .all(mealId) as Array<{ memberKey: string; placeId: string; liked: number }>
  ).map((row) => ({ memberKey: row.memberKey, placeId: row.placeId, liked: row.liked === 1 }));
  return decide(
    {
      members,
      candidates: storedCandidates(rig, mealId),
      swipes,
      trigger: 'all_finished',
      mealId,
      decidedAt,
      round: 1,
      secret: SECRET,
    },
    nodeHmacSha256,
  );
}

describe('meals.leave', () => {
  it('marks the leaver left and adds the leave system line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, {});
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    const view = await getMeal(rig, hostCookie, created.id);

    expect(
      data<{ ok: true }>(await call(rig, friendCookie, 'meals.leave', { id: created.id })),
    ).toEqual({ ok: true });

    const rules = memberRules(rig, created.id);
    expect(rules.find((member) => member.key === `u:${friend}`)?.status).toBe('left');
    expect(rules.find((member) => member.key === `u:${host}`)?.status).toBe('joined');
    expect(systemMessages(rig, view.conversationId)).toContain('阿美 離開了');
  });

  it('hands the host role to the earliest joined signed-in member, never a guest', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const member = addUser(rig.h);
    addFriend(rig.h, host, member);
    const hostCookie = await signIn(rig, host);
    const memberCookie = await signIn(rig, member);
    const created = await createMeal(rig, hostCookie, {});
    await inviteAndAccept(rig, hostCookie, { userId: member, cookie: memberCookie }, created.id);
    rig.clock.advance(60_000);
    await joinAsGuest(rig, hostCookie, created.id, '訪客戊');

    const before = memberRules(rig, created.id);
    const oracle = afterLeave(before, `u:${host}`);
    await call(rig, hostCookie, 'meals.leave', { id: created.id });

    const after = new Map(memberRules(rig, created.id).map((entry) => [entry.key, entry]));
    for (const expected of oracle.members) {
      expect(after.get(expected.key)).toMatchObject({
        role: expected.role,
        status: expected.status,
      });
    }
    expect(oracle.newHostKey).toBe(`u:${member}`);
    expect(after.get(`u:${member}`)?.role).toBe('host');
    const guestKey = before.find((entry) => entry.userId === null)?.key;
    if (guestKey === undefined) throw new Error('guest member row is missing');
    expect(after.get(guestKey)?.role).toBe('member');
  });

  it('cancels the meal when the last signed-in member leaves', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const hostCookie = await signIn(rig, host);
    const created = await createMeal(rig, hostCookie, {});
    await joinAsGuest(rig, hostCookie, created.id, '訪客己');

    await call(rig, hostCookie, 'meals.leave', { id: created.id });
    const state = rig.h.sqlite.prepare('SELECT state FROM meals WHERE id = ?').get(created.id) as
      { state: string } | undefined;
    expect(state?.state).toBe('cancelled');
    const signedIn = rig.h.sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM meal_members
          WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL`,
      )
      .get(created.id) as { n: number };
    expect(signedIn.n).toBe(0);
  });

  it('decides when a leave makes all remaining members finished', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const first = addUser(rig.h);
    const leaving = addUser(rig.h);
    for (const friend of [first, leaving]) addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const firstCookie = await signIn(rig, first);
    const leavingCookie = await signIn(rig, leaving);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: first, cookie: firstCookie }, created.id);
    await inviteAndAccept(rig, hostCookie, { userId: leaving, cookie: leavingCookie }, created.id);

    const deck = await getDeck(rig, hostCookie, created.id);
    const favourite = deck.cards[0]?.placeId;
    if (favourite === undefined) throw new Error('deck is empty');
    await swipeEveryCard(rig, hostCookie, created.id, (placeId) => placeId === favourite);
    await swipeEveryCard(rig, firstCookie, created.id, (placeId) => placeId === favourite);

    const decidedAt = rig.clock.now();
    await call(rig, leavingCookie, 'meals.leave', { id: created.id });

    const view = await getMeal(rig, hostCookie, created.id);
    expect(view.state).toBe('decided');
    const expected = decisionOracle(rig, created.id, decidedAt);
    if (expected.kind === 'redeal') throw new Error('expected a final decision');
    expect(view.decision).toMatchObject({ kind: expected.kind, placeId: expected.placeId });
  });

  it('clears swipe progress when a member re-joins after leaving', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    const view = await getMeal(rig, hostCookie, created.id);

    const deck = await getDeck(rig, friendCookie, created.id);
    for (const card of deck.cards.slice(0, 2)) {
      await call(rig, friendCookie, 'meals.swipe', {
        id: created.id,
        placeId: card.placeId,
        liked: true,
      });
    }
    await call(rig, friendCookie, 'meals.leave', { id: created.id });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);

    const after = await getMeal(rig, hostCookie, created.id);
    const member = after.members.find((entry) => entry.userId === friend);
    expect(member?.swiped).toBe(0);
    expect(member?.done).toBe(false);
    const friendDeck = await getDeck(rig, friendCookie, created.id);
    expect(friendDeck.mySwipes).toEqual([]);
    const conversationMember = rig.h.sqlite
      .prepare(
        'SELECT left_at AS leftAt FROM conversation_members WHERE conversation_id = ? AND member_key = ?',
      )
      .get(view.conversationId, `u:${friend}`) as { leftAt: number | null } | undefined;
    expect(conversationMember?.leftAt).toBeNull();
    const lines = systemMessages(rig, view.conversationId);
    expect(lines[lines.length - 1]).toBe('阿美 加入了');
  });

  it('cancels in choosing and expires pending invites', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const pending = addUser(rig.h);
    addFriend(rig.h, host, pending);
    const hostCookie = await signIn(rig, host);
    const created = await createMeal(rig, hostCookie, { inviteUserIds: [pending] });

    await call(rig, hostCookie, 'meals.cancel', { id: created.id });
    expect((await getMeal(rig, hostCookie, created.id)).state).toBe('cancelled');
    expect(inviteStatus(rig, created.id, pending)).toBe('expired');
  });

  it('cancels in decided and in expired', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const meetAt = NOW + 15 * 60_000;
    const decided = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });

    await call(rig, cookie, 'meals.cancel', { id: decided.id });
    expect((await getMeal(rig, cookie, decided.id)).state).toBe('cancelled');

    const expiring = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    await rig.app.jobs.runDue();
    expect((await getMeal(rig, cookie, expiring.id)).state).toBe('expired');

    await call(rig, cookie, 'meals.cancel', { id: expiring.id });
    expect((await getMeal(rig, cookie, expiring.id)).state).toBe('cancelled');
  });

  it('rejects cancel on done and cancelled meals', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, {});
    await call(rig, cookie, 'meals.cancel', { id: created.id });
    const again = await call(rig, cookie, 'meals.cancel', { id: created.id });
    expectMealError(again, 'CONFLICT', 409, MEAL_ERRORS.MEAL_STATE);

    const done = await createMeal(rig, cookie, {});
    rig.h.sqlite.prepare("UPDATE meals SET state = 'done' WHERE id = ?").run(done.id);
    const onDone = await call(rig, cookie, 'meals.cancel', { id: done.id });
    expectMealError(onDone, 'CONFLICT', 409, MEAL_ERRORS.MEAL_STATE);
  });
});
