/**
 * The demo clock's effect on one user's dwell timer (`rules.md` §18).
 */
import { STAGE_DEMO_DWELL_MS, dwellMsFor } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles } from '../db/schema';

export { STAGE_DEMO_DWELL_MS };

/** True when `DEMO_SCENARIO` is on: the explicit flag wins, else the process env. */
export function demoScenarioEnabled(demoScenario?: boolean): boolean {
  return demoScenario ?? process.env.DEMO_SCENARIO === 'on';
}

/**
 * `DWELL_MS ÷ the user's profiles.clock_speed` (1 or 16): 180 s normally,
 * 11.25 s on the ×16 demo clock. Other users' visits are unaffected.
 * On a `DEMO_SCENARIO=on` staging deployment the dwell is `STAGE_DEMO_DWELL_MS`
 * (8 s) automatically, with no ×16 toggle needed.
 */
export function dwellMsForUser(h: DbHandle, userId: string, demoScenario?: boolean): number {
  if (demoScenarioEnabled(demoScenario)) return STAGE_DEMO_DWELL_MS;
  const row = h.db
    .select({ clockSpeed: profiles.clockSpeed })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  return dwellMsFor(row?.clockSpeed ?? 1);
}
