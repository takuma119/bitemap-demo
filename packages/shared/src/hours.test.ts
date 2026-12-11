import { describe, expect, it } from 'vitest';

import {
  WEEK_MINUTES,
  closesAt,
  compressWeek,
  expandWeek,
  isOpenAt,
  normalizeHours,
  openState,
  opensNext,
  validateHours,
  type HoursInterval,
} from './hours';
import { mulberry32 } from './ids';

const MINUTE_MS = 60_000;
/** Monday 00:00 Taipei (2026-12-07); checked against Intl below. */
const ANCHOR_MS = Date.UTC(2026, 11, 6, 16, 0);
const HOUR = 60;

const weekdayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei',
  weekday: 'short',
});
const clockFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function taipeiHHMM(ms: number): string {
  return clockFmt.format(ms);
}

function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function minuteOfWeek(ms: number): number {
  return mod(Math.floor((ms - ANCHOR_MS) / MINUTE_MS), WEEK_MINUTES);
}

/** Start of the epoch minute containing `ms`. */
function minuteStart(ms: number): number {
  return ANCHOR_MS + Math.floor((ms - ANCHOR_MS) / MINUTE_MS) * MINUTE_MS;
}

function bitmapAt(bitmap: ArrayLike<number>, index: number): number {
  return bitmap[index] ?? 0;
}

/** Naive reference: set every open minute of every interval. */
function referenceBitmap(intervals: readonly HoursInterval[]): Uint8Array {
  const bitmap = new Uint8Array(WEEK_MINUTES);
  for (const interval of intervals) {
    for (let minute = interval.openMin; minute < interval.closeMin; minute += 1) {
      bitmap[mod(interval.weekday * 1440 + minute, WEEK_MINUTES)] = 1;
    }
  }
  return bitmap;
}

/**
 * For every week index, the distance to the next index (strictly later in the
 * circular week) holding `target`. 2 × WEEK_MINUTES means "none".
 */
function nextTargetDistance(bitmap: ArrayLike<number>, target: number): Int32Array {
  const doubled = 2 * WEEK_MINUTES;
  const distance = new Int32Array(WEEK_MINUTES);
  let nearest = -1;
  for (let index = doubled - 1; index >= 0; index -= 1) {
    if (index < WEEK_MINUTES) {
      distance[index] = nearest === -1 ? doubled : nearest - index;
    }
    if (bitmapAt(bitmap, mod(index, WEEK_MINUTES)) === target) nearest = index;
  }
  return distance;
}

interface ReferenceState {
  open: boolean;
  closesAt: number | null;
  opensAt: number | null;
}

function referenceState(
  bitmap: Uint8Array,
  nextClosed: Int32Array,
  nextOpen: Int32Array,
  t: number,
): ReferenceState {
  const base = minuteStart(t);
  if (bitmapAt(bitmap, minuteOfWeek(base)) === 1) {
    const distance = nextClosed[minuteOfWeek(base)] ?? 2 * WEEK_MINUTES;
    return {
      open: true,
      closesAt: distance >= 2 * WEEK_MINUTES ? null : base + distance * MINUTE_MS,
      opensAt: null,
    };
  }
  const distance = nextOpen[minuteOfWeek(base)] ?? 2 * WEEK_MINUTES;
  return {
    open: false,
    closesAt: null,
    opensAt: distance >= 2 * WEEK_MINUTES ? null : base + distance * MINUTE_MS,
  };
}

function referenceCloseText(state: ReferenceState): string | null {
  if (state.closesAt === null) return null;
  const text = taipeiHHMM(state.closesAt);
  return text === '00:00' ? '24:00' : text;
}

function referenceOpenText(state: ReferenceState): string | null {
  return state.opensAt === null ? null : taipeiHHMM(state.opensAt);
}

function expectStateMatches(
  hours: readonly HoursInterval[],
  bitmap: Uint8Array,
  nextClosed: Int32Array,
  nextOpen: Int32Array,
  t: number,
): void {
  const expected = referenceState(bitmap, nextClosed, nextOpen, t);
  const actual = openState(hours, t);
  expect(actual).not.toBeNull();
  if (actual === null) return;
  expect(actual.open).toBe(expected.open);
  expect(actual.closesAt).toBe(expected.closesAt);
  expect(actual.opensAt).toBe(expected.opensAt);
  expect(isOpenAt(hours, t)).toBe(expected.open);
  expect(closesAt(hours, t)).toBe(referenceCloseText(expected));
  expect(opensNext(hours, t)).toBe(referenceOpenText(expected));
}

function randomIntervalSet(rng: () => number): HoursInterval[] {
  const count = Math.floor(rng() * 7);
  const intervals: HoursInterval[] = [];
  for (let index = 0; index < count; index += 1) {
    const weekday = Math.floor(rng() * 7);
    const openMin = Math.floor(rng() * 1440);
    const closeMin = openMin + 1 + Math.floor(rng() * (2880 - openMin));
    intervals.push({ weekday, openMin, closeMin });
  }
  return intervals;
}

function randomBitmap(rng: () => number): Uint8Array {
  const mode = rng();
  if (mode < 0.05) {
    const allOpen = new Uint8Array(WEEK_MINUTES);
    allOpen.fill(1);
    return allOpen;
  }
  if (mode < 0.1) return new Uint8Array(WEEK_MINUTES);

  const bitmap = new Uint8Array(WEEK_MINUTES);
  const runs = 1 + Math.floor(rng() * 6);
  for (let run = 0; run < runs; run += 1) {
    const start = Math.floor(rng() * WEEK_MINUTES);
    const length = 1 + Math.floor(rng() * (WEEK_MINUTES / 2));
    for (let offset = 0; offset < length; offset += 1) {
      bitmap[mod(start + offset, WEEK_MINUTES)] = 1;
    }
  }
  return bitmap;
}

describe('hours', () => {
  it('checks the reference weekday anchor, so the oracle below is trustworthy', () => {
    expect(weekdayFmt.format(ANCHOR_MS)).toBe('Mon');
    expect(taipeiHHMM(ANCHOR_MS)).toBe('00:00');
  });

  it('handles a Friday 18:00–02:00 window on Saturday 01:30', () => {
    const hours: HoursInterval[] = [{ weekday: 4, openMin: 18 * HOUR, closeMin: 26 * HOUR }];
    const saturday0130 = Date.parse('2026-12-05T01:30:00+08:00');
    expect(isOpenAt(hours, saturday0130)).toBe(true);
    expect(closesAt(hours, saturday0130)).toBe('02:00');
    expect(opensNext(hours, saturday0130)).toBeNull();
    expect(openState(hours, saturday0130)).toEqual({
      open: true,
      closesAt: Date.parse('2026-12-05T02:00:00+08:00'),
      opensAt: null,
    });
  });

  it('treats a week open 00:00–24:00 every day as 24/7 with no closing time', () => {
    const hours: HoursInterval[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      openMin: 0,
      closeMin: 1440,
    }));
    const t = Date.parse('2026-12-09T03:17:00+08:00');
    expect(isOpenAt(hours, t)).toBe(true);
    expect(closesAt(hours, t)).toBeNull();
    expect(opensNext(hours, t)).toBeNull();
    expect(openState(hours, t)).toEqual({ open: true, closesAt: null, opensAt: null });
  });

  it('reports a closed weekday and the next opening', () => {
    const hours: HoursInterval[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      openMin: 10 * HOUR,
      closeMin: 14 * HOUR,
    }));
    const mondayNoon = Date.parse('2026-12-07T12:00:00+08:00');
    expect(isOpenAt(hours, mondayNoon)).toBe(false);
    expect(closesAt(hours, mondayNoon)).toBeNull();
    expect(opensNext(hours, mondayNoon)).toBe('10:00');
    expect(openState(hours, mondayNoon)).toEqual({
      open: false,
      closesAt: null,
      opensAt: Date.parse('2026-12-08T10:00:00+08:00'),
    });
  });

  it('handles a split day at 15:00 as closed until 17:00', () => {
    const hours: HoursInterval[] = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [
      { weekday, openMin: 11 * HOUR, closeMin: 14 * HOUR },
      { weekday, openMin: 17 * HOUR, closeMin: 21 * HOUR },
    ]);
    const monday1500 = Date.parse('2026-12-07T15:00:00+08:00');
    expect(isOpenAt(hours, monday1500)).toBe(false);
    expect(opensNext(hours, monday1500)).toBe('17:00');
    expect(openState(hours, monday1500)).toEqual({
      open: false,
      closesAt: null,
      opensAt: Date.parse('2026-12-07T17:00:00+08:00'),
    });
  });

  it('shows an interval ending at midnight as 24:00', () => {
    const hours: HoursInterval[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      openMin: 17 * HOUR,
      closeMin: 24 * HOUR,
    }));
    const monday2200 = Date.parse('2026-12-07T22:00:00+08:00');
    expect(closesAt(hours, monday2200)).toBe('24:00');
    expect(openState(hours, monday2200)?.closesAt).toBe(Date.parse('2026-12-08T00:00:00+08:00'));
  });

  it('returns null everywhere for unknown hours', () => {
    const t = Date.parse('2026-12-07T12:00:00+08:00');
    expect(openState(null, t)).toBeNull();
    expect(isOpenAt(null, t)).toBeNull();
    expect(closesAt(null, t)).toBeNull();
    expect(opensNext(null, t)).toBeNull();
  });

  it('treats known empty hours as never open', () => {
    const t = Date.parse('2026-12-07T12:00:00+08:00');
    expect(openState([], t)).toEqual({ open: false, closesAt: null, opensAt: null });
    expect(isOpenAt([], t)).toBe(false);
    expect(closesAt([], t)).toBeNull();
    expect(opensNext([], t)).toBeNull();
  });

  it('normalises a past-midnight interval to itself', () => {
    const interval: HoursInterval = { weekday: 4, openMin: 1080, closeMin: 1560 };
    expect(normalizeHours([interval])).toEqual([interval]);
  });

  it('rejects every invalid field with a RangeError', () => {
    const valid: HoursInterval = { weekday: 0, openMin: 600, closeMin: 720 };
    expect(() => validateHours([valid])).not.toThrow();
    const invalid: HoursInterval[] = [
      { weekday: 7, openMin: 600, closeMin: 720 },
      { weekday: -1, openMin: 600, closeMin: 720 },
      { weekday: 0, openMin: 1440, closeMin: 1500 },
      { weekday: 0, openMin: 600, closeMin: 600 },
      { weekday: 0, openMin: 600, closeMin: 2881 },
      { weekday: 1.5, openMin: 600, closeMin: 720 },
    ];
    for (const interval of invalid) {
      expect(() => validateHours([interval])).toThrow(RangeError);
    }
  });

  it('matches a minute-by-minute oracle over random interval sets', () => {
    const rng = mulberry32(0x486f7572);
    const rangeStart = Date.parse('2025-01-01T00:00:00+08:00');
    const rangeEnd = Date.parse('2028-12-31T23:59:59+08:00');
    const range = rangeEnd - rangeStart;

    for (let setIndex = 0; setIndex < 500; setIndex += 1) {
      const hours = randomIntervalSet(rng);
      expect(() => validateHours(hours)).not.toThrow();
      const bitmap = referenceBitmap(hours);
      expect(Array.from(expandWeek(hours))).toEqual(Array.from(bitmap));
      const nextClosed = nextTargetDistance(bitmap, 0);
      const nextOpen = nextTargetDistance(bitmap, 1);

      for (let sample = 0; sample < 200; sample += 1) {
        const t = rangeStart + Math.floor(rng() * range);
        expectStateMatches(hours, bitmap, nextClosed, nextOpen, t);
      }
      for (const interval of hours) {
        const openAt =
          ANCHOR_MS + mod(interval.weekday * 1440 + interval.openMin, WEEK_MINUTES) * MINUTE_MS;
        const closeAt =
          ANCHOR_MS + mod(interval.weekday * 1440 + interval.closeMin, WEEK_MINUTES) * MINUTE_MS;
        for (const edge of [openAt, closeAt]) {
          expectStateMatches(hours, bitmap, nextClosed, nextOpen, edge - 1);
          expectStateMatches(hours, bitmap, nextClosed, nextOpen, edge);
          expectStateMatches(hours, bitmap, nextClosed, nextOpen, edge + 1);
        }
      }
    }
  }, 60_000);

  it('round-trips random bitmaps through compressWeek and expandWeek', () => {
    const rng = mulberry32(0x6d696e75);
    for (let index = 0; index < 500; index += 1) {
      const bitmap = randomBitmap(rng);
      const compressed = compressWeek(bitmap);
      expect(() => validateHours(compressed)).not.toThrow();
      for (let position = 1; position < compressed.length; position += 1) {
        const previous = compressed[position - 1];
        const current = compressed[position];
        if (previous === undefined || current === undefined) continue;
        const ordered =
          previous.weekday < current.weekday ||
          (previous.weekday === current.weekday && previous.openMin <= current.openMin);
        expect(ordered).toBe(true);
      }
      expect(Array.from(expandWeek(compressed))).toEqual(Array.from(bitmap));
    }
  });

  it('compresses all-open and all-closed weeks canonically', () => {
    const allOpen = new Uint8Array(WEEK_MINUTES);
    allOpen.fill(1);
    expect(compressWeek(allOpen)).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openMin: 0, closeMin: 1440 })),
    );
    expect(compressWeek(new Uint8Array(WEEK_MINUTES))).toEqual([]);
  });

  it('is idempotent under normalizeHours and keeps the canonical order', () => {
    const rng = mulberry32(0x6e6f726d);
    for (let index = 0; index < 500; index += 1) {
      const hours = randomIntervalSet(rng);
      const once = normalizeHours(hours);
      expect(() => validateHours(once)).not.toThrow();
      for (let position = 1; position < once.length; position += 1) {
        const previous = once[position - 1];
        const current = once[position];
        if (previous === undefined || current === undefined) continue;
        expect(
          previous.weekday < current.weekday ||
            (previous.weekday === current.weekday && previous.openMin <= current.openMin),
        ).toBe(true);
      }
      expect(normalizeHours(once)).toEqual(once);
    }
  });
});
