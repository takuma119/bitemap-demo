import {
  SPIN_START_DELAY_MS,
  type Decision,
  type MealDecisionKind,
  type MealState,
} from '@bitemap/shared';
import { and, eq, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, mealRoulette, meals } from '../db/schema';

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

/** One meal's state and deck round, as the race checks report them. */
interface MealStatus {
  state: MealState;
  round: number;
}

function readMealStatus(db: DbHandle['db'], mealId: string): MealStatus | null {
  const row = db
    .select({ state: meals.state, round: meals.deckRound })
    .from(meals)
    .where(eq(meals.id, mealId))
    .get();
  return row === undefined ? null : { state: row.state, round: row.round };
}

function readDecisionWith(db: DbHandle['db'], mealId: string): StoredDecision | null {
  const row = db
    .select({
      kind: meals.decisionKind,
      placeId: meals.placeId,
      decidedAt: meals.decidedAt,
      spinStartAt: meals.spinStartAt,
    })
    .from(meals)
    .where(eq(meals.id, mealId))
    .get();
  if (row === undefined || row.kind === null || row.placeId === null || row.decidedAt === null) {
    return null;
  }
  const tied = db
    .select({ placeId: mealRoulette.placeId })
    .from(mealRoulette)
    .where(eq(mealRoulette.mealId, mealId))
    .orderBy(mealRoulette.position)
    .all()
    .map((roulette) => roulette.placeId);
  return {
    kind: row.kind,
    placeId: row.placeId,
    decidedAt: row.decidedAt,
    spinStartAt: row.spinStartAt,
    tied,
  };
}

/** The stored decision for `mealId`, or null while it is undecided. */
export function readStoredDecision(h: DbHandle, mealId: string): StoredDecision | null {
  return readDecisionWith(h.db, mealId);
}

/**
 * Commits a final decision in one transaction with a state/round check
 * (§8.2, L: race). Never throws when the race is lost.
 */
export function commitDecision(
  h: DbHandle,
  input: { mealId: string; expectedRound: number; decision: FinalDecision; decidedAt: number },
): CommitResult {
  const { mealId, expectedRound, decision, decidedAt } = input;
  const tied = decision.kind === 'roulette' ? [...decision.tied] : [];
  const spinStartAt = decision.kind === 'roulette' ? decidedAt + SPIN_START_DELAY_MS : null;
  const stored: StoredDecision = {
    kind: decision.kind,
    placeId: decision.placeId,
    decidedAt,
    spinStartAt,
    tied,
  };

  return h.db.transaction((tx) => {
    const changed = tx
      .update(meals)
      .set({
        state: 'decided',
        placeId: decision.placeId,
        decisionKind: decision.kind,
        decidedAt,
        spinStartAt,
        version: sql`${meals.version} + 1`,
        updatedAt: decidedAt,
      })
      .where(
        and(eq(meals.id, mealId), eq(meals.state, 'choosing'), eq(meals.deckRound, expectedRound)),
      )
      .run().changes;

    if (changed === 0) {
      const status = readMealStatus(tx, mealId);
      if (status === null) throw new Error(`meal not found: ${mealId}`);
      return {
        committed: false,
        state: status.state,
        round: status.round,
        decision: readDecisionWith(tx, mealId),
      };
    }

    if (decision.kind === 'roulette') {
      tx.insert(mealRoulette)
        .values(
          decision.tied.map((placeId, position) => ({
            mealId,
            position,
            placeId,
            createdAt: decidedAt,
          })),
        )
        .run();
    }

    return { committed: true, state: 'decided' as const, round: expectedRound, decision: stored };
  });
}

/** Advances the deck round and resets members' swipe progress in one transaction. */
export function commitRedeal(
  h: DbHandle,
  input: { mealId: string; expectedRound: number; now: number },
): CommitResult {
  const { mealId, expectedRound, now } = input;
  return h.db.transaction((tx) => {
    const changed = tx
      .update(meals)
      .set({
        deckRound: expectedRound + 1,
        version: sql`${meals.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(eq(meals.id, mealId), eq(meals.state, 'choosing'), eq(meals.deckRound, expectedRound)),
      )
      .run().changes;

    if (changed === 0) {
      const status = readMealStatus(tx, mealId);
      if (status === null) throw new Error(`meal not found: ${mealId}`);
      return {
        committed: false,
        state: status.state,
        round: status.round,
        decision: readDecisionWith(tx, mealId),
      };
    }

    tx.update(mealMembers).set({ swipeDoneAt: null }).where(eq(mealMembers.mealId, mealId)).run();

    return {
      committed: true,
      state: 'choosing' as const,
      round: expectedRound + 1,
      decision: null,
    };
  });
}
