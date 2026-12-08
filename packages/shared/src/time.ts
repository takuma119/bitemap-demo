import {
  DAY_MS,
  MINUTE_MS,
  NIGHT_END_MIN,
  NIGHT_START_MIN,
  TAIPEI_UTC_OFFSET_MS,
} from './constants';

export const TAIPEI_TZ = 'Asia/Taipei';

/**
 * Taipei wall-clock helpers. Taiwan has been UTC+8 without DST since 1979, so a
 * fixed offset is exact over the app's range and independent of the host TZ
 * (`Intl` would add nothing but host-locale risk here).
 */
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDay(day: string): { y: number; mo: number; da: number } {
  const match = DAY_PATTERN.exec(day);
  if (match === null) throw new Error(`invalid day key: ${day}`);
  const y = Number(match[1]);
  const mo = Number(match[2]);
  const da = Number(match[3]);
  const date = new Date(Date.UTC(y, mo - 1, da));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== da) {
    throw new Error(`invalid calendar day: ${day}`);
  }
  return { y, mo, da };
}

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** 'YYYY-MM-DD' of `t` in Taipei. */
export function taipeiDay(t: number): string {
  const d = new Date(t + TAIPEI_UTC_OFFSET_MS);
  return `${d.getUTCFullYear().toString().padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(
    d.getUTCDate(),
  )}`;
}

/** Minutes since Taipei midnight of `t`, 0–1439. */
export function taipeiMinute(t: number): number {
  const d = new Date(t + TAIPEI_UTC_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** Weekday of `t` in Taipei, Mon = 0 … Sun = 6. */
export function taipeiWeekday(t: number): number {
  return (new Date(t + TAIPEI_UTC_OFFSET_MS).getUTCDay() + 6) % 7;
}

/** Epoch ms of 00:00 Taipei on the Taipei day of `t`. */
export function taipeiDayStart(t: number): number {
  // Floor division keeps the result correct for instants before the epoch too.
  return Math.floor((t + TAIPEI_UTC_OFFSET_MS) / DAY_MS) * DAY_MS - TAIPEI_UTC_OFFSET_MS;
}

/** Epoch ms of `day` (YYYY-MM-DD) at `minute` (0–1439) Taipei. */
export function taipeiTimeAt(day: string, minute: number): number {
  const { y, mo, da } = parseDay(day);
  return Date.UTC(y, mo - 1, da) - TAIPEI_UTC_OFFSET_MS + minute * MINUTE_MS;
}

/** Calendar day arithmetic on a YYYY-MM-DD key. */
export function addDays(day: string, n: number): string {
  const { y, mo, da } = parseDay(day);
  const d = new Date(Date.UTC(y, mo - 1, da + n));
  return `${d.getUTCFullYear().toString().padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(
    d.getUTCDate(),
  )}`;
}

/** True when the Taipei minute of `t` is in [23:00, 07:00). */
export function isNight(t: number): boolean {
  const minute = taipeiMinute(t);
  return minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN;
}

/** Formats minutes as HH:MM; 1440 → '24:00', 1441–2879 wrap to the same minute the next day. */
export function formatHHMM(min: number): string {
  if (!Number.isInteger(min) || min < 0) throw new Error(`invalid minute: ${min}`);
  // 1440 stays 24:00; larger values wrap as if they were the next day's minute.
  const shown = min > 1440 ? ((min - 1) % 1440) + 1 : min;
  return `${pad2(Math.floor(shown / 60))}:${pad2(shown % 60)}`;
}

/** Inverse of formatHHMM on 0–1440; throws on invalid input. */
export function parseHHMM(s: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(s);
  if (match === null) throw new Error(`invalid HH:MM: ${JSON.stringify(s)}`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) {
    throw new Error(`invalid HH:MM: ${JSON.stringify(s)}`);
  }
  return hours * 60 + minutes;
}

/** Formats an epoch-ms instant as Taipei HH:MM (00:00–23:59). */
export function formatClockHHMM(t: number): string {
  return formatHHMM(taipeiMinute(t));
}
