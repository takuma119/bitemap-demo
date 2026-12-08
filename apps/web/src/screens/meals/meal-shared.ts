/**
 * Non-component helpers shared by the decided-meal screens (WP4.4): the clock
 * label, the walk minutes and the screen-local toast. They live outside
 * `parts.tsx` so React Fast Refresh sees only components there.
 */
import { DAY_MS, formatHHMM, taipeiDay, taipeiMinute, type MealView } from '@bitemap/shared';
import { useEffect, useState } from 'react';

/** `HH:MM` of an instant in Taipei. */
export function meetClock(at: number): string {
  return formatHHMM(taipeiMinute(at));
}

/** 今天 / 明天 for a meeting; a farther day prints M/D (meals are within 24 h). */
export function meetDayLabel(at: number, now: number): string {
  const day = taipeiDay(at);
  if (day === taipeiDay(now)) return '今天';
  if (day === taipeiDay(now + DAY_MS)) return '明天';
  const [, month, dayOfMonth] = day.split('-');
  return `${Number(month)}/${Number(dayOfMonth)}`;
}

/** The current instant, refreshed every `intervalMs` for stale-ETA rules. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** A meeting's walk from its spot to the chosen place. */
export function walkMinutesOf(meal: MealView): number {
  return meal.place?.walkMinFromMeet ?? 0;
}

export interface ToastState {
  toast: string | null;
  showToast: (message: string) => void;
}

/** A two-second screen-local toast, cleaned up on unmount. */
export function useToast(): ToastState {
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = setTimeout(() => setToast(null), 2_400);
    return () => clearTimeout(timer);
  }, [toast]);

  return { toast, showToast: setToast };
}
