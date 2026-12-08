/**
 * WP4.3 發起約飯: the time wheel options/default against a brute-force minute
 * scan of `meetAtValid`, and meeting-point snapping at the 80 m boundary.
 */
import {
  MEAL_MEET_STEP_MS,
  addDays,
  destination,
  meetAtValid,
  taipeiDay,
  taipeiMinute,
  taipeiTimeAt,
} from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  MEAL_HOURS,
  defaultMealSelection,
  firstEnabledOverall,
  firstEnabledSelection,
  mealTimeSummary,
  resolveMealSelection,
  selectionInstant,
  snapMeet,
  type MeetSpot,
  type MealTimeSelection,
} from './mealNewModel';

const LEAD_MS = 15 * 60_000;
const DEFAULT_LEAD_MS = 30 * 60_000;

function at(hhmm: string): number {
  return Date.parse(`2026-12-07T${hhmm}:00+08:00`);
}

/** The first instant the server accepts, scanning every 5-minute row. */
function bruteFirstEnabled(now: number): number | null {
  const latest = taipeiTimeAt(addDays(taipeiDay(now), 1), 23 * 60 + 55);
  const start = Math.ceil((now + LEAD_MS) / MEAL_MEET_STEP_MS) * MEAL_MEET_STEP_MS;
  for (let candidate = start; candidate <= latest; candidate += MEAL_MEET_STEP_MS) {
    if (!meetAtValid(candidate, now)) continue;
    const minute = taipeiMinute(candidate);
    if (minute < 9 * 60 || minute > 23 * 60 + 55) continue;
    return candidate;
  }
  return null;
}

/** The first :00/:30 row at least 30 minutes ahead, inside the wheel's hours. */
function bruteDefault(now: number): number {
  const day = taipeiDay(now);
  for (const offset of [0, 1] as const) {
    for (let minuteOfDay = 9 * 60; minuteOfDay <= 23 * 60 + 30; minuteOfDay += 30) {
      const candidate = taipeiTimeAt(addDays(day, offset), minuteOfDay);
      if (candidate - now >= DEFAULT_LEAD_MS) return candidate;
    }
  }
  throw new Error('the rule always has a candidate within tomorrow 23:30');
}

function expectSame(selection: MealTimeSelection | null, now: number, expected: number): void {
  expect(selection, `no enabled row for ${new Date(now).toISOString()}`).not.toBeNull();
  if (selection === null) return;
  expect(selectionInstant(now, selection)).toBe(expected);
}

describe('meal time wheel', () => {
  it('first enables 09:00 today at 06:22', () => {
    const now = at('06:22');
    expectSame(firstEnabledSelection(now, 0), now, taipeiTimeAt(taipeiDay(now), 9 * 60));
    expectSame(firstEnabledOverall(now), now, taipeiTimeAt(taipeiDay(now), 9 * 60));
    expectSame(defaultMealSelection(now), now, taipeiTimeAt(taipeiDay(now), 9 * 60));
    expect(mealTimeSummary(defaultMealSelection(now))).toBe('今天 9:00');
  });

  it('first enables 12:25 and defaults to 13:00 at 12:08', () => {
    const now = at('12:08');
    expectSame(firstEnabledSelection(now, 0), now, taipeiTimeAt(taipeiDay(now), 12 * 60 + 25));
    expectSame(defaultMealSelection(now), now, taipeiTimeAt(taipeiDay(now), 13 * 60));
    expect(mealTimeSummary(defaultMealSelection(now))).toBe('今天 13:00');
  });

  it('has no enabled row today and defaults to tomorrow 09:00 at 23:50', () => {
    const now = at('23:50');
    expect(firstEnabledSelection(now, 0)).toBeNull();
    expectSame(firstEnabledOverall(now), now, taipeiTimeAt(addDays(taipeiDay(now), 1), 9 * 60));
    expectSame(defaultMealSelection(now), now, taipeiTimeAt(addDays(taipeiDay(now), 1), 9 * 60));
    expect(mealTimeSummary(defaultMealSelection(now))).toBe('明天 9:00');
  });

  it('agrees with a brute-force scan at every minute of the day', () => {
    // 1440 wall-clock minutes, five step offsets each; cheap enough.
    const day = '2026-12-07';
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const hh = String(Math.floor(minute / 60)).padStart(2, '0');
      const mm = String(minute % 60).padStart(2, '0');
      const now = Date.parse(`${day}T${hh}:${mm}:00+08:00`);
      const first = bruteFirstEnabled(now);
      expectSame(firstEnabledOverall(now), now, first ?? -1);
      expectSame(defaultMealSelection(now), now, bruteDefault(now));
    }
  });

  it('moves a disabled selection forward to the first enabled row', () => {
    const now = at('12:08');
    const early: MealTimeSelection = { day: 0, hourIndex: 0, minuteIndex: 0 };
    expect(resolveMealSelection(now, early)).toEqual({
      day: 0,
      hourIndex: 3,
      minuteIndex: 5,
    });
    const late: MealTimeSelection = { day: 0, hourIndex: MEAL_HOURS.length - 1, minuteIndex: 11 };
    const nowLate = at('23:50');
    expect(resolveMealSelection(nowLate, late)).toEqual({ day: 1, hourIndex: 0, minuteIndex: 0 });
    expect(selectionValid(nowLate, resolveMealSelection(nowLate, late))).toBe(true);
  });
});

function selectionValid(now: number, selection: MealTimeSelection): boolean {
  return meetAtValid(selectionInstant(now, selection), now);
}

describe('spot snapping', () => {
  const spot: MeetSpot = { id: 'spot-1', name: '校門口', lat: 24.957228, lng: 121.240428 };
  const other: MeetSpot = { id: 'spot-2', name: '圖書館前', lat: 24.958276, lng: 121.241094 };

  it('snaps at 79 m and labels 附近 at 81 m', () => {
    for (const bearing of [0, 45, 90, 180, 270, 315]) {
      const near = destination(spot, bearing, 79);
      const snapped = snapMeet([spot], near.lat, near.lng);
      expect(snapped?.kind, `bearing ${bearing}`).toBe('spot');
      expect(snapped).toMatchObject({ spotId: spot.id, label: spot.name });
    }
    for (const bearing of [0, 45, 90, 180, 270, 315]) {
      const far = destination(spot, bearing, 81);
      const snapped = snapMeet([spot], far.lat, far.lng);
      expect(snapped?.kind, `bearing ${bearing}`).toBe('point');
      expect(snapped).toMatchObject({ label: '校門口附近', lat: far.lat, lng: far.lng });
    }
  });

  it('picks the nearest of several town spots', () => {
    const nearOther = destination(other, 90, 20);
    expect(snapMeet([spot, other], nearOther.lat, nearOther.lng)).toMatchObject({
      spotId: other.id,
      label: other.name,
    });
  });

  it('returns null without any town spot', () => {
    expect(snapMeet([], 24.95, 121.24)).toBeNull();
  });
});
