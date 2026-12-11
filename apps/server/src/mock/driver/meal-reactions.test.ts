/**
 * WP4.7 acceptance tests for the mock driver's meal reactions (`rules.md` §20.3, §20.5):
 * A. Invite → join (`mealJoin:<inviteId>`, 5–20 s ÷ speed)
 * B. Open-table approval (`tableApprove:<mealId>:<memberKey>`, 10–30 s ÷ speed)
 * C. Persona swipes (`mealDeck:<mealId>:<R>:<personaUserId>`, 15–60 s ÷ speed)
 * D. Meal-chat reply (`mealChat:<mealId>:<userId>`, 5–20 s ÷ speed, once then quiet)
 * E. Starter 四人組 completes (no duplicate deck jobs, decides on host finish, 小美 replies)
 */
import {
  HOUR_MS,
  MEAL_MEET_STEP_MS,
  MINUTE_MS,
  MOCK_APPROVAL_MAX_MS,
  MOCK_APPROVAL_MIN_MS,
  MOCK_DECK_FINISH_MAX_MS,
  MOCK_DECK_FINISH_MIN_MS,
  MOCK_DM_REPLY_MAX_MS,
  MOCK_DM_REPLY_MIN_MS,
  MOCK_REACTION_MAX_MS,
  MOCK_REACTION_MIN_MS,
  type MealCreateOutput,
  type MealDeckOutput,
  type MealView,
} from '@bitemap/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import { num, str } from '../../db/test-fixtures';
import {
  NOW,
  bootDriver,
  deleteJobs,
  makeDriverApp,
  mutate,
  onboard,
  personaByHandle,
  query,
  rows,
  seedDriverDb,
  signIn,
  type DriverRig,
} from './driver-rig.fixture';
import {
  firstPlaceId,
  firstSpotId,
  mealChatMessages,
  mealMemberStatus,
  personaSwipes,
  personaTasteCuisines,
  reactJobsByKey,
  reactJobsByPrefix,
  referencePersonaDeckLikes,
  roundCandidates,
  stepUntil,
  tickAt,
  windowBounds,
} from './meal-driver-rig.fixture';
import { MEAL_CHAT_REPLIES } from './meal-reactions';

const SPEEDS = [1, 16] as const;

let h: DbHandle;

beforeAll(() => {
  h = seedDriverDb();
}, 180_000);

afterAll(() => {
  if (h.sqlite.open) h.close();
});

let sharedRig: DriverRig | null = null;

async function setupRig(
  speed: 1 | 16,
  opts: { mockWorld?: boolean; mockVisible?: boolean; startMs?: number } = {},
): Promise<{ rig: DriverRig; userId: string; cookie: string }> {
  // One shared rig for the whole file (fresh user per test via onboard):
  // building the app and booting the driver per test dominated the runtime.
  // Tests delete jobs after setup and key every assertion by meal/job key,
  // so the shared clock/DB accumulation does not leak between tests.
  let rig: DriverRig;
  if (opts.mockWorld === false) {
    rig = makeDriverApp(h, opts.startMs ?? NOW, { mockWorld: false });
  } else {
    if (sharedRig === null) {
      sharedRig = makeDriverApp(h, opts.startMs ?? NOW);
    }
    rig = sharedRig;
  }
  const { userId, cookie } = await onboard(rig, {
    clockSpeed: speed,
    mockVisible: opts.mockVisible,
  });
  await bootDriver(rig);
  return { rig, userId, cookie };
}

async function createSwipeMeal(
  rig: DriverRig,
  cookie: string,
  inviteUserIds: string[],
  opts: {
    mode?: 'swipe' | 'fixed';
    placeId?: string;
    openToNearby?: boolean;
    approvalRequired?: boolean;
    capacity?: number;
  } = {},
): Promise<MealCreateOutput> {
  return mutate<MealCreateOutput>(rig, cookie, 'meals.create', {
    meetAt: Math.ceil((rig.clock.now() + 2 * HOUR_MS) / MEAL_MEET_STEP_MS) * MEAL_MEET_STEP_MS,
    meet: { spotId: firstSpotId(h) },
    mode: opts.mode ?? 'swipe',
    placeId: opts.placeId,
    foodKeys: [],
    inviteUserIds,
    openToNearby: opts.openToNearby ?? false,
    approvalRequired: opts.approvalRequired ?? false,
    womenOnly: false,
    sameSchoolOnly: false,
    capacity: opts.capacity ?? 6,
  });
}

function inviteRowFor(mealId: string, toUserId: string): { id: string; createdAt: number } {
  const found = rows(
    h,
    `SELECT id, created_at FROM meal_invites WHERE meal_id = ? AND to_user_id = ? ORDER BY created_at DESC LIMIT 1`,
    mealId,
    toUserId,
  )[0];
  if (found === undefined) throw new Error(`invite missing for meal=${mealId} to=${toUserId}`);
  return { id: str(found['id']), createdAt: num(found['created_at']) };
}

function starterMealByTitleLike(
  userId: string,
  pattern: string,
): { id: string; conversationId: string } {
  const found = rows(
    h,
    `SELECT m.id AS id, c.id AS conversation_id
       FROM meals m
       JOIN conversations c ON c.meal_id = m.id
       JOIN meal_members mm ON mm.meal_id = m.id AND mm.member_key = ?
      WHERE m.title LIKE ?
      ORDER BY m.created_at DESC LIMIT 1`,
    `u:${userId}`,
    pattern,
  )[0];
  if (found === undefined) throw new Error(`starter meal matching ${pattern} not found`);
  return { id: str(found['id']), conversationId: str(found['conversation_id']) };
}

function starterOpenTableId(danbingId: string): string {
  const found = rows(
    h,
    `SELECT id FROM meals WHERE host_user_id = ? AND open_to_nearby = 1 AND approval_required = 1 ORDER BY created_at DESC LIMIT 1`,
    danbingId,
  )[0];
  if (found === undefined) throw new Error('starter open table for 害羞的蛋餅 not found');
  return str(found['id']);
}

describe('A. Invite → join (§20.3)', () => {
  describe.each(SPEEDS)('at ×%i', (speed) => {
    it('joins invited mock friends within MOCK_REACTION_MIN..MAX (÷speed), bumps version, and never duplicates on restart', async () => {
      const { rig, cookie } = await setupRig(speed);
      deleteJobs(h);
      const azhe = personaByHandle(h, 'azhe');
      const mei = personaByHandle(h, 'xiaomei');

      const created = await createSwipeMeal(rig, cookie, [azhe.userId, mei.userId]);
      const before = await query<MealView>(rig, cookie, 'meals.get', { id: created.id });
      const azheInv = inviteRowFor(created.id, azhe.userId);
      const meiInv = inviteRowFor(created.id, mei.userId);
      const triggerAt = Math.min(azheInv.createdAt, meiInv.createdAt);
      const { min, max } = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, speed);

      // Before min - 1 ms: neither persona has joined yet.
      await tickAt(rig, triggerAt + min - 1);
      expect(mealMemberStatus(h, created.id, azhe.userId)).toBeNull();
      expect(mealMemberStatus(h, created.id, mei.userId)).toBeNull();
      expect(reactJobsByKey(h, `mealJoin:${azheInv.id}`)).toHaveLength(1);
      expect(reactJobsByKey(h, `mealJoin:${meiInv.id}`)).toHaveLength(1);

      // Restart driver on the same DB before due time: no duplicate jobs.
      const restarted = makeDriverApp(h, rig.clock.now());
      await bootDriver(restarted);
      expect(reactJobsByKey(h, `mealJoin:${azheInv.id}`)).toHaveLength(1);
      expect(reactJobsByKey(h, `mealJoin:${meiInv.id}`)).toHaveLength(1);

      // At trigger + max (+ one tick): both joined through meals.respondInvite.
      await tickAt(restarted, Math.max(azheInv.createdAt, meiInv.createdAt) + max);
      await tickAt(restarted, restarted.clock.now() + 1_000);

      expect(mealMemberStatus(h, created.id, azhe.userId)).toBe('joined');
      expect(mealMemberStatus(h, created.id, mei.userId)).toBe('joined');
      expect(reactJobsByKey(h, `mealJoin:${azheInv.id}`)[0]?.status).toBe('done');
      expect(reactJobsByKey(h, `mealJoin:${meiInv.id}`)[0]?.status).toBe('done');

      const after = await query<MealView>(restarted, cookie, 'meals.get', { id: created.id });
      expect(after.version).toBeGreaterThan(before.version);
      const memberIds = after.members.map((m) => m.userId);
      expect(memberIds).toContain(azhe.userId);
      expect(memberIds).toContain(mei.userId);
    });
  });

  it('joins a fixed-mode meal without scheduling any deck jobs', async () => {
    const { rig, cookie } = await setupRig(16);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    const created = await createSwipeMeal(rig, cookie, [azhe.userId], {
      mode: 'fixed',
      placeId: firstPlaceId(h),
    });
    const inv = inviteRowFor(created.id, azhe.userId);
    const { max } = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, 16);

    await tickAt(rig, inv.createdAt + max + 1_000);
    await tickAt(rig, rig.clock.now() + 5_000);

    expect(mealMemberStatus(h, created.id, azhe.userId)).toBe('joined');
    expect(reactJobsByPrefix(h, `mealDeck:${created.id}:`)).toHaveLength(0);
  });

  it('ends job as done without joining when meal is cancelled, invite declined, or invite expired', async () => {
    const { rig, cookie } = await setupRig(16);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    const mei = personaByHandle(h, 'xiaomei');
    const { max } = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, 16);

    // 1. Meal cancelled before job runs.
    const cancelledMeal = await createSwipeMeal(rig, cookie, [azhe.userId]);
    const cancelInv = inviteRowFor(cancelledMeal.id, azhe.userId);
    await rig.app.mockDriver!.tick();
    await mutate(rig, cookie, 'meals.cancel', { id: cancelledMeal.id });
    await tickAt(rig, cancelInv.createdAt + max + 1_000);
    expect(mealMemberStatus(h, cancelledMeal.id, azhe.userId)).toBeNull();
    expect(reactJobsByKey(h, `mealJoin:${cancelInv.id}`)[0]?.status).toBe('done');

    // 2. Invite declined before job runs.
    const declinedMeal = await createSwipeMeal(rig, cookie, [mei.userId]);
    const declineInv = inviteRowFor(declinedMeal.id, mei.userId);
    await rig.app.mockDriver!.tick();
    h.sqlite.prepare(`UPDATE meal_invites SET status = 'declined' WHERE id = ?`).run(declineInv.id);
    await tickAt(rig, declineInv.createdAt + max + 1_000);
    expect(mealMemberStatus(h, declinedMeal.id, mei.userId)).toBeNull();
    expect(reactJobsByKey(h, `mealJoin:${declineInv.id}`)[0]?.status).toBe('done');

    // 3. Invite expired before job runs.
    const expiredMeal = await createSwipeMeal(rig, cookie, [azhe.userId]);
    const expireInv = inviteRowFor(expiredMeal.id, azhe.userId);
    await rig.app.mockDriver!.tick();
    h.sqlite.prepare(`UPDATE meal_invites SET status = 'expired' WHERE id = ?`).run(expireInv.id);
    await tickAt(rig, expireInv.createdAt + max + 1_000);
    expect(mealMemberStatus(h, expiredMeal.id, azhe.userId)).toBeNull();
    expect(reactJobsByKey(h, `mealJoin:${expireInv.id}`)[0]?.status).toBe('done');
  });

  it('does not schedule or join when MOCK_WORLD is off or inviter mock_visible is off', async () => {
    const azhe = personaByHandle(h, 'azhe');
    const { max } = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, 16);

    // mock_visible = false
    const hidden = await setupRig(16, { mockVisible: false });
    deleteJobs(h);
    const hiddenMeal = await createSwipeMeal(hidden.rig, hidden.cookie, [azhe.userId]);
    const hiddenInv = inviteRowFor(hiddenMeal.id, azhe.userId);
    await tickAt(hidden.rig, hiddenInv.createdAt + max + 2_000);
    expect(reactJobsByKey(h, `mealJoin:${hiddenInv.id}`)).toHaveLength(0);
    expect(mealMemberStatus(h, hiddenMeal.id, azhe.userId)).toBeNull();

    // MOCK_WORLD = false
    const off = await setupRig(16, { mockWorld: false });
    deleteJobs(h);
    const offMeal = await createSwipeMeal(off.rig, off.cookie, [azhe.userId]);
    const offInv = inviteRowFor(offMeal.id, azhe.userId);
    await tickAt(off.rig, offInv.createdAt + max + 2_000);
    expect(reactJobsByKey(h, `mealJoin:${offInv.id}`)).toHaveLength(0);
    expect(mealMemberStatus(h, offMeal.id, azhe.userId)).toBeNull();
  });
});

describe('B. Open-table approval (§20.3)', () => {
  // Delay windows scale by one uniform ÷speed mechanism (see A, kept at
  // both speeds); B–D run at ×16 only.
  describe('at ×16', () => {
    const speed = 16 as const;
    it('approves a join request on the starter 害羞的蛋餅 table within MOCK_APPROVAL_MIN..MAX (÷speed)', async () => {
      const { rig, userId, cookie } = await setupRig(speed);
      deleteJobs(h);
      const danbing = personaByHandle(h, 'danbing');
      const tableId = starterOpenTableId(danbing.userId);

      await mutate(rig, cookie, 'meals.ackTableRules', {});
      const reqAt = rig.clock.now();
      await mutate(rig, cookie, 'meals.requestJoin', { id: tableId });
      expect(mealMemberStatus(h, tableId, userId)).toBe('requested');

      const key = `tableApprove:${tableId}:u:${userId}`;
      const { min, max } = windowBounds(MOCK_APPROVAL_MIN_MS, MOCK_APPROVAL_MAX_MS, speed);

      await tickAt(rig, reqAt + min - 1);
      expect(mealMemberStatus(h, tableId, userId)).toBe('requested');
      expect(reactJobsByKey(h, key)).toHaveLength(1);

      await tickAt(rig, reqAt + max);
      await tickAt(rig, rig.clock.now() + 1_000);
      expect(mealMemberStatus(h, tableId, userId)).toBe('joined');
      expect(reactJobsByKey(h, key)[0]?.status).toBe('done');
    });
  });

  it('stays requested with job done when table becomes full, and no-ops if requester left', async () => {
    const { rig, userId, cookie } = await setupRig(16);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    const azheCookie = await signIn(rig, azhe.userId);
    const { max } = windowBounds(MOCK_APPROVAL_MIN_MS, MOCK_APPROVAL_MAX_MS, 16);

    // 1. Table full before approval runs (capacity 2: host + 1 other member).
    const fullTable = await createSwipeMeal(rig, azheCookie, [], {
      mode: 'fixed',
      placeId: firstPlaceId(h),
      openToNearby: true,
      approvalRequired: true,
      capacity: 2,
    });
    await mutate(rig, cookie, 'meals.ackTableRules', {});
    const reqAt = rig.clock.now();
    await mutate(rig, cookie, 'meals.requestJoin', { id: fullTable.id });
    await rig.app.mockDriver!.tick();

    // Fill the remaining seat with 小美 before the approval job fires.
    const mei = personaByHandle(h, 'xiaomei');
    h.sqlite
      .prepare(
        `INSERT INTO meal_members (meal_id, member_key, user_id, role, status, joined_at, created_at)
         VALUES (?, ?, ?, 'member', 'joined', ?, ?)`,
      )
      .run(fullTable.id, `u:${mei.userId}`, mei.userId, rig.clock.now(), rig.clock.now());

    await tickAt(rig, reqAt + max + 1_000);
    expect(mealMemberStatus(h, fullTable.id, userId)).toBe('requested');
    expect(reactJobsByKey(h, `tableApprove:${fullTable.id}:u:${userId}`)[0]?.status).toBe('done');

    // 2. Requester leaves before approval runs.
    const leaveTable = await createSwipeMeal(rig, azheCookie, [], {
      mode: 'fixed',
      placeId: firstPlaceId(h),
      openToNearby: true,
      approvalRequired: true,
      capacity: 4,
    });
    const leaveReqAt = rig.clock.now();
    await mutate(rig, cookie, 'meals.requestJoin', { id: leaveTable.id });
    await rig.app.mockDriver!.tick();
    // No withdraw procedure exists (§8.9: a requester gets 404 from meals.leave), so end the request directly.
    h.sqlite
      .prepare(`UPDATE meal_members SET status = 'left' WHERE meal_id = ? AND member_key = ?`)
      .run(leaveTable.id, `u:${userId}`);

    await tickAt(rig, leaveReqAt + max + 1_000);
    expect(mealMemberStatus(h, leaveTable.id, userId)).toBe('left');
    expect(reactJobsByKey(h, `tableApprove:${leaveTable.id}:u:${userId}`)[0]?.status).toBe('done');
  });
});

describe('C. Persona swipes (§20.3)', () => {
  describe('at ×16', () => {
    const speed = 16 as const;
    it('swipes every round-1 candidate matching personaDeckLikes within MOCK_DECK_FINISH_MIN..MAX (÷speed)', async () => {
      const { rig, cookie } = await setupRig(speed);
      deleteJobs(h);
      const azhe = personaByHandle(h, 'azhe');
      const created = await createSwipeMeal(rig, cookie, [azhe.userId]);

      // Let 阿哲 join first.
      const joinMax = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, speed).max;
      await tickAt(rig, rig.clock.now() + joinMax + 1_000);
      expect(mealMemberStatus(h, created.id, azhe.userId)).toBe('joined');

      // Deal round 1 by calling meals.deck.
      const dealtAt = rig.clock.now();
      const deck = await query<MealDeckOutput>(rig, cookie, 'meals.deck', { id: created.id });
      expect(deck.cards.length).toBeGreaterThan(0);

      const key = `mealDeck:${created.id}:1:${azhe.userId}`;
      const { min, max } = windowBounds(MOCK_DECK_FINISH_MIN_MS, MOCK_DECK_FINISH_MAX_MS, speed);

      await tickAt(rig, dealtAt + min - 1);
      expect(personaSwipes(h, created.id, 1, azhe.userId)).toHaveLength(0);
      expect(reactJobsByKey(h, key)).toHaveLength(1);

      await tickAt(rig, dealtAt + max);
      await tickAt(rig, rig.clock.now() + 1_000);

      const candidates = roundCandidates(h, created.id, 1);
      const swipes = personaSwipes(h, created.id, 1, azhe.userId);
      expect(swipes).toHaveLength(candidates.length);
      const actualLikes = new Set(swipes.filter((s) => s.liked).map((s) => s.placeId));
      const expectedLikes = referencePersonaDeckLikes(
        candidates,
        personaTasteCuisines(h, azhe.userId),
      );
      expect(actualLikes).toEqual(expectedLikes);
      expect(reactJobsByKey(h, key)[0]?.status).toBe('done');
    });
  });

  it('no-ops old round job on redeal and schedules a new key for round 2', async () => {
    const { rig, cookie } = await setupRig(16);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    const created = await createSwipeMeal(rig, cookie, [azhe.userId]);

    const joinMax = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, 16).max;
    await tickAt(rig, rig.clock.now() + joinMax + 1_000);
    await query<MealDeckOutput>(rig, cookie, 'meals.deck', { id: created.id });
    await rig.app.mockDriver!.tick();

    const r1Key = `mealDeck:${created.id}:1:${azhe.userId}`;
    expect(reactJobsByKey(h, r1Key)).toHaveLength(1);

    // Redeal before round 1 job runs.
    await mutate(rig, cookie, 'meals.redeal', { id: created.id });
    await query<MealDeckOutput>(rig, cookie, 'meals.deck', { id: created.id });
    const { max } = windowBounds(MOCK_DECK_FINISH_MIN_MS, MOCK_DECK_FINISH_MAX_MS, 16);
    await tickAt(rig, rig.clock.now() + max + 2_000);

    expect(personaSwipes(h, created.id, 1, azhe.userId)).toHaveLength(0);
    expect(reactJobsByKey(h, r1Key)[0]?.status).toBe('done');
    const r2Key = `mealDeck:${created.id}:2:${azhe.userId}`;
    expect(reactJobsByKey(h, r2Key)).toHaveLength(1);
    expect(reactJobsByKey(h, r2Key)[0]?.status).toBe('done');
    expect(personaSwipes(h, created.id, 2, azhe.userId)).toHaveLength(
      roundCandidates(h, created.id, 2).length,
    );
  });

  it('end-to-end at ×16: host swipes all 6, invites 阿哲 and 小美, meal decides within (20s + 60s)/16 + slack', async () => {
    const { rig, cookie } = await setupRig(16);
    deleteJobs(h);
    const azhe = personaByHandle(h, 'azhe');
    const mei = personaByHandle(h, 'xiaomei');

    const created = await createSwipeMeal(rig, cookie, []);
    const deck = await query<MealDeckOutput>(rig, cookie, 'meals.deck', { id: created.id });
    for (const card of deck.cards) {
      await mutate(rig, cookie, 'meals.swipe', {
        id: created.id,
        round: deck.round,
        placeId: card.placeId,
        liked: true,
      });
    }

    const inviteAt = rig.clock.now();
    await mutate(rig, cookie, 'meals.invite', {
      id: created.id,
      userIds: [azhe.userId, mei.userId],
    });

    const budgetMs = Math.ceil((MOCK_REACTION_MAX_MS + MOCK_DECK_FINISH_MAX_MS) / 16) + 2_000;
    const res = await stepUntil(rig, 250, budgetMs, () => {
      const row = rows(h, `SELECT state FROM meals WHERE id = ?`, created.id)[0];
      return row !== undefined && str(row['state']) === 'decided';
    });
    expect(res.ok, 'meal did not decide within (20s+60s)/16 + slack').toBe(true);
    expect(rig.clock.now() - inviteAt).toBeLessThanOrEqual(budgetMs);

    const view = await query<MealView>(rig, cookie, 'meals.get', { id: created.id });
    expect(view.state).toBe('decided');
    expect(['unanimous', 'most', 'roulette']).toContain(view.decision?.kind);
  });
});

describe('D. Meal-chat reply (§20.3)', () => {
  describe('at ×16', () => {
    const speed = 16 as const;
    it('earliest-joined persona replies once from MEAL_CHAT_REPLIES within MOCK_DM_REPLY_MIN..MAX (÷speed), then stays quiet', async () => {
      const { rig, userId, cookie } = await setupRig(speed);
      deleteJobs(h);
      const azhe = personaByHandle(h, 'azhe');
      const mei = personaByHandle(h, 'xiaomei');

      // Create a fixed meal and invite 阿哲 first, then 小美 so 阿哲 joins earlier.
      const created = await createSwipeMeal(rig, cookie, [azhe.userId], {
        mode: 'fixed',
        placeId: firstPlaceId(h),
      });
      const joinMax = windowBounds(MOCK_REACTION_MIN_MS, MOCK_REACTION_MAX_MS, speed).max;
      await tickAt(rig, rig.clock.now() + joinMax + 1_000);
      expect(mealMemberStatus(h, created.id, azhe.userId)).toBe('joined');

      await mutate(rig, cookie, 'meals.invite', { id: created.id, userIds: [mei.userId] });
      await tickAt(rig, rig.clock.now() + joinMax + 1_000);
      expect(mealMemberStatus(h, created.id, mei.userId)).toBe('joined');

      const view = await query<MealView>(rig, cookie, 'meals.get', { id: created.id });
      const sentAt = rig.clock.now();
      await mutate(rig, cookie, 'conversations.send', {
        conversationId: view.conversationId,
        body: '大家等等見！',
        clientId: randomUUID(),
      });

      const key = `mealChat:${created.id}:${userId}`;
      const { min, max } = windowBounds(MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, speed);

      await tickAt(rig, sentAt + min - 1);
      expect(
        mealChatMessages(h, view.conversationId).filter((m) => m.senderKey !== `u:${userId}`),
      ).toHaveLength(0);
      expect(reactJobsByKey(h, key)).toHaveLength(1);

      await tickAt(rig, sentAt + max);
      await tickAt(rig, rig.clock.now() + 1_000);

      const personaMsgs = mealChatMessages(h, view.conversationId).filter(
        (m) => m.senderKey !== `u:${userId}`,
      );
      expect(personaMsgs).toHaveLength(1);
      expect(personaMsgs[0]?.senderKey).toBe(`u:${azhe.userId}`);
      expect(MEAL_CHAT_REPLIES).toContain(personaMsgs[0]?.body);
      expect(reactJobsByKey(h, key)[0]?.status).toBe('done');

      // 2nd and 3rd messages (even 10 min later): no further persona message.
      await mutate(rig, cookie, 'conversations.send', {
        conversationId: view.conversationId,
        body: '有人要點飲料嗎？',
        clientId: randomUUID(),
      });
      await tickAt(rig, rig.clock.now() + 10 * MINUTE_MS);
      await mutate(rig, cookie, 'conversations.send', {
        conversationId: view.conversationId,
        body: '我快到了',
        clientId: randomUUID(),
      });
      await tickAt(rig, rig.clock.now() + max + 5_000);

      const afterQuiet = mealChatMessages(h, view.conversationId).filter(
        (m) => m.senderKey !== `u:${userId}`,
      );
      expect(afterQuiet).toHaveLength(1);
    });
  });

  it('does nothing in a meal chat with no persona member', async () => {
    const { rig, userId, cookie } = await setupRig(16);
    deleteJobs(h);
    const created = await createSwipeMeal(rig, cookie, [], {
      mode: 'fixed',
      placeId: firstPlaceId(h),
    });
    const view = await query<MealView>(rig, cookie, 'meals.get', { id: created.id });
    const sentAt = rig.clock.now();
    await mutate(rig, cookie, 'conversations.send', {
      conversationId: view.conversationId,
      body: '自己吃',
      clientId: randomUUID(),
    });
    const { max } = windowBounds(MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, 16);
    await tickAt(rig, sentAt + max + 2_000);
    expect(reactJobsByKey(h, `mealChat:${created.id}:${userId}`)).toHaveLength(0);
    expect(mealChatMessages(h, view.conversationId)).toHaveLength(1);
  });
});

describe('E. Starter 四人組 completes (§20.3)', () => {
  it.each(['none', 'one', 'all'] as const)(
    'decides without scheduling persona deck jobs when host swipes (%s) and 小美 replies to first chat message',
    async (strategy) => {
      const { rig, userId, cookie } = await setupRig(16);
      deleteJobs(h);
      const mei = personaByHandle(h, 'xiaomei');
      const starter = starterMealByTitleLike(userId, '%四人組%');

      await rig.app.mockDriver!.tick();
      expect(reactJobsByPrefix(h, `mealDeck:${starter.id}:`)).toHaveLength(0);

      const beforeView = await query<MealView>(rig, cookie, 'meals.get', { id: starter.id });
      const beforeMembers = beforeView.members.map((m) => m.userId).sort();

      const deck = await query<MealDeckOutput>(rig, cookie, 'meals.deck', { id: starter.id });
      expect(deck.cards).toHaveLength(6);
      for (let i = 0; i < deck.cards.length; i += 1) {
        const liked = strategy === 'all' ? true : strategy === 'one' ? i === 0 : false;
        await mutate(rig, cookie, 'meals.swipe', {
          id: starter.id,
          round: deck.round,
          placeId: deck.cards[i]!.placeId,
          liked,
        });
      }

      const afterView = await query<MealView>(rig, cookie, 'meals.get', { id: starter.id });
      expect(afterView.state).toBe('decided');
      expect(['unanimous', 'most', 'roulette']).toContain(afterView.decision?.kind);
      expect(afterView.members.map((m) => m.userId).sort()).toEqual(beforeMembers);

      // Existing persona message (小美「我想吃咖哩」) does not block the user's first message reply.
      const beforeMsgs = mealChatMessages(h, starter.conversationId);
      const sentAt = rig.clock.now();
      await mutate(rig, cookie, 'conversations.send', {
        conversationId: starter.conversationId,
        body: '好耶，那就這家！',
        clientId: randomUUID(),
      });
      const { max } = windowBounds(MOCK_DM_REPLY_MIN_MS, MOCK_DM_REPLY_MAX_MS, 16);
      await tickAt(rig, sentAt + max + 1_000);

      const afterMsgs = mealChatMessages(h, starter.conversationId);
      const newPersonaMsgs = afterMsgs
        .slice(beforeMsgs.length)
        .filter((m) => m.senderKey !== `u:${userId}`);
      expect(newPersonaMsgs).toHaveLength(1);
      expect(newPersonaMsgs[0]?.senderKey).toBe(`u:${mei.userId}`);
      expect(MEAL_CHAT_REPLIES).toContain(newPersonaMsgs[0]?.body);
    },
  );
});
