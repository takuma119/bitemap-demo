/**
 * Parity rows for the Bites screen (WP5.4): 小晴 checked in on the 4 Taipei
 * days before the parity date (streak indices 1–4), not today, so v5's state
 * (連續第 5 天, 簽到 +10) renders. Check-in rows only; their Bites are already
 * reflected in the seeded 1,250 balance.
 */
import { addDays, taipeiDay, taipeiTimeAt } from '@bitemap/shared';

import type { DbHandle } from '../db';
import { checkins } from '../db/schema';

export function seedParityBites(h: DbHandle, meId: string, now: number): void {
  const today = taipeiDay(now);
  for (let streakIndex = 1; streakIndex <= 4; streakIndex++) {
    const day = addDays(today, streakIndex - 5);
    h.db
      .insert(checkins)
      .values({
        userId: meId,
        day,
        streakIndex,
        createdAt: taipeiTimeAt(day, 12 * 60),
      })
      .run();
  }
}
