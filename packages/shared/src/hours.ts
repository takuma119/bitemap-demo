/**
 * Weekly opening hours and open-now queries (§20.1).
 *
 * The week is a 10080-minute circular tape: index = weekday × 1440 + minute
 * (weekday 0 = Monday). Intervals may reach past midnight (`closeMin` up to
 * 2880); a closed minute is any index where the tape is 0.
 */
import { MINUTE_MS } from './constants';
import { formatHHMM, taipeiDayStart, taipeiMinute, taipeiWeekday } from './time';

/** weekday 0 = Monday … 6 = Sunday (Taipei); openMin 0–1439; openMin < closeMin ≤ 2880 (> 1440 = past midnight). */
export interface HoursInterval {
  weekday: number;
  openMin: number;
  closeMin: number;
}

/** null = unknown hours. [] = known, never open. */
export type WeeklyHours = readonly HoursInterval[] | null;

/** Minutes in a week: 7 × 1440. */
export const WEEK_MINUTES = 10_080;

/** Throws a RangeError when any field is out of range or not an integer. */
export function validateHours(intervals: readonly HoursInterval[]): void {
  for (const interval of intervals) {
    if (!Number.isInteger(interval.weekday) || interval.weekday < 0 || interval.weekday > 6) {
      throw new RangeError(`invalid weekday: ${String(interval.weekday)}`);
    }
    if (!Number.isInteger(interval.openMin) || interval.openMin < 0 || interval.openMin > 1439) {
      throw new RangeError(`invalid openMin: ${String(interval.openMin)}`);
    }
    if (!Number.isInteger(interval.closeMin) || interval.closeMin < 1 || interval.closeMin > 2880) {
      throw new RangeError(`invalid closeMin: ${String(interval.closeMin)}`);
    }
    if (interval.closeMin <= interval.openMin) {
      throw new RangeError(
        `closeMin ${interval.closeMin} must be after openMin ${interval.openMin}`,
      );
    }
  }
}

function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

/** Expands weekly intervals into a 10080-entry open bitmap. */
export function expandWeek(intervals: readonly HoursInterval[]): Uint8Array {
  const bitmap = new Uint8Array(WEEK_MINUTES);
  for (const interval of intervals) {
    const start = interval.weekday * 1440 + interval.openMin;
    const end = start + (interval.closeMin - interval.openMin);
    // `fill` is a native memset; long overnight runs cost two of them.
    if (end <= WEEK_MINUTES) bitmap.fill(1, start, end);
    else {
      bitmap.fill(1, start, WEEK_MINUTES);
      bitmap.fill(1, 0, end - WEEK_MINUTES);
    }
  }
  return bitmap;
}

/**
 * Compresses an open bitmap back into the canonical interval list.
 *
 * A run that starts mid-day may extend into the next day (giving the compact
 * past-midnight form), but a run piece that starts at midnight is emitted as
 * its own single-day interval. That makes all-open weeks compress to seven
 * `00:00–24:00` intervals while `{ weekday: 4, openMin: 1080, closeMin: 1560 }`
 * normalises to itself.
 */
export function compressWeek(bitmap: ArrayLike<number>): HoursInterval[] {
  const intervals: HoursInterval[] = [];
  let index = 0;
  while (index < WEEK_MINUTES) {
    if ((bitmap[index] ?? 0) === 0) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < WEEK_MINUTES && (bitmap[index] ?? 0) === 1) index += 1;
    const end = index;

    let cursor = start;
    while (cursor < end) {
      const day = Math.floor(cursor / 1440);
      const dayStart = day * 1440;
      if (cursor === dayStart) {
        const pieceEnd = Math.min(end, dayStart + 1440);
        intervals.push({ weekday: day, openMin: 0, closeMin: pieceEnd - dayStart });
        cursor = pieceEnd;
      } else {
        const pieceEnd = Math.min(end, dayStart + 2880);
        intervals.push({
          weekday: day,
          openMin: cursor - dayStart,
          closeMin: pieceEnd - dayStart,
        });
        cursor = pieceEnd;
      }
    }
  }
  return intervals;
}

/** Validates then canonicalises an interval list. */
export function normalizeHours(intervals: readonly HoursInterval[]): HoursInterval[] {
  validateHours(intervals);
  return compressWeek(expandWeek(intervals));
}

/** Open state at `t`; null when the hours are unknown. */
export interface OpenState {
  open: boolean;
  closesAt: number | null;
  opensAt: number | null;
}

interface WeekInfo {
  readonly bitmap: Uint8Array;
  /** Steps from each index to the next closed minute (2 × week = never). */
  readonly nextClosed: Int32Array;
  /** Steps from each index to the next open minute (2 × week = never). */
  readonly nextOpen: Int32Array;
}

/**
 * Per-list cache of the expanded week and its next-change distances. Lists are
 * immutable, so a WeakMap keyed by the array is safe and keeps queries cheap
 * without any process-wide precomputation.
 */
const weekCache = new WeakMap<object, WeekInfo>();

function nextChangeDistance(bitmap: Uint8Array, target: number): Int32Array {
  const doubled = 2 * WEEK_MINUTES;
  const distance = new Int32Array(WEEK_MINUTES);
  const open = new Uint8Array(doubled);
  open.set(bitmap);
  open.set(bitmap, WEEK_MINUTES);
  let nearest = -1;
  for (let index = doubled - 1; index >= 0; index -= 1) {
    if (index < WEEK_MINUTES) {
      distance[index] = nearest === -1 ? doubled : nearest - index;
    }
    if (open[index] === target) nearest = index;
  }
  return distance;
}

function weekInfo(hours: readonly HoursInterval[]): WeekInfo {
  const cached = weekCache.get(hours);
  if (cached !== undefined) return cached;
  const bitmap = expandWeek(hours);
  const info: WeekInfo = {
    bitmap,
    nextClosed: nextChangeDistance(bitmap, 0),
    nextOpen: nextChangeDistance(bitmap, 1),
  };
  weekCache.set(hours, info);
  return info;
}

/** Open state at `t`; null when the hours are unknown. */
export function openState(hours: WeeklyHours, t: number): OpenState | null {
  if (hours === null) return null;
  const info = weekInfo(hours);
  const base = taipeiDayStart(t) + taipeiMinute(t) * MINUTE_MS;
  const start = mod(taipeiWeekday(base) * 1440 + taipeiMinute(base), WEEK_MINUTES);
  const doubled = 2 * WEEK_MINUTES;

  if (info.bitmap[start] === 1) {
    const distance = info.nextClosed[start] ?? doubled;
    return {
      open: true,
      closesAt: distance >= doubled ? null : base + distance * MINUTE_MS,
      opensAt: null,
    };
  }
  const distance = info.nextOpen[start] ?? doubled;
  return {
    open: false,
    closesAt: null,
    opensAt: distance >= doubled ? null : base + distance * MINUTE_MS,
  };
}

/** Whether the place is open at `t`; null when the hours are unknown. */
export function isOpenAt(hours: WeeklyHours, t: number): boolean | null {
  return openState(hours, t)?.open ?? null;
}

/** Taipei `HH:MM` when the current run ends, or null. */
export function closesAt(hours: WeeklyHours, t: number): string | null {
  const state = openState(hours, t);
  if (state === null || state.closesAt === null) return null;
  const text = formatHHMM(taipeiMinute(state.closesAt));
  return text === '00:00' ? '24:00' : text;
}

/** Taipei `HH:MM` of the next opening, or null. */
export function opensNext(hours: WeeklyHours, t: number): string | null {
  const state = openState(hours, t);
  if (state === null || state.opensAt === null) return null;
  return formatHHMM(taipeiMinute(state.opensAt));
}
