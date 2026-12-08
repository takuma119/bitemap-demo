/**
 * WP5.3: 成局, arrivals from visits, and reliability (`rules.md` §11).
 */
import {
  CHENGJU_MIN_ARRIVALS,
  CHENGJU_WINDOW_AFTER_MS,
  CHENGJU_WINDOW_BEFORE_MS,
  RELIABILITY_WINDOW_MEALS,
  nextMealState,
} from '@bitemap/shared';
import { and, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals, visits } from '../db/schema';
import type { EventHub } from '../realtime/hub';
import { earnInTx } from '../rewards/ledger';
import { settleRewardsInTx, type SettledRewards } from '../rewards/levels';
import { DEV_APP_SECRET, deriveKey, type AppKeys } from '../secrets';
import { friendIds } from '../social/relations';
import { hubKeyForMemberKey } from './access';
import { MealFanout } from './fanout';
import { mealRefOf } from './refs';

export interface ChengjuDeps {
  h: DbHandle;
  hub: EventHub;
  keys?: AppKeys;
}

export interface ChengjuResult {
  mealId: string;
  /** True only for the call that moved the meal `decided` → `done`. */
  fired: boolean;
  /** Every member key counted as arrived after this call (sorted). */
  arrivedMemberKeys: string[];
  /** Users credited +40 by THIS call (sorted). */
  creditedUserIds: string[];
}

interface CreditedReward {
  userId: string;
  bites: number;
  xp: number;
  items: string[];
  levelUp: SettledRewards['levelUp'];
}

interface JoinedMemberSnapshot {
  memberKey: string;
  userId: string | null;
  arrivedAt: number | null;
}

function inWindow(at: number, meetAt: number): boolean {
  return at >= meetAt - CHENGJU_WINDOW_BEFORE_MS && at <= meetAt + CHENGJU_WINDOW_AFTER_MS;
}

function mealRefKeyOf(deps: ChengjuDeps): Buffer {
  if (deps.keys !== undefined) return deps.keys.mealRef;
  // Tests construct ChengjuDeps without keys; production must never fall back to DEV_APP_SECRET.
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('chengju: meal-ref key missing');
  }
  return deriveKey(process.env['APP_SECRET'] ?? DEV_APP_SECRET, 'meal-ref');
}

function recipientArrivedKeys(
  h: DbHandle,
  mealRefKey: Buffer,
  mealId: string,
  recipient: JoinedMemberSnapshot,
  arrivedMembers: readonly JoinedMemberSnapshot[],
): string[] {
  const friends = recipient.userId === null ? new Set<string>() : friendIds(h, recipient.userId);
  return arrivedMembers
    .map((m) =>
      m.userId !== null && (m.userId === recipient.userId || friends.has(m.userId))
        ? `u:${m.userId}`
        : mealRefOf(mealRefKey, mealId, m.memberKey),
    )
    .sort();
}

/** Re-evaluates 成局 for one meal at `now`. */
export function evaluateChengju(deps: ChengjuDeps, mealId: string, now: number): ChengjuResult {
  const txOut = deps.h.db.transaction(
    (tx) => {
      const meal = tx
        .select({
          id: meals.id,
          state: meals.state,
          placeId: meals.placeId,
          meetAt: meals.meetAt,
          version: meals.version,
        })
        .from(meals)
        .where(eq(meals.id, mealId))
        .get();

      if (
        meal === undefined ||
        meal.placeId === null ||
        (meal.state !== 'decided' && meal.state !== 'done')
      ) {
        return {
          result: {
            mealId,
            fired: false,
            arrivedMemberKeys: [] as string[],
            creditedUserIds: [] as string[],
          },
          shouldEmit: false,
          version: meal?.version ?? 0,
          joined: [] as JoinedMemberSnapshot[],
          arrivedMembers: [] as JoinedMemberSnapshot[],
          rewards: [] as CreditedReward[],
        };
      }

      const winStart = meal.meetAt - CHENGJU_WINDOW_BEFORE_MS;
      const winEnd = meal.meetAt + CHENGJU_WINDOW_AFTER_MS;

      const joined: JoinedMemberSnapshot[] = tx
        .select({
          memberKey: mealMembers.memberKey,
          userId: mealMembers.userId,
          arrivedAt: mealMembers.arrivedAt,
        })
        .from(mealMembers)
        .where(and(eq(mealMembers.mealId, mealId), eq(mealMembers.status, 'joined')))
        .all();

      const arrivedMembers: JoinedMemberSnapshot[] = [];
      for (const member of joined) {
        if (member.arrivedAt !== null && inWindow(member.arrivedAt, meal.meetAt)) {
          arrivedMembers.push(member);
          continue;
        }
        if (member.userId === null) continue;

        // Scan for a dwelling/counted visit at P inside W (spoofed included).
        const visit = tx
          .select({ id: visits.id, arrivedAt: visits.arrivedAt })
          .from(visits)
          .where(
            and(
              eq(visits.userId, member.userId),
              eq(visits.placeId, meal.placeId),
              inArray(visits.status, ['dwelling', 'counted']),
              gte(visits.arrivedAt, winStart),
              lte(visits.arrivedAt, winEnd),
            ),
          )
          .orderBy(visits.arrivedAt, visits.id)
          .limit(1)
          .get();

        if (visit === undefined) continue;

        if (member.arrivedAt === null) {
          tx.update(mealMembers)
            .set({ arrivedAt: visit.arrivedAt, arrivalMethod: 'gps' })
            .where(
              and(
                eq(mealMembers.mealId, mealId),
                eq(mealMembers.memberKey, member.memberKey),
                isNull(mealMembers.arrivedAt),
              ),
            )
            .run();
        }

        tx.update(visits)
          .set({ mealId })
          .where(and(eq(visits.id, visit.id), isNull(visits.mealId)))
          .run();

        arrivedMembers.push({ ...member, arrivedAt: visit.arrivedAt });
      }

      const arrivedMemberKeys = arrivedMembers.map((m) => m.memberKey).sort();
      if (arrivedMembers.length < CHENGJU_MIN_ARRIVALS) {
        return {
          result: {
            mealId,
            fired: false,
            arrivedMemberKeys,
            creditedUserIds: [] as string[],
          },
          shouldEmit: false,
          version: meal.version,
          joined,
          arrivedMembers,
          rewards: [] as CreditedReward[],
        };
      }

      let fired = false;
      let version = meal.version;

      if (meal.state === 'decided') {
        const next = nextMealState(meal.state, 'chengju');
        if (next === 'done') {
          const res = tx
            .update(meals)
            .set({
              state: 'done',
              version: sql`${meals.version} + 1`,
              updatedAt: now,
            })
            .where(and(eq(meals.id, mealId), eq(meals.state, 'decided')))
            .run();
          if (res.changes > 0) {
            fired = true;
            version += 1;
          }
        }
      }

      const creditedUserIds: string[] = [];
      const rewards: CreditedReward[] = [];
      for (const member of arrivedMembers) {
        if (member.userId === null) continue;
        const earn = earnInTx(tx, {
          userId: member.userId,
          reason: 'chengju',
          refType: 'meal',
          refId: mealId,
          now,
        });
        if (!earn.duplicate) {
          const settled = settleRewardsInTx(tx, member.userId, earn.xp, now);
          creditedUserIds.push(member.userId);
          rewards.push({
            userId: member.userId,
            bites: earn.bites + settled.levelUpBites,
            xp: earn.xp,
            items: settled.items,
            levelUp: settled.levelUp,
          });
        }
      }
      creditedUserIds.sort();

      if (!fired && creditedUserIds.length > 0) {
        tx.update(meals)
          .set({
            version: sql`${meals.version} + 1`,
            updatedAt: now,
          })
          .where(eq(meals.id, mealId))
          .run();
        version += 1;
      }

      const shouldEmit = fired || creditedUserIds.length > 0;
      return {
        result: {
          mealId,
          fired,
          arrivedMemberKeys,
          creditedUserIds,
        },
        shouldEmit,
        version,
        joined,
        arrivedMembers,
        rewards,
      };
    },
    { behavior: 'immediate' },
  );

  if (txOut.shouldEmit) {
    const mealRefKey = mealRefKeyOf(deps);
    const fanout = new MealFanout(mealId);
    fanout.addRecipients(txOut.joined.map((m) => hubKeyForMemberKey(m.memberKey)));

    for (const recipient of txOut.joined) {
      fanout.push(hubKeyForMemberKey(recipient.memberKey), {
        type: 'meal.chengju',
        mealId,
        arrivedMemberKeys: recipientArrivedKeys(
          deps.h,
          mealRefKey,
          mealId,
          recipient,
          txOut.arrivedMembers,
        ),
      });
    }

    for (const r of txOut.rewards) {
      fanout.push(r.userId, {
        type: 'rewards',
        bites: r.bites,
        xp: r.xp,
        items: r.items,
        ...(r.levelUp !== null ? { levelUp: r.levelUp } : {}),
      });
    }

    fanout.publish(deps.hub, txOut.version);
  }

  return txOut.result;
}

/**
 * Called by VisitService when a visit enters (and after switchPlace): marks the
 * user arrived in every joined meal at `placeId` whose window holds `arrivedAt`,
 * links `visits.meal_id`, then evaluates each.
 */
export function recordVisitArrival(
  deps: ChengjuDeps,
  input: {
    userId: string;
    visitId: string;
    placeId: string;
    arrivedAt: number;
    now: number;
  },
): ChengjuResult[] {
  const memberKey = `u:${input.userId}`;
  const matchingMeals = deps.h.sqlite
    .prepare(
      `SELECT m.id AS id
         FROM meals m
         JOIN meal_members mm ON mm.meal_id = m.id
        WHERE m.place_id = ?
          AND m.state IN ('decided', 'done')
          AND mm.member_key = ?
          AND mm.status = 'joined'
          AND ? >= m.meet_at - ?
          AND ? <= m.meet_at + ?
        ORDER BY m.meet_at ASC, m.id ASC`,
    )
    .all(
      input.placeId,
      memberKey,
      input.arrivedAt,
      CHENGJU_WINDOW_BEFORE_MS,
      input.arrivedAt,
      CHENGJU_WINDOW_AFTER_MS,
    ) as Array<{ id: string }>;

  const results: ChengjuResult[] = [];
  for (const row of matchingMeals) {
    deps.h.sqlite
      .prepare(
        `UPDATE meal_members
            SET arrived_at = ?, arrival_method = 'gps'
          WHERE meal_id = ? AND member_key = ? AND arrived_at IS NULL`,
      )
      .run(input.arrivedAt, row.id, memberKey);

    deps.h.sqlite
      .prepare(`UPDATE visits SET meal_id = ? WHERE id = ? AND meal_id IS NULL`)
      .run(row.id, input.visitId);

    results.push(evaluateChengju(deps, row.id, input.now));
  }

  return results;
}

/** §11.3 「赴約 a/b」. `null` when `b = 0`. */
export function reliabilityFor(
  h: DbHandle,
  userId: string,
): { arrived: number; total: number } | null {
  const rows = h.sqlite
    .prepare(
      `SELECT m.meet_at AS meetAt, mm.arrived_at AS arrivedAt
         FROM meal_members mm
         JOIN meals m ON m.id = mm.meal_id
        WHERE mm.user_id = ?
          AND mm.status = 'joined'
          AND m.decided_at IS NOT NULL
          AND m.state IN ('done', 'expired')
        ORDER BY m.meet_at DESC, m.id DESC
        LIMIT ?`,
    )
    .all(userId, RELIABILITY_WINDOW_MEALS) as Array<{ meetAt: number; arrivedAt: number | null }>;

  if (rows.length === 0) return null;

  let arrived = 0;
  for (const row of rows) {
    if (row.arrivedAt !== null && inWindow(row.arrivedAt, row.meetAt)) {
      arrived += 1;
    }
  }
  return { arrived, total: rows.length };
}

/** Batch §11.3 reliability for many users in one query (avoids N+1 in presence.snapshot). */
export function reliabilityForUsers(
  h: DbHandle,
  userIds: readonly string[],
): Map<string, { arrived: number; total: number }> {
  const result = new Map<string, { arrived: number; total: number }>();
  if (userIds.length === 0) return result;

  const uniqueIds = [...new Set(userIds)];
  const rows = h.sqlite
    .prepare(
      `SELECT mm.user_id AS userId,
              m.meet_at AS meetAt,
              mm.arrived_at AS arrivedAt
         FROM meals m
         JOIN meal_members mm ON mm.meal_id = m.id
        WHERE m.decided_at IS NOT NULL
          AND m.state IN ('done', 'expired')
          AND mm.status = 'joined'
          AND mm.user_id IN (SELECT value FROM json_each(?))
        ORDER BY mm.user_id ASC, m.meet_at DESC, m.id DESC`,
    )
    .all(JSON.stringify(uniqueIds)) as Array<{
    userId: string;
    meetAt: number;
    arrivedAt: number | null;
  }>;

  for (const row of rows) {
    let entry = result.get(row.userId);
    if (entry === undefined) {
      entry = { arrived: 0, total: 0 };
      result.set(row.userId, entry);
    }
    if (entry.total >= RELIABILITY_WINDOW_MEALS) continue;
    entry.total += 1;
    if (row.arrivedAt !== null && inWindow(row.arrivedAt, row.meetAt)) {
      entry.arrived += 1;
    }
  }
  return result;
}
