/**
 * Weekly opening hours and open-now queries.
 *
 * The implementation lands in WP2.1; this module currently only states the
 * interface the acceptance tests are written against.
 */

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
  void intervals;
  throw new Error('not implemented');
}

/** Expands weekly intervals into a 10080-entry open bitmap. */
export function expandWeek(intervals: readonly HoursInterval[]): Uint8Array {
  void intervals;
  throw new Error('not implemented');
}

/** Compresses an open bitmap back into the canonical interval list. */
export function compressWeek(bitmap: ArrayLike<number>): HoursInterval[] {
  void bitmap;
  throw new Error('not implemented');
}

/** Validates then canonicalises an interval list. */
export function normalizeHours(intervals: readonly HoursInterval[]): HoursInterval[] {
  void intervals;
  throw new Error('not implemented');
}

/** Open state at `t`; null when the hours are unknown. */
export interface OpenState {
  open: boolean;
  closesAt: number | null;
  opensAt: number | null;
}

/** Open state at `t`; null when the hours are unknown. */
export function openState(hours: WeeklyHours, t: number): OpenState | null {
  void hours;
  void t;
  throw new Error('not implemented');
}

/** Whether the place is open at `t`; null when the hours are unknown. */
export function isOpenAt(hours: WeeklyHours, t: number): boolean | null {
  void hours;
  void t;
  throw new Error('not implemented');
}

/** Taipei `HH:MM` when the current run ends, or null. */
export function closesAt(hours: WeeklyHours, t: number): string | null {
  void hours;
  void t;
  throw new Error('not implemented');
}

/** Taipei `HH:MM` of the next opening, or null. */
export function opensNext(hours: WeeklyHours, t: number): string | null {
  void hours;
  void t;
  throw new Error('not implemented');
}
