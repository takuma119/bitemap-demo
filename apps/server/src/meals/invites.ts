/**
 * Invites (§8.8, §8.9): the skip rules, `invitesForMe` and `respondInvite`.
 */
import { HOUR_MS, MEAL_ERRORS, taipeiDay, type MealInvitesForMeOutput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import { formatTaipeiHHMM, notify } from '../notifications/notify';
import { dailyAlias } from '../privacy/alias';
import { areFriends, isBlockedEitherWay } from '../social/relations';
import type { Context } from '../trpc/context';
import {
  bumpVersion,
  hidesMockMeal,
  joinedHubKeys,
  joinedMemberKeys,
  joinedUserIds,
  mealCaller,
  readMeal,
  runtimeOf,
  type LoadedMeal,
  type MealRow,
} from './access';
import { MealFanout } from './fanout';
import { fanoutSystemLine, insertSystemLine, joinMember, memberDisplayName } from './membership';

function inviteGone(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: MEAL_ERRORS.MEAL_INVITE_GONE });
}

interface InviteEligibility {
  capacity: number;
  /** Joined members including guests (capacity counts them, §8.1). */
  joinedCount: number;
  joinedUserIds: readonly string[];
  joinedMemberIds: ReadonlySet<string>;
  pendingInviteeIds: ReadonlySet<string>;
  pendingCount: number;
}

/** The §8.9 skip rules; returns the input order split into invited + skipped. */
export function selectInvitees(
  h: DbHandle,
  inviterId: string,
  desired: readonly string[],
  eligibility: InviteEligibility,
): { invited: string[]; skipped: string[] } {
  const invited: string[] = [];
  const skipped: string[] = [];
  let pending = eligibility.pendingCount;
  const freeSeats = Math.max(0, eligibility.capacity - eligibility.joinedCount);
  for (const userId of desired) {
    if (userId === inviterId) {
      skipped.push(userId);
      continue;
    }
    if (!areFriends(h, inviterId, userId)) {
      skipped.push(userId);
      continue;
    }
    if (eligibility.joinedMemberIds.has(userId)) {
      skipped.push(userId);
      continue;
    }
    if (eligibility.pendingInviteeIds.has(userId)) {
      skipped.push(userId);
      continue;
    }
    if (eligibility.joinedUserIds.some((joined) => isBlockedEitherWay(h, joined, userId))) {
      skipped.push(userId);
      continue;
    }
    if (pending >= freeSeats) {
      skipped.push(userId);
      continue;
    }
    invited.push(userId);
    pending += 1;
  }
  return { invited, skipped };
}

function joinedUserIdsSet(h: DbHandle, mealId: string): Set<string> {
  const rows = h.sqlite
    .prepare(
      `SELECT user_id AS userId FROM meal_members
        WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL`,
    )
    .all(mealId) as Array<{ userId: string }>;
  return new Set(rows.map((row) => row.userId));
}

function pendingInvitees(h: DbHandle, mealId: string): Set<string> {
  const rows = h.sqlite
    .prepare(
      `SELECT to_user_id AS userId FROM meal_invites WHERE meal_id = ? AND status = 'pending'`,
    )
    .all(mealId) as Array<{ userId: string }>;
  return new Set(rows.map((row) => row.userId));
}

/** Creates the pending invite rows for an already-validated list. */
export function insertInvites(
  h: DbHandle,
  ids: ReturnType<typeof createRuntimeIds>,
  mealId: string,
  fromUserId: string,
  toUserIds: readonly string[],
  now: number,
): Array<{ inviteId: string; userId: string }> {
  const created: Array<{ inviteId: string; userId: string }> = [];
  for (const userId of toUserIds) {
    const inviteId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO meal_invites
           (id, meal_id, from_user_id, to_user_id, note, status, responded_at, created_at)
         VALUES (?, ?, ?, ?, NULL, 'pending', NULL, ?)`,
      )
      .run(inviteId, mealId, fromUserId, userId, now);
    created.push({ inviteId, userId });
  }
  return created;
}

/** The joined-only eligibility snapshot of a meal. */
export function eligibilityOf(h: DbHandle, meal: MealRow): InviteEligibility {
  const pending = pendingInvitees(h, meal.id);
  return {
    capacity: meal.capacity,
    joinedCount: joinedMemberKeys(h, meal.id).length,
    joinedUserIds: joinedUserIds(h, meal.id),
    joinedMemberIds: joinedUserIdsSet(h, meal.id),
    pendingInviteeIds: pending,
    pendingCount: pending.size,
  };
}

/** Notifies each newly invited user (`rules.md` §19 Meal invite). */
export function notifyMealInvites(
  ctx: Context,
  mealId: string,
  inviterId: string,
  meetAt: number,
  inviteeUserIds: readonly string[],
): void {
  if (inviteeUserIds.length === 0) return;
  const rt = runtimeOf(ctx);
  const now = Math.trunc(ctx.clock.now());
  const day = taipeiDay(now);
  const displayName = memberDisplayName(ctx.h, `u:${inviterId}`);
  const alias = dailyAlias(inviterId, day, rt.keys.alias);
  const hhmm = formatTaipeiHHMM(meetAt);

  for (const inviteeId of inviteeUserIds) {
    const name = areFriends(ctx.h, inviterId, inviteeId) ? displayName : alias;
    void notify(
      { h: ctx.h, hub: ctx.hub, clock: ctx.clock, push: ctx.push ?? null, mockWorld: rt.mockWorld },
      {
        userId: inviteeId,
        actorId: inviterId,
        kind: 'meal.invite',
        refType: 'meal',
        refId: mealId,
        body: `${name} 邀你 ${hhmm} 吃飯`,
      },
    );
  }
}

/** `meals.invite` (§8.9): a joined user member invites friends. */
export function inviteAction(
  ctx: Context,
  loaded: LoadedMeal,
  userIds: readonly string[],
): {
  invited: string[];
  skipped: string[];
} {
  const now = Math.trunc(ctx.clock.now());
  const caller = mealCaller(ctx);
  const inviterId = caller.userId;
  if (inviterId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const selection = selectInvitees(ctx.h, inviterId, userIds, eligibilityOf(ctx.h, loaded.meal));
  if (selection.invited.length === 0) return selection;

  const ids = createRuntimeIds(ctx.clock);
  const created = ctx.h.sqlite.transaction(() =>
    insertInvites(ctx.h, ids, loaded.meal.id, inviterId, selection.invited, now),
  )();
  const version = bumpVersion(ctx.h, loaded.meal.id, now);
  const fanout = new MealFanout(loaded.meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, loaded.meal.id));
  for (const invite of created) {
    fanout.push(invite.userId, {
      type: 'invite',
      inviteId: invite.inviteId,
      mealId: loaded.meal.id,
    });
  }
  fanout.publish(ctx.hub, version);
  notifyMealInvites(
    ctx,
    loaded.meal.id,
    inviterId,
    loaded.meal.meetAt,
    created.map((c) => c.userId),
  );
  return selection;
}

/** `meals.invitesForMe` (§8.9). */
type InviteFrom = MealInvitesForMeOutput['items'][number]['from'];

export function invitesForMe(
  ctx: Context,
  input: { cursor?: string | undefined; limit?: number | undefined },
): MealInvitesForMeOutput {
  const rt = runtimeOf(ctx);
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const now = Math.trunc(ctx.clock.now());
  const rows = ctx.h.sqlite
    .prepare(
      `SELECT i.id AS inviteId, i.meal_id AS mealId, i.from_user_id AS fromUserId,
              i.note, i.created_at AS createdAt,
              m.meet_at AS meetAt, m.meet_label AS meetLabel, m.place_id AS placeId,
              m.is_mock AS isMock, m.capacity, m.state
         FROM meal_invites i
         JOIN meals m ON m.id = i.meal_id
        WHERE i.to_user_id = ? AND i.status = 'pending'
          AND m.state IN ('choosing', 'decided')
          AND m.meet_at > ?
        ORDER BY i.created_at DESC, i.id DESC`,
    )
    .all(caller.userId, now) as Array<{
    inviteId: string;
    mealId: string;
    fromUserId: string;
    note: string | null;
    createdAt: number;
    meetAt: number;
    meetLabel: string;
    placeId: string | null;
    isMock: number;
    capacity: number;
    state: MealRow['state'];
  }>;

  const hides = hidesMockMeal(rt, caller.userId);
  const items: MealInvitesForMeOutput['items'] = [];
  for (const row of rows) {
    if (hides && row.isMock === 1) continue;
    if (blockedWithAnyJoined(ctx.h, row.mealId, caller.userId)) continue;
    const from = ctx.h.sqlite
      .prepare(
        `SELECT user_id AS userId, display_name AS name, species, colour, hat, acc
           FROM profiles WHERE user_id = ?`,
      )
      .get(row.fromUserId) as InviteFrom | undefined;
    if (from === undefined) continue;
    const placeName =
      row.placeId === null
        ? null
        : ((
            ctx.h.sqlite.prepare('SELECT name FROM places WHERE id = ?').get(row.placeId) as
              { name: string } | undefined
          )?.name ?? null);
    items.push({
      inviteId: row.inviteId,
      mealId: row.mealId,
      from,
      meetAt: row.meetAt,
      meetLabel: row.meetLabel,
      placeName,
      note: row.note,
      createdAt: row.createdAt,
      hoursLeft: Math.ceil((row.meetAt - now) / HOUR_MS),
    });
  }
  const limit = input.limit ?? 20;
  const page = items.slice(0, limit);
  const hasMore = items.length > page.length;
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor: hasMore && last !== undefined ? `${last.createdAt}|${last.inviteId}` : null,
  };
}

function blockedWithAnyJoined(h: DbHandle, mealId: string, userId: string): boolean {
  const joined = joinedUserIdsSet(h, mealId);
  for (const other of joined) {
    if (isBlockedEitherWay(h, userId, other)) return true;
  }
  return false;
}

/** `meals.respondInvite` (§8.9). */
export function respondInvite(
  ctx: Context,
  inviteId: string,
  action: 'accept' | 'decline',
): { mealId: string; status: 'joined' | 'declined' } {
  const caller = mealCaller(ctx);
  if (caller.userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const invite = ctx.h.sqlite
    .prepare(
      `SELECT id, meal_id AS mealId, from_user_id AS fromUserId, to_user_id AS toUserId,
              status, created_at AS createdAt
         FROM meal_invites WHERE id = ?`,
    )
    .get(inviteId) as
    | {
        id: string;
        mealId: string;
        fromUserId: string;
        toUserId: string;
        status: string;
        createdAt: number;
      }
    | undefined;
  if (invite === undefined || invite.toUserId !== caller.userId || invite.status !== 'pending') {
    inviteGone();
  }
  const meal = readMeal(ctx.h, invite.mealId);
  if (meal === undefined || (meal.state !== 'choosing' && meal.state !== 'decided')) {
    inviteGone();
  }
  if (blockedWithAnyJoined(ctx.h, meal.id, caller.userId)) inviteGone();

  const now = Math.trunc(ctx.clock.now());
  const joinedCount = joinedMemberKeys(ctx.h, meal.id).length;

  if (action === 'decline') {
    ctx.h.sqlite
      .prepare(`UPDATE meal_invites SET status = 'declined', responded_at = ? WHERE id = ?`)
      .run(now, inviteId);
    upsertDeclinedMember(ctx.h, meal.id, caller.userId, now);
    const version = bumpVersion(ctx.h, meal.id, now);
    const fanout = new MealFanout(meal.id);
    fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
    fanout.addRecipients([caller.userId]);
    fanout.publish(ctx.hub, version);
    return { mealId: meal.id, status: 'declined' };
  }

  if (joinedCount >= meal.capacity) {
    throw new TRPCError({ code: 'CONFLICT', message: MEAL_ERRORS.MEAL_FULL });
  }
  ctx.h.sqlite
    .prepare(`UPDATE meal_invites SET status = 'accepted', responded_at = ? WHERE id = ?`)
    .run(now, inviteId);
  const memberKey = joinMember(ctx.h, meal.id, { userId: caller.userId }, now);
  const version = bumpVersion(ctx.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
  const line = insertSystemLine(
    ctx.h,
    createRuntimeIds(ctx.clock),
    meal.id,
    `${memberDisplayName(ctx.h, memberKey)} 加入了`,
    now,
  );
  if (line !== null) fanoutSystemLine(fanout, ctx.h, line);
  fanout.publish(ctx.hub, version);
  return { mealId: meal.id, status: 'joined' };
}

function upsertDeclinedMember(h: DbHandle, mealId: string, userId: string, now: number): void {
  h.sqlite
    .prepare(
      `INSERT INTO meal_members
         (meal_id, member_key, user_id, guest_id, role, status, joined_at,
          swipe_done_at, eta_min, eta_at, arrived_at, arrival_method, created_at)
       VALUES (?, ?, ?, NULL, 'member', 'declined', ?, NULL, NULL, NULL, NULL, NULL, ?)
       ON CONFLICT(meal_id, member_key) DO UPDATE SET status = 'declined'`,
    )
    .run(mealId, `u:${userId}`, userId, now, now);
}
