/**
 * WP5.3 stubs: 成局, arrivals from visits, and reliability (`rules.md` §11).
 * Implementation is provided by a later worker; do not edit the signatures.
 */
import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';

export interface ChengjuDeps {
  h: DbHandle;
  hub: EventHub;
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

/** Re-evaluates 成局 for one meal at `now`. */
export function evaluateChengju(deps: ChengjuDeps, mealId: string, now: number): ChengjuResult {
  void deps;
  void mealId;
  void now;
  throw new Error('not implemented: WP5.3');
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
  void deps;
  void input;
  throw new Error('not implemented: WP5.3');
}

/** §11.3 「赴約 a/b」. `null` when `b = 0`. */
export function reliabilityFor(
  h: DbHandle,
  userId: string,
): { arrived: number; total: number } | null {
  void h;
  void userId;
  throw new Error('not implemented: WP5.3');
}
