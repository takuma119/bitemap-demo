/**
 * Meal caller identity and the §8.9 404-before-403 access order.
 *
 * The caller is the signed-in user (`u:<id>`), else the guest cookie's guest
 * (`g:<id>`). A meal that exists but is not the caller's answers exactly like
 * a nonexistent one: `NOT_FOUND` / `MEAL_NOT_FOUND`.
 */
import { MEAL_ERRORS, type Clock } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals } from '../db/schema';
import type { JobRunner } from '../jobs/runner';
import type { PushTransport } from '../notifications/notify';
import type { EventHub } from '../realtime/hub';
import type { AppKeys } from '../secrets';
import type { Context } from '../trpc/context';

export type MealRow = typeof meals.$inferSelect;
export type MealMemberRow = typeof mealMembers.$inferSelect;

export interface MealCaller {
  kind: 'user' | 'guest';
  userId: string | null;
  guestId: string | null;
  /** `u:<id>` or `g:<id>`. */
  memberKey: string;
  /** The hub key events go to: the user id, or `g:<guestId>`. */
  hubKey: string;
  /** The meal a guest cookie is scoped to (`null` for a signed-in user). */
  guestMealId: string | null;
}

/** The caller as §8.9 defines it; the signed-in user wins over a guest cookie. */
export function mealCaller(ctx: Context): MealCaller {
  if (ctx.userId !== null) {
    return {
      kind: 'user',
      userId: ctx.userId,
      guestId: null,
      memberKey: `u:${ctx.userId}`,
      hubKey: ctx.userId,
      guestMealId: null,
    };
  }
  if (ctx.guest !== null) {
    return {
      kind: 'guest',
      userId: null,
      guestId: ctx.guest.guestId,
      memberKey: `g:${ctx.guest.guestId}`,
      hubKey: `g:${ctx.guest.guestId}`,
      guestMealId: ctx.guest.mealId,
    };
  }
  throw new TRPCError({ code: 'UNAUTHORIZED' });
}

/** The hub key for a stored member key. */
export function hubKeyForMemberKey(memberKey: string): string {
  return memberKey.startsWith('u:') ? memberKey.slice(2) : memberKey;
}

/** The app keys, or an internal error when a hand-built context omitted them. */
export function appKeys(ctx: Context): AppKeys {
  if (ctx.keys === undefined) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'missing app keys' });
  }
  return ctx.keys;
}

/** Everything a meal transition or a job handler needs, without a request. */
export interface MealRuntime {
  h: DbHandle;
  hub: EventHub;
  keys: AppKeys;
  clock: Clock;
  mockWorld: boolean;
  push?: PushTransport | null;
  jobs?: JobRunner;
}

export function runtimeOf(ctx: Context): MealRuntime {
  return {
    h: ctx.h,
    hub: ctx.hub,
    keys: appKeys(ctx),
    clock: ctx.clock,
    mockWorld: ctx.mockWorld ?? true,
    push: ctx.push ?? null,
    jobs: ctx.jobs,
  };
}

/** True when the viewer must not see a mock meal (示範資料 off / MOCK_WORLD off). */
export function hidesMockMeal(rt: MealRuntime, viewerId: string | null): boolean {
  if (!rt.mockWorld) return true;
  if (viewerId === null) return false;
  const row = rt.h.sqlite
    .prepare('SELECT mock_visible AS mockVisible FROM profiles WHERE user_id = ?')
    .get(viewerId) as { mockVisible: number } | undefined;
  return row?.mockVisible === 0;
}

/** The §8.9 identical-for-everyone 404. */
export function mealNotFound(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: MEAL_ERRORS.MEAL_NOT_FOUND });
}

export function mealStateError(message = MEAL_ERRORS.MEAL_STATE): never {
  throw new TRPCError({ code: 'CONFLICT', message });
}

export function mealHostOnly(): never {
  throw new TRPCError({ code: 'FORBIDDEN', message: MEAL_ERRORS.MEAL_HOST_ONLY });
}

export interface LoadedMeal {
  meal: MealRow;
  membership: MealMemberRow;
}

/** Loads the meal and the caller's joined membership; anything else is a 404. */
export function loadJoinedMeal(ctx: Context, mealId: string): LoadedMeal {
  const caller = mealCaller(ctx);
  if (caller.guestMealId !== null && caller.guestMealId !== mealId) mealNotFound();
  const meal = ctx.h.db.select().from(meals).where(eq(meals.id, mealId)).get();
  if (meal === undefined) mealNotFound();
  const membership = ctx.h.db
    .select()
    .from(mealMembers)
    .where(
      and(
        eq(mealMembers.mealId, mealId),
        eq(mealMembers.memberKey, caller.memberKey),
        eq(mealMembers.status, 'joined'),
      ),
    )
    .get();
  if (membership === undefined) mealNotFound();
  return { meal, membership };
}

/** Host-only procedures: after the 404 membership check, a non-host gets 403. */
export function requireHost(membership: MealMemberRow): void {
  if (membership.role !== 'host') mealHostOnly();
}

/** The meal row, or undefined when it vanished. */
export function readMeal(h: DbHandle, mealId: string): MealRow | undefined {
  return h.db.select().from(meals).where(eq(meals.id, mealId)).get();
}

/** The current stored version of a meal. */
export function readVersion(h: DbHandle, mealId: string): number {
  const row = h.db.select({ version: meals.version }).from(meals).where(eq(meals.id, mealId)).get();
  if (row === undefined) throw new Error(`meal not found: ${mealId}`);
  return row.version;
}

/** Bumps `version` by one and `updated_at`; returns the new version. */
export function bumpVersion(h: DbHandle, mealId: string, now: number): number {
  h.sqlite
    .prepare('UPDATE meals SET version = version + 1, updated_at = ? WHERE id = ?')
    .run(now, mealId);
  return readVersion(h, mealId);
}

/** Joined member keys (`u:`/`g:`), host first, then join time, then key. */
export function joinedMemberKeys(h: DbHandle, mealId: string): string[] {
  const rows = h.sqlite
    .prepare(
      `SELECT member_key AS memberKey, role, joined_at AS joinedAt
         FROM meal_members
        WHERE meal_id = ? AND status = 'joined'
        ORDER BY CASE WHEN role = 'host' THEN 0 ELSE 1 END, joined_at, member_key`,
    )
    .all(mealId) as Array<{ memberKey: string; role: string; joinedAt: number }>;
  return rows.map((row) => row.memberKey);
}

/** Joined user ids (guests excluded). */
export function joinedUserIds(h: DbHandle, mealId: string): string[] {
  return h.sqlite
    .prepare(
      `SELECT user_id AS userId FROM meal_members
        WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL
        ORDER BY joined_at, member_key`,
    )
    .all(mealId)
    .map((row) => (row as { userId: string }).userId);
}

/** All member keys of a meal, any status. */
export function allMemberKeys(h: DbHandle, mealId: string): string[] {
  return h.sqlite
    .prepare('SELECT member_key AS memberKey FROM meal_members WHERE meal_id = ?')
    .all(mealId)
    .map((row) => (row as { memberKey: string }).memberKey);
}

/** The hub keys of everyone joined to a meal after a transition. */
export function joinedHubKeys(h: DbHandle, mealId: string): string[] {
  return joinedMemberKeys(h, mealId).map(hubKeyForMemberKey);
}
