/**
 * The starter pack a real user receives once, when they finish onboarding
 * (§20.2). The implementation lands in WP2.1; this module is the interface.
 */
import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';

/** The next lunch/dinner slot at least STARTER_MEAL_LEAD_MS away. */
export function starterMealTime(now: number): { at: number; slot: 'lunch' | 'dinner' } {
  void now;
  throw new Error('not implemented');
}

/** Writes the starter pack for `userId` exactly once. */
export function createStarterPack(h: DbHandle, userId: string, clock: Clock): { created: boolean } {
  void h;
  void userId;
  void clock;
  throw new Error('not implemented');
}
