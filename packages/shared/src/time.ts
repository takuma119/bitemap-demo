/* eslint-disable @typescript-eslint/no-unused-vars -- stubs: parameter names document the contract */
export const TAIPEI_TZ = 'Asia/Taipei';

/** 'YYYY-MM-DD' of `t` in Taipei. */
export function taipeiDay(t: number): string {
  throw new Error('not implemented');
}

/** Minutes since Taipei midnight of `t`, 0–1439. */
export function taipeiMinute(t: number): number {
  throw new Error('not implemented');
}

/** Weekday of `t` in Taipei, Mon = 0 … Sun = 6. */
export function taipeiWeekday(t: number): number {
  throw new Error('not implemented');
}

/** Epoch ms of 00:00 Taipei on the Taipei day of `t`. */
export function taipeiDayStart(t: number): number {
  throw new Error('not implemented');
}

/** Epoch ms of `day` (YYYY-MM-DD) at `minute` (0–1439) Taipei. */
export function taipeiTimeAt(day: string, minute: number): number {
  throw new Error('not implemented');
}

/** Calendar day arithmetic on a YYYY-MM-DD key. */
export function addDays(day: string, n: number): string {
  throw new Error('not implemented');
}

/** True when the Taipei minute of `t` is in [23:00, 07:00). */
export function isNight(t: number): boolean {
  throw new Error('not implemented');
}

/** Formats minutes as HH:MM; 1440 → '24:00', 1441–2879 wrap to the same minute the next day. */
export function formatHHMM(min: number): string {
  throw new Error('not implemented');
}

/** Inverse of formatHHMM on 0–1440; throws on invalid input. */
export function parseHHMM(s: string): number {
  throw new Error('not implemented');
}
