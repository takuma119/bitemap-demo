/**
 * The demo clock's effect on one user's dwell timer (`rules.md` §18).
 */
import { dwellMsFor } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles } from '../db/schema';

/**
 * `DWELL_MS ÷ the user's profiles.clock_speed` (1 or 16): 180 s normally,
 * 11.25 s on the ×16 demo clock. Other users' visits are unaffected.
 */
export function dwellMsForUser(h: DbHandle, userId: string): number {
  const row = h.db
    .select({ clockSpeed: profiles.clockSpeed })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  return dwellMsFor(row?.clockSpeed ?? 1);
}
