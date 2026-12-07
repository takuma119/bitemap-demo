import { describe, expect, it } from 'vitest';

import {
  INTENT_LAST_END_MIN,
  INTENT_MIN_LEAD_MS,
  INTENT_QUARTER_MINUTES,
  MINUTE_MS,
  NIGHT_END_MIN,
  NIGHT_START_MIN,
} from './constants';
import { intentUntilOptions, isValidIntentUntil } from './intents';
import { taipeiTimeAt } from './time';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Taipei has been UTC+8 without DST since 1980. */
const TAIPEI_OFFSET_MS = 8 * HOUR_MS;
const QUARTER_MS = INTENT_QUARTER_MINUTES * MINUTE_MS;

const DAY = '2026-12-07';

/** An independent reference: scan every minute of the Taipei day. */
function oracle(now: number): number[] {
  const clock = new Date(now + TAIPEI_OFFSET_MS);
  const dayStart =
    Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate()) - TAIPEI_OFFSET_MS;
  const minute = clock.getUTCHours() * 60 + clock.getUTCMinutes();
  if (minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN) return [];

  const options: number[] = [];
  for (let m = 0; m < 24 * 60; m += 1) {
    if (m % INTENT_QUARTER_MINUTES !== 0 || m > INTENT_LAST_END_MIN) continue;
    const at = dayStart + m * MINUTE_MS;
    if (at >= now + INTENT_MIN_LEAD_MS) options.push(at);
  }
  return options;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function at(minute: number): number {
  return taipeiTimeAt(DAY, minute);
}

describe('intentUntilOptions', () => {
  it('starts at the first quarter hour after the 15-minute lead', () => {
    expect(intentUntilOptions(at(12 * 60))[0]).toBe(at(12 * 60 + 15));
    expect(intentUntilOptions(at(12 * 60) + 1)[0]).toBe(at(12 * 60 + 30));
    expect(intentUntilOptions(at(12 * 60 + 14) + 59_000)[0]).toBe(at(12 * 60 + 30));
  });

  it('stops at 22:45 and goes empty once only that quarter is too soon', () => {
    expect(intentUntilOptions(at(22 * 60 + 29) + 59_000)).toEqual([at(INTENT_LAST_END_MIN)]);
    expect(intentUntilOptions(at(22 * 60 + 30) + 1)).toEqual([]);
    expect(intentUntilOptions(at(INTENT_LAST_END_MIN))).toEqual([]);
    expect(intentUntilOptions(at(23 * 60))).toEqual([]);
  });

  it('is empty through the night window', () => {
    expect(intentUntilOptions(at(NIGHT_START_MIN))).toEqual([]);
    expect(intentUntilOptions(at(NIGHT_START_MIN + 30))).toEqual([]);
    expect(intentUntilOptions(at(0))).toEqual([]);
    expect(intentUntilOptions(at(NIGHT_END_MIN - 1) + 59_000)).toEqual([]);
  });

  it('opens at 07:00 with 07:15 first and 22:45 last', () => {
    const options = intentUntilOptions(at(NIGHT_END_MIN));
    expect(options[0]).toBe(at(NIGHT_END_MIN + 15));
    expect(options[options.length - 1]).toBe(at(INTENT_LAST_END_MIN));
  });

  it('lists exactly the oracle for 2,000 random instants', () => {
    const rand = mulberry32(0x1e17);
    const rangeStart = Date.UTC(2026, 0, 1);
    const range = 365 * DAY_MS;
    for (let n = 0; n < 2_000; n += 1) {
      // Keep whole-minute instants half the time so exact-grid boundaries are hit.
      const offset =
        n % 2 === 0 ? Math.floor(rand() * 365 * 24 * 4) * QUARTER_MS : Math.floor(rand() * range);
      const now = rangeStart + offset;
      expect(intentUntilOptions(now)).toEqual(oracle(now));
    }
  });

  it('validates a grid value per instant', () => {
    const now = at(12 * 60);
    expect(isValidIntentUntil(now, at(12 * 60 + 15))).toBe(true);
    expect(isValidIntentUntil(now, at(12 * 60 + 30))).toBe(true);
    expect(isValidIntentUntil(now, at(12 * 60))).toBe(false);
    expect(isValidIntentUntil(now, at(12 * 60 + 20))).toBe(false);
    expect(isValidIntentUntil(at(23 * 60), at(12 * 60))).toBe(false);
  });
});
