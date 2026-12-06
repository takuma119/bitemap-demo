/**
 * The demo clock's effect on one user's dwell timer (`rules.md` §18). WP2.8
 * implements it.
 */
import type { DbHandle } from '../db';

/**
 * `DWELL_MS ÷ the user's profiles.clock_speed` (1 or 16): 180 s normally,
 * 11.25 s on the ×16 demo clock. Other users' visits are unaffected.
 *
 * @throws Error until WP2.8 implements it.
 */
export function dwellMsForUser(h: DbHandle, userId: string): number {
  void h;
  void userId;
  throw new Error('not implemented');
}
