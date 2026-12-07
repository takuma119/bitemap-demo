/**
 * §7 想約飯 intent time grid. The end time is picked from a fixed quarter-hour
 * grid: it must be at least `INTENT_MIN_LEAD_MS` away and no later than 22:45
 * Taipei, and no intent may outlive 23:00 (nobody sees ghosts at night).
 */
import {
  INTENT_LAST_END_MIN,
  INTENT_MIN_LEAD_MS,
  INTENT_QUARTER_MINUTES,
  MINUTE_MS,
  NIGHT_END_MIN,
  NIGHT_START_MIN,
} from './constants';
import { taipeiDayStart, taipeiMinute } from './time';

const QUARTER_MS = INTENT_QUARTER_MINUTES * MINUTE_MS;

/**
 * Every valid intent end time for `now`, ascending: quarter hours of now's
 * Taipei day between `now + INTENT_MIN_LEAD_MS` and 22:45. Empty during the
 * night window (23:00–07:00) and after the last quarter hour has passed.
 */
export function intentUntilOptions(now: number): number[] {
  const minute = taipeiMinute(now);
  if (minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN) return [];

  const dayStart = taipeiDayStart(now);
  const earliest = now + INTENT_MIN_LEAD_MS;
  const firstQuarter = Math.ceil((earliest - dayStart) / QUARTER_MS);
  const options: number[] = [];
  for (
    let quarter = firstQuarter;
    quarter * INTENT_QUARTER_MINUTES <= INTENT_LAST_END_MIN;
    quarter += 1
  ) {
    options.push(dayStart + quarter * QUARTER_MS);
  }
  return options;
}

/** True when `untilAt` is one of `intentUntilOptions(now)`. */
export function isValidIntentUntil(now: number, untilAt: number): boolean {
  return intentUntilOptions(now).includes(untilAt);
}
