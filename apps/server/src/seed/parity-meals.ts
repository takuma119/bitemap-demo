/**
 * Extra parity rows for the WP4.3 meal screens: a fixed guest link for the
 * 午餐四人組 meal so the LINE 訪客 page can be compared against v5's `guest`
 * screen. It only ADDS a `meal_links` row.
 *
 * The token is the raw share string; `meal_links` stores its sha256 hex, the
 * same hash `apps/server/src/meals/guests.ts` uses. The parity e2e spec carries
 * the same literal (it cannot import server internals).
 */
import { GUEST_LINK_TTL_AFTER_MEET_MS } from '@bitemap/shared';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealLinks, meals } from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

/** The raw token the parity `guest` spec opens `/j/<token>` with. */
export const PARITY_GUEST_TOKEN = 'parity-guest-link';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function seedParityMeals(tx: DbTransaction, now: number): void {
  const meal = tx
    .select({ id: meals.id, meetAt: meals.meetAt, hostUserId: meals.hostUserId })
    .from(meals)
    .where(eq(meals.title, '午餐四人組'))
    .get();
  if (meal === undefined) throw new Error('parity seed needs the 午餐四人組 meal');

  tx.insert(mealLinks)
    .values({
      tokenHash: hashToken(PARITY_GUEST_TOKEN),
      mealId: meal.id,
      createdBy: meal.hostUserId,
      expiresAt: meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS,
      createdAt: now,
    })
    .run();
}
