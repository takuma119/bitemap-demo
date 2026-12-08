import {
  CHECKIN_BITES,
  CHECKIN_STREAK7_BITES,
  CHECKIN_STREAK_MAX,
  CHECKIN_XP,
  CHENGJU_BITES,
  DAILY_CAP_BITES,
  DAY_MS,
  FIRST_VISIT_BITES,
  LEVEL_UP_BITES,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { bitesSummary, checkIn } from './checkin';
import { earn } from './ledger';
import {
  BASE_NOW,
  createRewardsRig,
  createRewardsUser,
  readCaches,
  readCheckinRows,
  readLedgerRows,
} from './rewards-rig.fixture';

const rig = createRewardsRig();

afterAll(() => {
  rig.closeAll();
});

describe('check-in and bites summary (§12.4)', () => {
  it('advances streak 1..7 (10×6 then 50), cycles day 8 to 1, and resets after a skipped day', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    for (let day = 0; day < CHECKIN_STREAK_MAX; day += 1) {
      const now = BASE_NOW + day * DAY_MS;
      const res = checkIn(h, userId, now);
      const expectedBites = day === CHECKIN_STREAK_MAX - 1 ? CHECKIN_STREAK7_BITES : CHECKIN_BITES;
      expect(res).toEqual({
        credited: expectedBites,
        streakIndex: day + 1,
        already: false,
      });
    }

    // Day 8 cycles back to streakIndex 1 and 10 Bites.
    const day8 = checkIn(h, userId, BASE_NOW + CHECKIN_STREAK_MAX * DAY_MS);
    expect(day8).toEqual({
      credited: CHECKIN_BITES,
      streakIndex: 1,
      already: false,
    });

    // Skipping a day (jump +2 days) resets streak to 1.
    const afterSkip = checkIn(h, userId, BASE_NOW + (CHECKIN_STREAK_MAX + 2) * DAY_MS);
    expect(afterSkip).toEqual({
      credited: CHECKIN_BITES,
      streakIndex: 1,
      already: false,
    });

    expect(readCheckinRows(h, userId)).toHaveLength(9);
    expect(readCaches(h, userId)).toEqual({
      bitesBalance: CHECKIN_BITES * 6 + CHECKIN_STREAK7_BITES + CHECKIN_BITES * 2,
      totalXp: CHECKIN_XP * 9,
    });
  });

  it('treats 23:59 and 00:01 Taipei as consecutive days and makes same-day repeat a no-op', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    const lateNight = Date.parse('2026-12-07T23:59:00+08:00');
    const earlyNext = Date.parse('2026-12-08T00:01:00+08:00');

    const first = checkIn(h, userId, lateNight);
    expect(first).toEqual({ credited: CHECKIN_BITES, streakIndex: 1, already: false });

    const repeat = checkIn(h, userId, lateNight + 30_000);
    expect(repeat).toEqual({ credited: 0, streakIndex: 1, already: true });
    expect(readCheckinRows(h, userId)).toHaveLength(1);
    expect(readLedgerRows(h, userId)).toHaveLength(2);

    const second = checkIn(h, userId, earlyNext);
    expect(second).toEqual({ credited: CHECKIN_BITES, streakIndex: 2, already: false });
    expect(readCheckinRows(h, userId)).toHaveLength(2);
  });

  it('caps day-7 check-in at the remaining daily cap (70 earned -> 30 credited)', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    for (let day = 0; day < 6; day += 1) {
      checkIn(h, userId, BASE_NOW + day * DAY_MS);
    }

    const day7Now = BASE_NOW + 6 * DAY_MS;
    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'd7-m1', now: day7Now });
    earn(h, { userId, reason: 'stamp', refType: 'visit', refId: 'd7-v1', now: day7Now + 1 });

    const day7Res = checkIn(h, userId, day7Now + 2);
    expect(day7Res).toEqual({
      credited: DAILY_CAP_BITES - (CHENGJU_BITES + STAMP_BITES),
      streakIndex: 7,
      already: false,
    });
  });

  it('builds bitesSummary accurately for never checked in, yesterday streak 6, and checked in today', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    // 1. Never checked in.
    const s0 = bitesSummary(h, userId, BASE_NOW);
    expect(s0).toMatchObject({
      balance: 0,
      today: 0,
      cap: DAILY_CAP_BITES,
      streak: 0,
      checkedInToday: false,
      nextCheckinBites: CHECKIN_BITES,
    });
    expect(s0.rules.map((r) => [r.key, r.bites])).toEqual([
      ['stamp', STAMP_BITES],
      ['chengju', CHENGJU_BITES],
      ['first_visit', FIRST_VISIT_BITES],
      ['comment', STAMP_COMMENT_BITES],
      ['levelup', LEVEL_UP_BITES],
    ]);

    // 2. Checked in for 6 consecutive days; on day 7 before checking in -> streak 6, next 50.
    for (let day = 0; day < 6; day += 1) {
      checkIn(h, userId, BASE_NOW + day * DAY_MS);
    }
    const day7Now = BASE_NOW + 6 * DAY_MS;
    const s6 = bitesSummary(h, userId, day7Now);
    expect(s6).toMatchObject({
      balance: CHECKIN_BITES * 6,
      today: 0,
      cap: DAILY_CAP_BITES,
      streak: 6,
      checkedInToday: false,
      nextCheckinBites: CHECKIN_STREAK7_BITES,
    });

    // 3. After checking in on day 7 -> checkedInToday true, nextCheckinBites 0, streak 7.
    checkIn(h, userId, day7Now);
    const s7 = bitesSummary(h, userId, day7Now + 1_000);
    expect(s7).toMatchObject({
      balance: CHECKIN_BITES * 6 + CHECKIN_STREAK7_BITES,
      today: CHECKIN_STREAK7_BITES,
      cap: DAILY_CAP_BITES,
      streak: 7,
      checkedInToday: true,
      nextCheckinBites: 0,
    });
  });
});
