import { describe, expect, it } from 'vitest';

import { MEAL_MEET_STEP_MS, MEAL_MIN_LEAD_MS } from '../constants';
import { taipeiDay, taipeiMinute, taipeiTimeAt } from '../time';
import { MEAL_SLOT_LABELS, autoMealTitle, mealSlot, meetAtValid } from './title';

const TODAY = '2026-12-07';
const TOMORROW = '2026-12-08';
const NOW = taipeiTimeAt(TODAY, 12 * 60);

describe('mealSlot', () => {
  it('matches an independent minute scan across two Taipei days', () => {
    const start = taipeiTimeAt(TODAY, 0);
    const end = taipeiTimeAt('2026-12-09', 0);
    for (let t = start; t < end; t += 5 * 60_000) {
      const minute = taipeiMinute(t);
      const expected =
        minute < 5 * 60
          ? 'late'
          : minute < 10 * 60 + 30
            ? 'breakfast'
            : minute < 14 * 60
              ? 'lunch'
              : minute < 17 * 60
                ? 'tea'
                : minute < 21 * 60
                  ? 'dinner'
                  : 'late';
      expect(mealSlot(t), `minute=${minute}`).toBe(expected);
    }
  });

  it('switches exactly at each boundary (minute ± 1)', () => {
    const cases: Array<[number, string]> = [
      [5 * 60, 'breakfast'],
      [10 * 60 + 30, 'lunch'],
      [14 * 60, 'tea'],
      [17 * 60, 'dinner'],
      [21 * 60, 'late'],
    ];
    for (const [boundary, slot] of cases) {
      expect(mealSlot(taipeiTimeAt(TODAY, boundary - 1))).not.toBe(slot);
      expect(mealSlot(taipeiTimeAt(TODAY, boundary))).toBe(slot);
    }
  });
});

describe('autoMealTitle', () => {
  const lunch = taipeiTimeAt(TODAY, 12 * 60);
  const late = taipeiTimeAt(TODAY, 2 * 60);

  it('labels every slot', () => {
    expect(MEAL_SLOT_LABELS).toEqual({
      breakfast: '早餐',
      lunch: '午餐',
      tea: '下午茶',
      dinner: '晚餐',
      late: '宵夜',
    });
  });

  it('uses 人組 for 2–10 and 飯局 for one or none', () => {
    expect(autoMealTitle(lunch, 2)).toBe('午餐兩人組');
    expect(autoMealTitle(lunch, 3)).toBe('午餐三人組');
    expect(autoMealTitle(lunch, 4)).toBe('午餐四人組');
    expect(autoMealTitle(lunch, 10)).toBe('午餐十人組');
    expect(autoMealTitle(lunch, 1)).toBe('午餐飯局');
    expect(autoMealTitle(lunch, 0)).toBe('午餐飯局');
    expect(autoMealTitle(late, 3)).toBe('宵夜三人組');
  });
});

describe('meetAtValid', () => {
  it('matches a 5-minute grid scan around both limits', () => {
    const latest = taipeiTimeAt(TOMORROW, 23 * 60 + 55);
    const start = NOW - 30 * 60_000;
    const end = taipeiTimeAt('2026-12-09', 0) + 10 * 60_000;
    for (let t = start; t <= end; t += MEAL_MEET_STEP_MS) {
      const expected = t >= NOW + MEAL_MIN_LEAD_MS && t <= latest;
      expect(meetAtValid(t, NOW), `t=${t} (${taipeiDay(t)} ${taipeiMinute(t)})`).toBe(expected);
    }
  });

  it('rejects off-grid times, including ±1 ms around a grid point', () => {
    const onGrid = NOW + 30 * 60_000;
    expect(onGrid % MEAL_MEET_STEP_MS).toBe(0);
    expect(meetAtValid(onGrid, NOW)).toBe(true);
    expect(meetAtValid(onGrid + 1, NOW)).toBe(false);
    expect(meetAtValid(onGrid - 1, NOW)).toBe(false);
  });

  it('holds the lead boundary ± one step', () => {
    const first = NOW + MEAL_MIN_LEAD_MS;
    expect(meetAtValid(first - MEAL_MEET_STEP_MS, NOW)).toBe(false);
    expect(meetAtValid(first, NOW)).toBe(true);
    expect(meetAtValid(first + MEAL_MEET_STEP_MS, NOW)).toBe(true);
  });

  it('holds the tomorrow 23:55 boundary ± one step', () => {
    const latest = taipeiTimeAt(TOMORROW, 23 * 60 + 55);
    expect(meetAtValid(latest, NOW)).toBe(true);
    expect(meetAtValid(latest + MEAL_MEET_STEP_MS, NOW)).toBe(false);
  });
});
