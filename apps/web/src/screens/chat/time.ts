/** Taipei chat timestamps: list rows, time separators and the plan card. */
import {
  CHAT_TIME_GAP_MINUTES,
  DAY_MS,
  formatHHMM,
  taipeiDay,
  taipeiMinute,
} from '@bitemap/shared';

const MINUTE_MS = 60_000;

/** `M/D` in Taipei, as DM copy prints it. */
function monthDay(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

/** `HH:MM` in Taipei. */
export function chatClock(at: number): string {
  return formatHHMM(taipeiMinute(at));
}

/** 今天 / 昨天 / M/D, by whole Taipei days. */
export function chatDay(at: number, now: number): string {
  const day = taipeiDay(at);
  if (day === taipeiDay(now)) return '今天';
  if (day === taipeiDay(now - DAY_MS)) return '昨天';
  return monthDay(at);
}

/** The 飯局與私訊 row time: HH:MM today, 昨天, else M/D. */
export function listTime(at: number, now: number): string {
  return taipeiDay(at) === taipeiDay(now) ? chatClock(at) : chatDay(at, now);
}

/** The plan card's 「今天|M/D」 half. */
export function planDay(at: number, now: number): string {
  return taipeiDay(at) === taipeiDay(now) ? '今天' : monthDay(at);
}

/**
 * The next `.sys` separator before a message: the first one carries the day,
 * later ones only repeat when the gap is at least `CHAT_TIME_GAP_MINUTES`.
 */
export function chatSeparator(previousAt: number | null, at: number, now: number): string | null {
  if (previousAt === null) return `${chatDay(at, now)} ${chatClock(at)}`;
  if (at - previousAt >= CHAT_TIME_GAP_MINUTES * MINUTE_MS) return chatClock(at);
  return null;
}
