import {
  BITES_STAMPS_PER_DAY,
  CHECKIN_BITES,
  CHECKIN_STREAK7_BITES,
  CHECKIN_STREAK_MAX,
  CHENGJU_BITES,
  DAILY_CAP_BITES,
  FIRST_VISIT_BITES,
  LEVEL_UP_BITES,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
  addDays,
  taipeiDay,
  type BitesCheckInResult,
  type BitesRule,
  type BitesSummary,
} from '@bitemap/shared';
import { and, eq, inArray } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { checkins, profiles } from '../db/schema';
import { bitesEarnedToday, earnInTx } from './ledger';

const BITES_RULES: readonly BitesRule[] = [
  { key: 'stamp', bites: STAMP_BITES, note: `每日上限 ${BITES_STAMPS_PER_DAY} 次` },
  { key: 'chengju', bites: CHENGJU_BITES, note: null },
  { key: 'first_visit', bites: FIRST_VISIT_BITES, note: null },
  { key: 'comment', bites: STAMP_COMMENT_BITES, note: null },
  { key: 'levelup', bites: LEVEL_UP_BITES, note: '不計入每日上限' },
];

export function checkIn(h: DbHandle, userId: string, now: number): BitesCheckInResult {
  const ts = Math.trunc(now);
  const today = taipeiDay(ts);
  const yesterday = addDays(today, -1);

  return h.db.transaction(
    (tx) => {
      const existing = tx
        .select({ streakIndex: checkins.streakIndex })
        .from(checkins)
        .where(and(eq(checkins.userId, userId), eq(checkins.day, today)))
        .all()[0];

      if (existing !== undefined) {
        return {
          credited: 0,
          streakIndex: existing.streakIndex,
          already: true,
        };
      }

      const prev = tx
        .select({ streakIndex: checkins.streakIndex })
        .from(checkins)
        .where(and(eq(checkins.userId, userId), eq(checkins.day, yesterday)))
        .all()[0];

      const streakIndex =
        prev === undefined ? 1 : prev.streakIndex >= CHECKIN_STREAK_MAX ? 1 : prev.streakIndex + 1;

      tx.insert(checkins)
        .values({
          userId,
          day: today,
          streakIndex,
          createdAt: ts,
        })
        .run();

      const res = earnInTx(tx, {
        userId,
        reason: 'checkin',
        refType: 'checkin',
        refId: today,
        now: ts,
        streakIndex,
      });

      return {
        credited: res.bites,
        streakIndex,
        already: false,
      };
    },
    { behavior: 'immediate' },
  );
}

export function bitesSummary(h: DbHandle, userId: string, now: number): BitesSummary {
  const today = taipeiDay(now);
  const yesterday = addDays(today, -1);

  const profileRow = h.db
    .select({ bitesBalance: profiles.bitesBalance })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .all()[0];

  const recentCheckins = h.db
    .select({ day: checkins.day, streakIndex: checkins.streakIndex })
    .from(checkins)
    .where(and(eq(checkins.userId, userId), inArray(checkins.day, [today, yesterday])))
    .all();

  const todayRow = recentCheckins.find((r) => r.day === today);
  const yesterdayRow = recentCheckins.find((r) => r.day === yesterday);

  let checkedInToday = false;
  let streak = 0;
  let nextCheckinBites = CHECKIN_BITES;

  if (todayRow !== undefined) {
    checkedInToday = true;
    streak = todayRow.streakIndex;
    nextCheckinBites = 0;
  } else if (yesterdayRow !== undefined) {
    checkedInToday = false;
    streak = yesterdayRow.streakIndex;
    const nextIndex =
      yesterdayRow.streakIndex >= CHECKIN_STREAK_MAX ? 1 : yesterdayRow.streakIndex + 1;
    nextCheckinBites = nextIndex === CHECKIN_STREAK_MAX ? CHECKIN_STREAK7_BITES : CHECKIN_BITES;
  }

  return {
    balance: profileRow?.bitesBalance ?? 0,
    today: bitesEarnedToday(h, userId, now),
    cap: DAILY_CAP_BITES,
    streak,
    checkedInToday,
    nextCheckinBites,
    rules: [...BITES_RULES],
  };
}
