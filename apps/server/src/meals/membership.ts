/**
 * Meal membership writes shared by join, invite, leave and cancel
 * (`rules.md` §8.1, §8.9): member rows, conversation membership and the
 * system lines the chat shows.
 */
import { MEAL_ERRORS, afterLeave, type MealMemberRule } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { conversations, messages } from '../db/schema';
import { createRuntimeIds } from '../ids';
import type { ServerEvent } from '../realtime/events';
import type { Context } from '../trpc/context';
import {
  bumpVersion,
  hubKeyForMemberKey,
  joinedHubKeys,
  joinedMemberKeys,
  mealStateError,
  type LoadedMeal,
  type MealRow,
} from './access';
import { MealFanout } from './fanout';

export interface ProfileRow {
  userId: string;
  displayName: string;
  species: string;
  colour: string;
  hat: string | null;
  acc: string | null;
  titleKey: string;
  gender: string | null;
  schoolId: string | null;
  schoolVerifiedAt: number | null;
  tableRulesAckAt: number | null;
  mockVisible: number;
}

/** The profile fields the meal views read. */
export function profileOf(h: DbHandle, userId: string): ProfileRow | null {
  const row = h.sqlite
    .prepare(
      `SELECT user_id AS userId, display_name AS displayName, species, colour, hat, acc,
              title_key AS titleKey, gender, school_id AS schoolId,
              school_verified_at AS schoolVerifiedAt,
              table_rules_ack_at AS tableRulesAckAt, mock_visible AS mockVisible
         FROM profiles WHERE user_id = ?`,
    )
    .get(userId) as ProfileRow | undefined;
  return row ?? null;
}

/** A user's guest row (nickname and creature pick). */
export interface GuestRow {
  id: string;
  mealId: string;
  nickname: string;
  species: string;
  colour: string;
}

export function guestOf(h: DbHandle, guestId: string): GuestRow | null {
  const row = h.sqlite
    .prepare(
      'SELECT id, meal_id AS mealId, nickname, species, colour FROM meal_guests WHERE id = ?',
    )
    .get(guestId) as GuestRow | undefined;
  return row ?? null;
}

/** The display name of a stored member key (`u:` profile, `g:` nickname). */
export function memberDisplayName(h: DbHandle, memberKey: string): string {
  if (memberKey.startsWith('u:')) {
    return profileOf(h, memberKey.slice(2))?.displayName ?? '使用者';
  }
  return guestOf(h, memberKey.slice(2))?.nickname ?? '訪客';
}

/** The meal's chat conversation id, or null when a fixture forgot to create it. */
export function mealConversationId(h: DbHandle, mealId: string): string | null {
  const row = h.sqlite
    .prepare('SELECT id FROM conversations WHERE meal_id = ? LIMIT 1')
    .get(mealId) as { id: string } | undefined;
  return row?.id ?? null;
}

export interface SystemLine {
  id: string;
  conversationId: string;
  body: string;
  createdAt: number;
}

/** Inserts a system message into the meal chat; null when there is no chat. */
export function insertSystemLine(
  h: DbHandle,
  ids: ReturnType<typeof createRuntimeIds>,
  mealId: string,
  body: string,
  now: number,
): SystemLine | null {
  const conversationId = mealConversationId(h, mealId);
  if (conversationId === null) return null;
  const row: SystemLine = {
    id: ids.next(),
    conversationId,
    body,
    createdAt: now,
  };
  h.db
    .insert(messages)
    .values({
      id: row.id,
      conversationId,
      senderKey: null,
      kind: 'system',
      body,
      clientId: null,
      createdAt: now,
    })
    .run();
  h.db
    .update(conversations)
    .set({ lastMessageAt: now })
    .where(eq(conversations.id, conversationId))
    .run();
  return row;
}

/** The active conversation members' hub keys. */
export function conversationHubKeys(h: DbHandle, conversationId: string): string[] {
  return h.sqlite
    .prepare(
      `SELECT member_key AS memberKey FROM conversation_members
        WHERE conversation_id = ? AND left_at IS NULL`,
    )
    .all(conversationId)
    .map((row) => hubKeyForMemberKey((row as { memberKey: string }).memberKey));
}

/** Queues one `message` event per active conversation member. */
export function fanoutSystemLine(fanout: MealFanout, h: DbHandle, line: SystemLine): void {
  const event: ServerEvent = {
    type: 'message',
    conversationId: line.conversationId,
    message: {
      id: line.id,
      conversationId: line.conversationId,
      senderKey: null,
      kind: 'system',
      body: line.body,
      createdAt: line.createdAt,
    },
  };
  for (const key of conversationHubKeys(h, line.conversationId)) fanout.push(key, event);
}

/** Adds (or re-activates) the guest/user in the meal chat. */
export function ensureConversationMember(
  h: DbHandle,
  conversationId: string | null,
  memberKey: string,
  now: number,
): void {
  if (conversationId === null) return;
  h.sqlite
    .prepare(
      `INSERT INTO conversation_members
         (conversation_id, member_key, last_read_message_id, muted, joined_at, left_at, created_at)
       VALUES (?, ?, NULL, 0, ?, NULL, ?)
       ON CONFLICT(conversation_id, member_key)
       DO UPDATE SET left_at = NULL, joined_at = ?`,
    )
    .run(conversationId, memberKey, now, now, now);
}

/** Marks the member gone from the chat. */
export function leaveConversation(
  h: DbHandle,
  conversationId: string | null,
  memberKey: string,
  now: number,
): void {
  if (conversationId === null) return;
  h.sqlite
    .prepare(
      'UPDATE conversation_members SET left_at = ? WHERE conversation_id = ? AND member_key = ?',
    )
    .run(now, conversationId, memberKey);
}

export type JoinTarget = { userId: string } | { guestId: string };

export function memberKeyOf(target: JoinTarget): string {
  return 'userId' in target ? `u:${target.userId}` : `g:${target.guestId}`;
}

/**
 * Joins (or re-joins) a member: the row is reused, `joined_at` moves to now
 * and the swipe progress is cleared (§8.9), and the chat membership returns.
 */
export function joinMember(h: DbHandle, mealId: string, target: JoinTarget, now: number): string {
  const memberKey = memberKeyOf(target);
  const userId = 'userId' in target ? target.userId : null;
  const guestId = 'guestId' in target ? target.guestId : null;
  const existing = h.sqlite
    .prepare('SELECT role FROM meal_members WHERE meal_id = ? AND member_key = ?')
    .get(mealId, memberKey) as { role: 'host' | 'member' } | undefined;
  if (existing === undefined) {
    h.sqlite
      .prepare(
        `INSERT INTO meal_members
           (meal_id, member_key, user_id, guest_id, role, status, joined_at,
            swipe_done_at, eta_min, eta_at, arrived_at, arrival_method, created_at)
         VALUES (?, ?, ?, ?, 'member', 'joined', ?, NULL, NULL, NULL, NULL, NULL, ?)`,
      )
      .run(mealId, memberKey, userId, guestId, now, now);
  } else {
    h.sqlite
      .prepare(
        `UPDATE meal_members
            SET status = 'joined', joined_at = ?, swipe_done_at = NULL
          WHERE meal_id = ? AND member_key = ?`,
      )
      .run(now, mealId, memberKey);
  }
  h.sqlite
    .prepare('DELETE FROM meal_swipes WHERE meal_id = ? AND member_key = ?')
    .run(mealId, memberKey);
  ensureConversationMember(h, mealConversationId(h, mealId), memberKey, now);
  return memberKey;
}

/** The member rows as the pure `afterLeave` rule sees them. */
export function memberRules(h: DbHandle, mealId: string): MealMemberRule[] {
  const rows = h.sqlite
    .prepare(
      `SELECT member_key AS key, user_id AS userId, role, status,
              joined_at AS joinedAt, swipe_done_at AS swipeDoneAt
         FROM meal_members WHERE meal_id = ? ORDER BY member_key`,
    )
    .all(mealId) as Array<{
    key: string;
    userId: string | null;
    role: 'host' | 'member';
    status: MealMemberRule['status'];
    joinedAt: number;
    swipeDoneAt: number | null;
  }>;
  return rows.map((row) => ({
    key: row.key,
    userId: row.userId,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt,
    finished: row.swipeDoneAt !== null,
  }));
}

/** Applies `afterLeave`'s role/status result; returns the successor host key. */
function applyAfterLeave(h: DbHandle, mealId: string, rules: MealMemberRule[]): string | null {
  for (const rule of rules) {
    h.sqlite
      .prepare('UPDATE meal_members SET role = ?, status = ? WHERE meal_id = ? AND member_key = ?')
      .run(rule.role, rule.status, mealId, rule.key);
  }
  return rules.find((rule) => rule.role === 'host' && rule.status === 'joined')?.key ?? null;
}

export interface TransitionResult {
  version: number;
  fanout: MealFanout;
}

/**
 * Leave (§8.1, §8.9): mark left, hand the host role off, cancel when no
 * signed-in member remains, add the line, then try the leave-triggered
 * decision. The whole call bumps `version` at most once.
 */
export function leaveMeal(
  ctx: Context,
  loaded: LoadedMeal,
  decideAfterLeave: (meal: MealRow) => { version: number; fanout: MealFanout } | null,
): TransitionResult {
  const now = Math.trunc(ctx.clock.now());
  const ids = createRuntimeIds(ctx.clock);
  const { meal, membership } = loaded;
  const leaverKey = membership.memberKey;
  const leaverName = memberDisplayName(ctx.h, leaverKey);
  const before = memberRules(ctx.h, meal.id);
  const result = afterLeave(before, leaverKey);
  applyAfterLeave(ctx.h, meal.id, result.members);
  const successorKey = result.newHostKey;
  if (successorKey !== null) {
    const successor = result.members.find((rule) => rule.key === successorKey);
    if (successor !== undefined && successor.userId !== null) {
      ctx.h.sqlite
        .prepare('UPDATE meals SET host_user_id = ? WHERE id = ?')
        .run(successor.userId, meal.id);
    }
  }
  leaveConversation(ctx.h, mealConversationId(ctx.h, meal.id), leaverKey, now);

  const line = insertSystemLine(ctx.h, ids, meal.id, `${leaverName} 離開了`, now);
  const joinedAfter = joinedMemberKeys(ctx.h, meal.id);
  const noSignedInLeft = !joinedAfter.some((key) => key.startsWith('u:'));

  const baseFanout = new MealFanout(meal.id);
  baseFanout.addRecipients(joinedAfter.map(hubKeyForMemberKey));
  baseFanout.addRecipients([hubKeyForMemberKey(leaverKey)]);
  if (line !== null) fanoutSystemLine(baseFanout, ctx.h, line);

  if (noSignedInLeft) {
    ctx.h.sqlite
      .prepare(`UPDATE meals SET state = 'cancelled', updated_at = ? WHERE id = ?`)
      .run(now, meal.id);
    const version = bumpVersion(ctx.h, meal.id, now);
    return { version, fanout: baseFanout };
  }

  const decision = decideAfterLeave(meal);
  if (decision !== null) {
    // The decision/redeal supersedes the leave transition's own bump.
    decision.fanout.addRecipients([hubKeyForMemberKey(leaverKey)]);
    if (line !== null) fanoutSystemLine(decision.fanout, ctx.h, line);
    return decision;
  }

  const version = bumpVersion(ctx.h, meal.id, now);
  return { version, fanout: baseFanout };
}

/** Host cancel (§8.9): any state but done/cancelled; pending invites expire. */
export function cancelMeal(ctx: Context, loaded: LoadedMeal): TransitionResult {
  const now = Math.trunc(ctx.clock.now());
  const { meal } = loaded;
  if (meal.state === 'done' || meal.state === 'cancelled') {
    mealStateError(MEAL_ERRORS.MEAL_STATE);
  }
  const inviteRows = ctx.h.sqlite
    .prepare(
      `SELECT id, to_user_id AS userId FROM meal_invites
        WHERE meal_id = ? AND status = 'pending'`,
    )
    .all(meal.id) as Array<{ id: string; userId: string }>;
  ctx.h.sqlite
    .prepare(`UPDATE meals SET state = 'cancelled', updated_at = ? WHERE id = ?`)
    .run(now, meal.id);
  ctx.h.sqlite
    .prepare(
      `UPDATE meal_invites SET status = 'expired', responded_at = ?
        WHERE meal_id = ? AND status = 'pending'`,
    )
    .run(now, meal.id);

  const version = bumpVersion(ctx.h, meal.id, now);
  const fanout = new MealFanout(meal.id);
  fanout.addRecipients(joinedHubKeys(ctx.h, meal.id));
  for (const invite of inviteRows) {
    fanout.push(invite.userId, { type: 'invite', inviteId: invite.id, mealId: meal.id });
  }
  return { version, fanout };
}
