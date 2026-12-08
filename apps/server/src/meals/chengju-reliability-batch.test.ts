import {
  CHENGJU_WINDOW_AFTER_MS,
  CHENGJU_WINDOW_BEFORE_MS,
  MEAL_MEET_STEP_MS,
  mulberry32,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { reliabilityFor, reliabilityForUsers } from './chengju';
import {
  GATE,
  NOW,
  addMealMemberRow,
  addMealRow,
  addPlaceNear,
  addUser,
  closeMealRigs,
  makeMealRig,
} from './meals-rig.fixture';

afterEach(async () => {
  await closeMealRigs();
});

describe('reliabilityForUsers', () => {
  it('matches reliabilityFor across 3 users with 25 finished meals each and excludes unrequested users', () => {
    const rig = makeMealRig();
    const rng = mulberry32(0x53b2_2026);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const host = addUser(rig.h, { displayName: '主揪' });
    const requested = [
      addUser(rig.h, { displayName: '甲' }),
      addUser(rig.h, { displayName: '乙' }),
      addUser(rig.h, { displayName: '丙' }),
    ];
    const unrequested = addUser(rig.h, { displayName: '丁' });

    for (const userId of [...requested, unrequested]) {
      for (let i = 0; i < 25; i += 1) {
        const state = rng() < 0.7 ? 'done' : 'expired';
        const meetAt = NOW - (i * 12 + Math.floor(rng() * 6)) * MEAL_MEET_STEP_MS;
        const mealId = addMealRow(rig.h, {
          hostUserId: host,
          meetAt,
          state,
          mode: 'fixed',
          placeId,
        });
        rig.h.sqlite
          .prepare('UPDATE meals SET decided_at = ? WHERE id = ?')
          .run(meetAt - 60_000, mealId);
        const memberKey = addMealMemberRow(rig.h, mealId, { userId, status: 'joined' });

        if (rng() < 0.6) {
          const arrivedAt =
            meetAt -
            CHENGJU_WINDOW_BEFORE_MS +
            Math.floor(rng() * (CHENGJU_WINDOW_BEFORE_MS + CHENGJU_WINDOW_AFTER_MS + 1));
          rig.h.sqlite
            .prepare(
              `UPDATE meal_members SET arrived_at = ?, arrival_method = 'gps'
                WHERE meal_id = ? AND member_key = ?`,
            )
            .run(arrivedAt, mealId, memberKey);
        }
      }
    }

    const batch = reliabilityForUsers(rig.h, requested);
    for (const userId of requested) {
      expect(batch.get(userId) ?? null).toEqual(reliabilityFor(rig.h, userId));
    }
    expect(batch.has(unrequested)).toBe(false);
  });
});
