/**
 * Non-component helpers shared by the decided-meal screens (WP4.4): the clock
 * label, the walk minutes and the screen-local toast. They live outside
 * `parts.tsx` so React Fast Refresh sees only components there.
 */
import { formatHHMM, taipeiMinute, type MealView } from '@bitemap/shared';
import { useEffect, useState } from 'react';

/** `HH:MM` of an instant in Taipei. */
export function meetClock(at: number): string {
  return formatHHMM(taipeiMinute(at));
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
