/**
 * WP4.2 invites (§8.8, §8.9): the skip rules, `invitesForMe` visibility and
 * the `hoursLeft` ceiling, and `respondInvite`'s gone/full/accept/decline
 * outcomes. Invites are read back through the procedures, rows through SQL.
 */
import {
  HOUR_MS,
  MEAL_ERRORS,
  type MealInvitesForMeOutput,
  type MealRespondInviteOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  NOW,
  addBlock,
  addFriend,
  addInviteRow,
  addMealChat,
  addMealMemberRow,
  addMealRow,
  addUser,
  call,
  closeMealRigs,
  data,
  errorOf,
  makeMealRig,
  nextId,
  signIn,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

interface HostMeal {
  mealId: string;
  hostId: string;
  hostCookie: string;
}

async function makeHostMeal(
  rig: MealRig,
  opts: {
    meetAt?: number;
    capacity?: number;
    state?: 'choosing' | 'cancelled';
    isMock?: boolean;
  } = {},
): Promise<HostMeal> {
  const hostId = addUser(rig.h, { displayName: '主揪', isMock: opts.isMock === true });
  const mealId = addMealRow(rig.h, {
    hostUserId: hostId,
    meetAt: opts.meetAt ?? NOW + HOUR_MS,
    capacity: opts.capacity ?? 5,
    state: opts.state === 'cancelled' ? 'cancelled' : 'choosing',
    isMock: opts.isMock === true,
  });
  addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
  addMealChat(rig.h, mealId, [`u:${hostId}`]);
  const hostCookie = await signIn(rig, hostId);
  return { mealId, hostId, hostCookie };
}

function signInHost(rig: MealRig, userId: string): Promise<string> {
  return signIn(rig, userId);
}

function inviteRows(rig: MealRig, mealId: string): Array<{ to_user_id: string; status: string }> {
  return rig.h.sqlite
    .prepare('SELECT to_user_id, status FROM meal_invites WHERE meal_id = ?')
    .all(mealId) as Array<{ to_user_id: string; status: string }>;
}

describe('meals.invite skip rules (§8.9)', () => {
  it('invites only eligible friends and partitions the input into invited + skipped', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig, { capacity: 10 });
    const joinedMemberId = addUser(rig.h);
    addMealMemberRow(rig.h, host.mealId, { userId: joinedMemberId });

    const invitedFriend = addUser(rig.h, { displayName: '好友' });
    addFriend(rig.h, host.hostId, invitedFriend);
    const nonFriend = addUser(rig.h);
    const blockedByHost = addUser(rig.h);
    addBlock(rig.h, host.hostId, blockedByHost);
    const blockingHost = addUser(rig.h);
    addBlock(rig.h, blockingHost, host.hostId);
    const blockedWithMember = addUser(rig.h);
    addBlock(rig.h, joinedMemberId, blockedWithMember);
    const blockingMember = addUser(rig.h);
    addBlock(rig.h, blockingMember, joinedMemberId);
    const alreadyJoined = addUser(rig.h);
    addMealMemberRow(rig.h, host.mealId, { userId: alreadyJoined });
    const alreadyPending = addUser(rig.h);
    addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: alreadyPending,
    });

    const targets = [
      invitedFriend,
      nonFriend,
      blockedByHost,
      blockingHost,
      blockedWithMember,
      blockingMember,
      alreadyJoined,
      alreadyPending,
    ];
    const result = data<{ invited: string[]; skipped: string[] }>(
      await call(rig, host.hostCookie, 'meals.invite', {
        id: host.mealId,
        userIds: targets,
      }),
    );

    expect(result.invited).toEqual([invitedFriend]);
    expect(result.skipped.slice().sort()).toEqual(
      [
        nonFriend,
        blockedByHost,
        blockingHost,
        blockedWithMember,
        blockingMember,
        alreadyJoined,
        alreadyPending,
      ].sort(),
    );
    expect(result.invited.length + result.skipped.length).toBe(targets.length);
    expect(new Set([...result.invited, ...result.skipped])).toEqual(new Set(targets));

    const rows = inviteRows(rig, host.mealId);
    const rowTargets = rows.map((row) => row.to_user_id);
    expect(rowTargets).toContain(invitedFriend);
    expect(rowTargets).toContain(alreadyPending);
    for (const skipped of result.skipped) {
      if (skipped === alreadyPending) continue;
      expect(rowTargets).not.toContain(skipped);
    }
    expect(rows.filter((row) => row.to_user_id === invitedFriend)[0]?.status).toBe('pending');
  });

  it('skips targets beyond the free-seat count', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig, { capacity: 2 });
    const first = addUser(rig.h);
    const second = addUser(rig.h);
    addFriend(rig.h, host.hostId, first);
    addFriend(rig.h, host.hostId, second);

    const result = data<{ invited: string[]; skipped: string[] }>(
      await call(rig, host.hostCookie, 'meals.invite', {
        id: host.mealId,
        userIds: [first, second],
      }),
    );
    expect(result.invited).toHaveLength(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.invited.length + result.skipped.length).toBe(2);

    const rowTargets = inviteRows(rig, host.mealId).map((row) => row.to_user_id);
    expect(rowTargets).toEqual(result.invited);
    expect(rowTargets).not.toContain(result.skipped[0]);
  });
});

describe('meals.invitesForMe (§8.9)', () => {
  it('lists pending live invites with ceil(hoursLeft) and hides gone, blocked and mock ones', async () => {
    const rig = makeMealRig();
    const viewerId = addUser(rig.h, { displayName: '被邀請者' });
    const viewerCookie = await signInHost(rig, viewerId);

    const oneHour = await makeHostMeal(rig, { meetAt: NOW + HOUR_MS });
    const oneHourInvite = addInviteRow(rig.h, {
      mealId: oneHour.mealId,
      fromUserId: oneHour.hostId,
      toUserId: viewerId,
      note: '一起吃',
    });

    const justOver = await makeHostMeal(rig, { meetAt: NOW + HOUR_MS + 1 });
    const justOverInvite = addInviteRow(rig.h, {
      mealId: justOver.mealId,
      fromUserId: justOver.hostId,
      toUserId: viewerId,
      note: null,
    });

    const cancelled = await makeHostMeal(rig, {
      meetAt: NOW + HOUR_MS,
      state: 'cancelled',
    });
    addInviteRow(rig.h, {
      mealId: cancelled.mealId,
      fromUserId: cancelled.hostId,
      toUserId: viewerId,
    });

    const past = await makeHostMeal(rig, { meetAt: NOW - 1 });
    addInviteRow(rig.h, {
      mealId: past.mealId,
      fromUserId: past.hostId,
      toUserId: viewerId,
    });

    const blocked = await makeHostMeal(rig, { meetAt: NOW + HOUR_MS });
    addBlock(rig.h, blocked.hostId, viewerId);
    addInviteRow(rig.h, {
      mealId: blocked.mealId,
      fromUserId: blocked.hostId,
      toUserId: viewerId,
    });

    const mockHost = await makeHostMeal(rig, {
      meetAt: NOW + HOUR_MS,
      isMock: true,
    });
    const mockInvite = addInviteRow(rig.h, {
      mealId: mockHost.mealId,
      fromUserId: mockHost.hostId,
      toUserId: viewerId,
    });

    const visible = data<MealInvitesForMeOutput>(
      await call(rig, viewerCookie, 'meals.invitesForMe', {}),
    );
    const byMeal = new Map(visible.items.map((item) => [item.mealId, item]));
    expect(byMeal.has(cancelled.mealId)).toBe(false);
    expect(byMeal.has(past.mealId)).toBe(false);
    expect(byMeal.has(blocked.mealId)).toBe(false);
    expect(byMeal.has(mockHost.mealId)).toBe(true);

    const oneHourItem = byMeal.get(oneHour.mealId);
    expect(oneHourItem).toBeDefined();
    expect(oneHourItem?.inviteId).toBe(oneHourInvite);
    expect(oneHourItem?.hoursLeft).toBe(1);
    expect(oneHourItem?.note).toBe('一起吃');
    expect(oneHourItem?.from.userId).toBe(oneHour.hostId);

    const justOverItem = byMeal.get(justOver.mealId);
    expect(justOverItem?.inviteId).toBe(justOverInvite);
    expect(justOverItem?.hoursLeft).toBe(2);

    const toggle = await call(rig, viewerCookie, 'me.setMockVisible', { on: false });
    expect(toggle.statusCode).toBe(200);

    const after = data<MealInvitesForMeOutput>(
      await call(rig, viewerCookie, 'meals.invitesForMe', {}),
    );
    expect(after.items.some((item) => item.inviteId === mockInvite)).toBe(false);
    expect(after.items.some((item) => item.inviteId === oneHourInvite)).toBe(true);
  });
});

describe('meals.respondInvite (§8.9)', () => {
  it('answers MEAL_INVITE_GONE when the invite is not mine, not pending or unknown', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig);
    const viewerId = addUser(rig.h);
    const viewerCookie = await signInHost(rig, viewerId);
    const otherUserId = addUser(rig.h);

    const somebodyElses = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: otherUserId,
    });
    const declined = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: viewerId,
      status: 'declined',
    });
    const expired = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: viewerId,
      status: 'expired',
    });

    for (const inviteId of [somebodyElses, declined, expired, nextId()]) {
      const response = await call(rig, viewerCookie, 'meals.respondInvite', {
        inviteId,
        action: 'accept',
      });
      expect(response.statusCode).toBe(404);
      expect(errorOf(response)).toEqual({
        httpStatus: 404,
        code: 'NOT_FOUND',
        message: MEAL_ERRORS.MEAL_INVITE_GONE,
      });
    }
  });

  it('accepts into the members and the meal chat with a system line', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig);
    const viewerId = addUser(rig.h, { displayName: '小美' });
    const viewerCookie = await signInHost(rig, viewerId);
    const inviteId = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: viewerId,
    });

    const result = data<MealRespondInviteOutput>(
      await call(rig, viewerCookie, 'meals.respondInvite', { inviteId, action: 'accept' }),
    );
    expect(result).toEqual({ mealId: host.mealId, status: 'joined' });

    const member = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(host.mealId, `u:${viewerId}`) as { status: string } | undefined;
    expect(member?.status).toBe('joined');

    const chat = rig.h.sqlite
      .prepare('SELECT id FROM conversations WHERE meal_id = ?')
      .get(host.mealId) as { id: string } | undefined;
    const chatMember = rig.h.sqlite
      .prepare(
        'SELECT left_at FROM conversation_members WHERE conversation_id = ? AND member_key = ?',
      )
      .get(chat?.id ?? '', `u:${viewerId}`) as { left_at: number | null } | undefined;
    expect(chatMember).toBeDefined();
    expect(chatMember?.left_at).toBeNull();

    const lines = rig.h.sqlite
      .prepare('SELECT kind, body FROM messages WHERE conversation_id = ?')
      .all(chat?.id ?? '') as Array<{ kind: string; body: string }>;
    expect(lines.some((line) => line.kind === 'system' && line.body === '小美 加入了')).toBe(true);
  });

  it('answers MEAL_FULL and leaves the invite pending when the meal filled up', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig, { capacity: 2 });
    const lateJoin = addUser(rig.h);
    addMealMemberRow(rig.h, host.mealId, { userId: lateJoin });
    const viewerId = addUser(rig.h);
    const viewerCookie = await signInHost(rig, viewerId);
    const inviteId = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: viewerId,
    });

    const response = await call(rig, viewerCookie, 'meals.respondInvite', {
      inviteId,
      action: 'accept',
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response)).toEqual({
      httpStatus: 409,
      code: 'CONFLICT',
      message: MEAL_ERRORS.MEAL_FULL,
    });

    const row = rig.h.sqlite
      .prepare('SELECT status FROM meal_invites WHERE id = ?')
      .get(inviteId) as { status: string } | undefined;
    expect(row?.status).toBe('pending');
  });

  it('declines without joining', async () => {
    const rig = makeMealRig();
    const host = await makeHostMeal(rig);
    const viewerId = addUser(rig.h);
    const viewerCookie = await signInHost(rig, viewerId);
    const inviteId = addInviteRow(rig.h, {
      mealId: host.mealId,
      fromUserId: host.hostId,
      toUserId: viewerId,
    });

    const result = data<MealRespondInviteOutput>(
      await call(rig, viewerCookie, 'meals.respondInvite', { inviteId, action: 'decline' }),
    );
    expect(result).toEqual({ mealId: host.mealId, status: 'declined' });

    const row = rig.h.sqlite
      .prepare('SELECT status FROM meal_invites WHERE id = ?')
      .get(inviteId) as { status: string } | undefined;
    expect(row?.status).toBe('declined');
    const member = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(host.mealId, `u:${viewerId}`) as { status: string } | undefined;
    expect(member?.status).not.toBe('joined');
  });
});
