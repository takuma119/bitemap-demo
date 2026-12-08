/**
 * WP5.3 acceptance tests: §11.3 reliability 「赴約 a/b」 against a brute-force
 * oracle, plus `b = 0 → null` and the 20-meal window cutoff.
 */
import {
  CHENGJU_WINDOW_AFTER_MS,
  CHENGJU_WINDOW_BEFORE_MS,
  MEAL_MEET_STEP_MS,
  RELIABILITY_WINDOW_MEALS,
  mulberry32,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { reliabilityFor } from './chengju';
import {
  GATE,
  NOW,
  addMealMemberRow,
  addMealRow,
  addPlaceNear,
  addUser,
  closeMealRigs,
  makeMealRig,
  type MealFixtureState,
} from './meals-rig.fixture';

afterEach(async () => {
  await closeMealRigs();
});

interface SimulatedMeal {
  mealId: string;
  state: MealFixtureState;
  decidedAt: number | null;
  meetAt: number;
  memberStatus: 'joined' | 'left';
  arrivedAt: number | null;
}

/** Oracle written directly from the §11.3 rule. */
function reliabilityOracle(meals: readonly SimulatedMeal[]): {
  arrived: number;
  total: number;
} | null {
  const qualifying = meals
    .filter(
      (m) =>
        m.decidedAt !== null &&
        (m.state === 'done' || m.state === 'expired') &&
        m.memberStatus === 'joined',
    )
    .sort((a, b) => {
      if (b.meetAt !== a.meetAt) return b.meetAt - a.meetAt;
      return b.mealId < a.mealId ? -1 : b.mealId > a.mealId ? 1 : 0;
    })
    .slice(0, RELIABILITY_WINDOW_MEALS);

  if (qualifying.length === 0) return null;

  const arrived = qualifying.filter(
    (m) =>
      m.arrivedAt !== null &&
      m.arrivedAt >= m.meetAt - CHENGJU_WINDOW_BEFORE_MS &&
      m.arrivedAt <= m.meetAt + CHENGJU_WINDOW_AFTER_MS,
  ).length;
  return { arrived, total: qualifying.length };
}

describe('WP5.3 reliabilityFor (rules.md §11.3)', () => {
  it('12a. matches the oracle across 3 users × 30 seeded random meals', () => {
    const rig = makeMealRig();
    const rng = mulberry32(0x53a1_2026);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const host = addUser(rig.h, { displayName: '主揪' });
    const states: readonly MealFixtureState[] = [
      'choosing',
      'decided',
      'done',
      'expired',
      'cancelled',
    ];

    const users = [
      addUser(rig.h, { displayName: '甲' }),
      addUser(rig.h, { displayName: '乙' }),
      addUser(rig.h, { displayName: '丙' }),
    ];

    const perUser = new Map<string, SimulatedMeal[]>();
    for (const userId of users) {
      const list: SimulatedMeal[] = [];
      for (let i = 0; i < 30; i += 1) {
        const state = states[Math.floor(rng() * states.length)] ?? 'done';
        const decidedAt = rng() < 0.85 ? NOW - (i + 1) * 3_600_000 : null;
        // Distinct 5-min grid timestamps (with occasional step jitter)
        const meetAt = NOW - (i * 12 + Math.floor(rng() * 6)) * MEAL_MEET_STEP_MS;
        const memberStatus: 'joined' | 'left' = rng() < 0.8 ? 'joined' : 'left';

        const arrivalRoll = rng();
        let arrivedAt: number | null = null;
        if (arrivalRoll < 0.5) {
          // Inside W
          arrivedAt =
            meetAt -
            CHENGJU_WINDOW_BEFORE_MS +
            Math.floor(rng() * (CHENGJU_WINDOW_BEFORE_MS + CHENGJU_WINDOW_AFTER_MS + 1));
        } else if (arrivalRoll < 0.7) {
          // Outside W (before or after)
          arrivedAt =
            rng() < 0.5
              ? meetAt - CHENGJU_WINDOW_BEFORE_MS - 1 - Math.floor(rng() * 60_000)
              : meetAt + CHENGJU_WINDOW_AFTER_MS + 1 + Math.floor(rng() * 60_000);
        }

        const mealId = addMealRow(rig.h, {
          hostUserId: host,
          meetAt,
          state,
          mode: 'fixed',
          placeId,
        });
        if (decidedAt !== null) {
          rig.h.sqlite
            .prepare('UPDATE meals SET decided_at = ? WHERE id = ?')
            .run(decidedAt, mealId);
        }

        const memberKey = addMealMemberRow(rig.h, mealId, {
          userId,
          status: memberStatus,
        });
        if (arrivedAt !== null) {
          rig.h.sqlite
            .prepare(
              `UPDATE meal_members SET arrived_at = ?, arrival_method = 'gps'
                WHERE meal_id = ? AND member_key = ?`,
            )
            .run(arrivedAt, mealId, memberKey);
        }

        list.push({ mealId, state, decidedAt, meetAt, memberStatus, arrivedAt });
      }
      perUser.set(userId, list);
    }

    for (const userId of users) {
      const expected = reliabilityOracle(perUser.get(userId) ?? []);
      expect(reliabilityFor(rig.h, userId)).toEqual(expected);
    }
  });

  it('12b. returns null when b = 0 (only choosing, cancelled, left, or decided_at IS NULL meals)', () => {
    const rig = makeMealRig();
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'bento' });
    const host = addUser(rig.h, { displayName: '主揪' });
    const user = addUser(rig.h, { displayName: '新手' });

    // Choosing meal
    const m1 = addMealRow(rig.h, { hostUserId: host, state: 'choosing', placeId });
    addMealMemberRow(rig.h, m1, { userId: user, status: 'joined' });

    // Cancelled meal with decided_at set
    const m2 = addMealRow(rig.h, { hostUserId: host, state: 'cancelled', placeId });
    rig.h.sqlite.prepare('UPDATE meals SET decided_at = ? WHERE id = ?').run(NOW - 10_000, m2);
    addMealMemberRow(rig.h, m2, { userId: user, status: 'joined' });

    // Done meal where user left
    const m3 = addMealRow(rig.h, { hostUserId: host, state: 'done', placeId });
    rig.h.sqlite.prepare('UPDATE meals SET decided_at = ? WHERE id = ?').run(NOW - 10_000, m3);
    addMealMemberRow(rig.h, m3, { userId: user, status: 'left' });

    // Done meal with decided_at IS NULL
    const m4 = addMealRow(rig.h, { hostUserId: host, state: 'done', placeId });
    addMealMemberRow(rig.h, m4, { userId: user, status: 'joined' });

    expect(reliabilityFor(rig.h, user)).toBeNull();
  });

  it('12c. excludes the 21st-oldest qualifying meal from the 20-meal window', () => {
    const rig = makeMealRig();
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'curry' });
    const host = addUser(rig.h, { displayName: '主揪' });
    const user = addUser(rig.h, { displayName: '常客' });

    // 21 qualifying meals: oldest (i = 0) has NO arrival; 20 newest (i = 1..20) ALL arrived
    for (let i = 0; i < RELIABILITY_WINDOW_MEALS + 1; i += 1) {
      const meetAt = NOW - (RELIABILITY_WINDOW_MEALS + 2 - i) * 3_600_000;
      const mealId = addMealRow(rig.h, {
        hostUserId: host,
        meetAt,
        state: 'done',
        mode: 'fixed',
        placeId,
      });
      rig.h.sqlite
        .prepare('UPDATE meals SET decided_at = ? WHERE id = ?')
        .run(meetAt - 60_000, mealId);
      const memberKey = addMealMemberRow(rig.h, mealId, { userId: user, status: 'joined' });
      if (i >= 1) {
        rig.h.sqlite
          .prepare(
            `UPDATE meal_members SET arrived_at = ?, arrival_method = 'gps'
              WHERE meal_id = ? AND member_key = ?`,
          )
          .run(meetAt, mealId, memberKey);
      }
    }

    expect(reliabilityFor(rig.h, user)).toEqual({
      arrived: RELIABILITY_WINDOW_MEALS,
      total: RELIABILITY_WINDOW_MEALS,
    });
  });
});
