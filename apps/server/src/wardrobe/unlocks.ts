import { ITEM_CATALOG, levelForXp } from '@bitemap/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals, places, profiles, userItems, visits } from '../db/schema';
import type { EventHub } from '../realtime/hub';
import type { Tx } from '../rewards/ledger';

export interface UnlockProgress {
  cuisineStamps: Map<string, number>;
  mealsDone: number;
  level: number;
}

export function readUnlockProgress(
  db: Pick<Tx, 'select'>,
  userId: string,
  totalXp?: number,
): UnlockProgress {
  let xp = totalXp;
  if (xp === undefined) {
    const prof = db
      .select({ totalXp: profiles.totalXp })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .all()[0];
    xp = prof?.totalXp ?? 0;
  }

  const stampRows = db
    .select({
      cuisine: places.category,
      count: sql<number>`COUNT(DISTINCT ${visits.placeId})`,
    })
    .from(visits)
    .innerJoin(places, eq(places.id, visits.placeId))
    .where(and(eq(visits.userId, userId), eq(visits.status, 'counted')))
    .groupBy(places.category)
    .all();

  const cuisineStamps = new Map<string, number>();
  for (const row of stampRows) {
    cuisineStamps.set(row.cuisine, row.count);
  }

  const mealRow = db
    .select({
      count: sql<number>`COUNT(DISTINCT ${meals.id})`,
    })
    .from(mealMembers)
    .innerJoin(meals, eq(meals.id, mealMembers.mealId))
    .where(
      and(
        eq(mealMembers.userId, userId),
        eq(meals.state, 'done'),
        isNotNull(mealMembers.arrivedAt),
      ),
    )
    .all()[0];

  return {
    cuisineStamps,
    mealsDone: mealRow?.count ?? 0,
    level: levelForXp(xp).level,
  };
}

export function grantUnlocksInTx(tx: Tx, userId: string, now: number): string[] {
  const nowTrunc = Math.trunc(now);
  const progress = readUnlockProgress(tx, userId);
  const granted: string[] = [];

  for (const item of ITEM_CATALOG) {
    if (item.unlock === null) continue;

    let satisfied = false;
    let source: 'unlock' | 'reward' = 'unlock';

    switch (item.unlock.kind) {
      case 'cuisine_stamps':
        satisfied = (progress.cuisineStamps.get(item.unlock.cuisine) ?? 0) >= item.unlock.count;
        source = 'unlock';
        break;
      case 'meals_done':
        satisfied = progress.mealsDone >= item.unlock.count;
        source = 'unlock';
        break;
      case 'level':
        satisfied = progress.level >= item.unlock.level;
        source = 'reward';
        break;
    }

    if (!satisfied) continue;

    const res = tx
      .insert(userItems)
      .values({
        userId,
        itemId: item.id,
        source,
        acquiredAt: nowTrunc,
        createdAt: nowTrunc,
      })
      .onConflictDoNothing()
      .run();

    if (res.changes > 0) {
      granted.push(item.id);
    }
  }

  return granted;
}

// Callers to add: WP5.3 (after a meal becomes 'done'), WP5.5 (after a level-up).
export function runUnlocks(
  deps: { h: DbHandle; hub: EventHub },
  userId: string,
  now: number,
): string[] {
  const granted = deps.h.db.transaction((tx) => grantUnlocksInTx(tx, userId, now), {
    behavior: 'immediate',
  });

  if (granted.length > 0) {
    deps.hub.publishToUser(userId, {
      type: 'rewards',
      bites: 0,
      xp: 0,
      items: granted,
    });
  }

  return granted;
}
