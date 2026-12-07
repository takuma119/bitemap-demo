/**
 * Meal slot and title helpers (§8, the create sheet): the time-of-day slot a
 * `meetAt` falls in, the auto-generated title, and whether a meeting time is
 * valid.
 */
import { MEAL_MEET_STEP_MS, MEAL_MIN_LEAD_MS } from '../constants';
import { addDays, taipeiDay, taipeiMinute, taipeiTimeAt } from '../time';

export type MealSlot = 'breakfast' | 'lunch' | 'tea' | 'dinner' | 'late';

/** The five slot labels; the auto title is built from them. */
export const MEAL_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  tea: '下午茶',
  dinner: '晚餐',
  late: '宵夜',
};

/** Minute-of-day boundaries: 05:00, 10:30, 14:00, 17:00 and 21:00. */
const LATE_UNTIL_MIN = 5 * 60;
const BREAKFAST_UNTIL_MIN = 10 * 60 + 30;
const LUNCH_UNTIL_MIN = 14 * 60;
const TEA_UNTIL_MIN = 17 * 60;
const DINNER_UNTIL_MIN = 21 * 60;

/** The slot for a meeting instant, by Taipei wall-clock minute. */
export function mealSlot(meetAt: number): MealSlot {
  const minute = taipeiMinute(meetAt);
  if (minute < LATE_UNTIL_MIN) return 'late';
  if (minute < BREAKFAST_UNTIL_MIN) return 'breakfast';
  if (minute < LUNCH_UNTIL_MIN) return 'lunch';
  if (minute < TEA_UNTIL_MIN) return 'tea';
  if (minute < DINNER_UNTIL_MIN) return 'dinner';
  return 'late';
}

/** Chinese numerals for 1–10; 2 is 兩, as the copy reads 「兩人組」. */
const ZH_NUMERALS = ['', '一', '兩', '三', '四', '五', '六', '七', '八', '九', '十'] as const;

/** 「午餐四人組」 for 2–10 people, 「午餐飯局」 for one or none. */
export function autoMealTitle(meetAt: number, n: number): string {
  const label = MEAL_SLOT_LABELS[mealSlot(meetAt)];
  if (n <= 1) return `${label}飯局`;
  const numeral = ZH_NUMERALS[Math.min(n, ZH_NUMERALS.length - 1)] ?? '十';
  return `${label}${numeral}人組`;
}

/**
 * Whether `meetAt` is a valid meeting time at `now`: on the 5-minute grid, at
 * least `MEAL_MIN_LEAD_MS` ahead, and no later than 23:55 Taipei tomorrow.
 */
export function meetAtValid(meetAt: number, now: number): boolean {
  if (meetAt % MEAL_MEET_STEP_MS !== 0) return false;
  if (meetAt < now + MEAL_MIN_LEAD_MS) return false;
  const lastMinute = 23 * 60 + 55;
  const latest = taipeiTimeAt(addDays(taipeiDay(now), 1), lastMinute);
  return meetAt <= latest;
}
