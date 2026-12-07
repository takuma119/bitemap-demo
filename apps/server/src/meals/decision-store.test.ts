import { createHmac } from 'node:crypto';

import {
  DECK_SIZE,
  SPIN_START_DELAY_MS,
  decide,
  type DecideCandidate,
  type DecideInput,
  type DecideSwipe,
  type DecideTrigger,
  type HmacSha256,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { mealCandidates, mealRoulette } from '../db/schema';
import { createMealMember, createMealWithHost, createPlace, createUser } from '../db/test-fixtures';
import {
  commitDecision,
  commitRedeal,
  readStoredDecision,
  type FinalDecision,
} from './decision-store';

const NOW = 1_800_000_000_000;

const handles: DbHandle[] = [];

afterEach(() => {
  for (const handle of handles) if (handle.sqlite.open) handle.close();
  handles.length = 0;
});

function makeDb(): DbHandle {
  const handle = createTestDb();
  handles.push(handle);
  return handle;
}

function hmacSha256(key: string, message: string): Uint8Array {
  return createHmac('sha256', key).update(message).digest();
}

const hmac: HmacSha256 = hmacSha256;

function mealRow(h: DbHandle, mealId: string): Record<string, unknown> | undefined {
  return h.sqlite.prepare('SELECT * FROM meals WHERE id = ?').get(mealId) as
    Record<string, unknown> | undefined;
}

interface RaceMeal {
  h: DbHandle;
  mealId: string;
  memberKeys: string[];
  placeIds: string[];
  candidates: DecideCandidate[];
}

/** A choosing meal, round 1, host + two joined members, six candidates. */
function addChoosingMeal(h: DbHandle): RaceMeal {
  const hostUserId = createUser(h.sqlite);
  const { mealId, memberKey: hostKey } = createMealWithHost(h.sqlite, hostUserId);
  const memberKeys = [hostKey];
  for (let i = 0; i < 2; i += 1) {
    const userId = createUser(h.sqlite);
    memberKeys.push(
      createMealMember(h.sqlite, mealId, userId, { role: 'member', joined_at: NOW + i + 1 }),
    );
  }

  const placeIds = Array.from({ length: DECK_SIZE }, () => createPlace(h.sqlite));
  const candidates: DecideCandidate[] = placeIds.map((placeId, position) => ({
    placeId,
    position,
    score: 1 - position * 0.1,
  }));
  h.db
    .insert(mealCandidates)
    .values(
      placeIds.map((placeId, position) => ({
        mealId,
        deckRound: 1,
        position,
        placeId,
        why: null,
        createdAt: NOW,
      })),
    )
    .run();

  return { h, mealId, memberKeys, placeIds, candidates };
}

function createChoosingMeal(): RaceMeal {
  return addChoosingMeal(makeDb());
}

/** The input snapshot both racing triggers see (same swipes, same candidates). */
function snapshot(race: RaceMeal, swipes: DecideSwipe[]): Omit<DecideInput, 'trigger'> {
  return {
    members: race.memberKeys.map((key) => ({ key, finished: true })),
    candidates: race.candidates,
    swipes,
    mealId: race.mealId,
    decidedAt: NOW + 10_000,
    round: 1,
    secret: 'race-secret',
  };
}

function decideFinal(base: Omit<DecideInput, 'trigger'>, trigger: DecideTrigger): FinalDecision {
  const decision = decide({ ...base, trigger }, hmac);
  if (decision.kind === 'redeal') throw new Error('expected a final decision');
  return decision;
}

/** Swipes where every member likes the two best-scoring candidates. */
function tiedSwipes(race: RaceMeal): DecideSwipe[] {
  const likes = race.placeIds.slice(0, 2);
  return race.memberKeys.flatMap((memberKey) =>
    likes.map((placeId) => ({ memberKey, placeId, liked: true })),
  );
}

describe('commitDecision', () => {
  it('commits exactly one decision when the last swipe and 現在決定 race', () => {
    const race = createChoosingMeal();
    const base = snapshot(race, tiedSwipes(race));
    const unanimous = decideFinal(base, 'all_finished');
    const hostNow = decideFinal(base, 'host_now');
    expect(unanimous.kind).toBe('unanimous');
    expect(hostNow.kind).toBe('roulette');

    const before = mealRow(race.h, race.mealId);
    const first = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: unanimous,
      decidedAt: base.decidedAt,
    });
    expect(first.committed).toBe(true);
    expect(first.state).toBe('decided');
    expect(first.round).toBe(1);

    const lost = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: hostNow,
      decidedAt: base.decidedAt,
    });
    expect(lost.committed).toBe(false);
    expect(lost.state).toBe('decided');
    expect(lost.decision).toEqual(readStoredDecision(race.h, race.mealId));
    expect(lost.decision).toEqual({
      kind: 'unanimous',
      placeId: race.placeIds[0]!,
      decidedAt: base.decidedAt,
      spinStartAt: null,
      tied: [],
    });

    const after = mealRow(race.h, race.mealId)!;
    expect(Number(after['version']) - Number(before!['version'])).toBe(1);
    expect(after['state']).toBe('decided');
    expect(after['place_id']).toBe(race.placeIds[0]);
    expect(after['decision_kind']).toBe('unanimous');
    expect(after['spin_start_at']).toBeNull();

    const rouletteRows = race.h.db
      .select()
      .from(mealRoulette)
      .where(eq(mealRoulette.mealId, race.mealId))
      .all();
    expect(rouletteRows).toHaveLength(0);
  });

  it('commits the roulette decision when it wins, storing tied rows and spin timing', () => {
    const race = createChoosingMeal();
    const base = snapshot(race, tiedSwipes(race));
    const unanimous = decideFinal(base, 'all_finished');
    const roulette = decideFinal(base, 'host_now');
    if (roulette.kind !== 'roulette') throw new Error('expected a roulette decision');
    expect(roulette.tied).toHaveLength(2);

    const before = mealRow(race.h, race.mealId);
    const first = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: roulette,
      decidedAt: base.decidedAt,
    });
    expect(first.committed).toBe(true);
    expect(first.state).toBe('decided');
    expect(first.decision).toEqual({
      kind: 'roulette',
      placeId: roulette.placeId,
      decidedAt: base.decidedAt,
      spinStartAt: base.decidedAt + SPIN_START_DELAY_MS,
      tied: roulette.tied,
    });
    expect(readStoredDecision(race.h, race.mealId)).toEqual(first.decision);

    const lost = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: unanimous,
      decidedAt: base.decidedAt,
    });
    expect(lost.committed).toBe(false);
    expect(lost.decision).toEqual(first.decision);

    const after = mealRow(race.h, race.mealId)!;
    expect(Number(after['version']) - Number(before!['version'])).toBe(1);
    expect(after['state']).toBe('decided');
    expect(after['place_id']).toBe(roulette.placeId);
    expect(after['decision_kind']).toBe('roulette');
    expect(after['spin_start_at']).toBe(base.decidedAt + SPIN_START_DELAY_MS);

    const rouletteRows = race.h.db
      .select()
      .from(mealRoulette)
      .where(eq(mealRoulette.mealId, race.mealId))
      .all()
      .sort((a, b) => a.position - b.position);
    expect(rouletteRows.map((row) => row.placeId)).toEqual(roulette.tied);
  });
});

describe('redeal racing the host', () => {
  it('lets a committed redeal block a decision from the old round', () => {
    const race = createChoosingMeal();
    const fallback = decideFinal(snapshot(race, []), 'host_now');
    expect(fallback.kind).toBe('fallback');
    const before = mealRow(race.h, race.mealId);

    const redeal = commitRedeal(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      now: NOW + 5,
    });
    expect(redeal.committed).toBe(true);
    expect(redeal.state).toBe('choosing');
    expect(redeal.round).toBe(2);
    expect(redeal.decision).toBeNull();

    const decision = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: fallback,
      decidedAt: NOW + 6,
    });
    expect(decision.committed).toBe(false);
    expect(decision.state).toBe('choosing');
    expect(decision.round).toBe(2);
    expect(decision.decision).toBeNull();

    const after = mealRow(race.h, race.mealId)!;
    expect(after['state']).toBe('choosing');
    expect(after['deck_round']).toBe(2);
    expect(after['decision_kind']).toBeNull();
    expect(Number(after['version']) - Number(before!['version'])).toBe(1);
  });

  it('lets a committed decision block a redeal from the old round', () => {
    const race = createChoosingMeal();
    const fallback = decideFinal(snapshot(race, []), 'host_now');

    const decision = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      decision: fallback,
      decidedAt: NOW + 5,
    });
    expect(decision.committed).toBe(true);

    const redeal = commitRedeal(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      now: NOW + 6,
    });
    expect(redeal.committed).toBe(false);
    expect(redeal.state).toBe('decided');
    expect(redeal.round).toBe(1);
    expect(redeal.decision).toEqual(readStoredDecision(race.h, race.mealId));

    const after = mealRow(race.h, race.mealId)!;
    expect(after['state']).toBe('decided');
    expect(after['deck_round']).toBe(1);
  });

  it('clears swipe progress for the redealt meal only', () => {
    const race = createChoosingMeal();
    const other = addChoosingMeal(race.h);
    race.h.sqlite
      .prepare('UPDATE meal_members SET swipe_done_at = ? WHERE meal_id = ?')
      .run(NOW - 1, race.mealId);
    race.h.sqlite
      .prepare('UPDATE meal_members SET swipe_done_at = ? WHERE meal_id = ?')
      .run(NOW - 2, other.mealId);

    const redeal = commitRedeal(race.h, {
      mealId: race.mealId,
      expectedRound: 1,
      now: NOW + 5,
    });
    expect(redeal.committed).toBe(true);

    const doneFor = (mealId: string): (number | null)[] =>
      (
        race.h.sqlite
          .prepare('SELECT swipe_done_at FROM meal_members WHERE meal_id = ?')
          .all(mealId) as { swipe_done_at: number | null }[]
      ).map((row) => row.swipe_done_at);
    expect(doneFor(race.mealId)).toEqual([null, null, null]);
    expect(doneFor(other.mealId)).toEqual([NOW - 2, NOW - 2, NOW - 2]);
  });
});

describe('expectedRound', () => {
  it('refuses a decision and a redeal for the wrong round without touching the row', () => {
    const race = createChoosingMeal();
    const fallback = decideFinal(snapshot(race, []), 'host_now');
    const before = mealRow(race.h, race.mealId);

    const wrongDecision = commitDecision(race.h, {
      mealId: race.mealId,
      expectedRound: 2,
      decision: fallback,
      decidedAt: NOW + 5,
    });
    expect(wrongDecision.committed).toBe(false);
    expect(wrongDecision.state).toBe('choosing');
    expect(wrongDecision.round).toBe(1);
    expect(wrongDecision.decision).toBeNull();
    expect(mealRow(race.h, race.mealId)).toEqual(before);

    const wrongRedeal = commitRedeal(race.h, {
      mealId: race.mealId,
      expectedRound: 2,
      now: NOW + 6,
    });
    expect(wrongRedeal.committed).toBe(false);
    expect(wrongRedeal.state).toBe('choosing');
    expect(wrongRedeal.round).toBe(1);
    expect(mealRow(race.h, race.mealId)).toEqual(before);
  });
});
