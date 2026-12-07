import type { Decision, MealDecisionKind, MealState } from '@bitemap/shared';

import type { DbHandle } from '../db';

/** A decision that becomes final (not a redeal) (§8.5). */
export type FinalDecision = Exclude<Decision, { kind: 'redeal' }>;

/** The decision as stored on the meal row plus `meal_roulette` (L5, L7). */
export interface StoredDecision {
  kind: MealDecisionKind;
  placeId: string;
  decidedAt: number;
  spinStartAt: number | null;
  tied: string[];
}

export interface CommitResult {
  committed: boolean;
  state: MealState;
  round: number;
  decision: StoredDecision | null;
}

/** The stored decision for `mealId`, or null while it is undecided. */
export function readStoredDecision(h: DbHandle, mealId: string): StoredDecision | null {
  void h;
  void mealId;
  throw new Error('not implemented: WP4.1');
}

/**
 * Commits a final decision in one transaction with a state/round check
 * (§8.2, L: race). Never throws when the race is lost.
 */
export function commitDecision(
  h: DbHandle,
  input: { mealId: string; expectedRound: number; decision: FinalDecision; decidedAt: number },
): CommitResult {
  void h;
  void input;
  throw new Error('not implemented: WP4.1');
}

/** Advances the deck round and resets members' swipe progress in one transaction. */
export function commitRedeal(
  h: DbHandle,
  input: { mealId: string; expectedRound: number; now: number },
): CommitResult {
  void h;
  void input;
  throw new Error('not implemented: WP4.1');
}
