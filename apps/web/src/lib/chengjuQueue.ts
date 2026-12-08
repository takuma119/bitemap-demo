/**
 * Client-side queue and seen-state helpers for the 成局 overlay (`screens.md` chengju).
 *
 * The `meal.chengju` realtime handler enqueues the meal id here when the
 * signed-in viewer is in `arrivedMemberKeys` and hasn't seen the sheet yet.
 * `ChengjuWatcher` consumes it and navigates to `/chengju?id=<mealId>`.
 */
import { useSyncExternalStore } from 'react';

/** Missed 成局 sheets are surfaced on app start within 24 h of `meetAt`. */
export const CHENGJU_MISSED_WINDOW_MS = 24 * 60 * 60 * 1000;

export function chengjuSeenKey(mealId: string): string {
  return `bm-chengju-seen:${mealId}`;
}

export function isChengjuSeen(mealId: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(chengjuSeenKey(mealId)) !== null;
  } catch {
    return false;
  }
}

export function markChengjuSeen(mealId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(chengjuSeenKey(mealId), '1');
  } catch {
    // Private mode or quota exceeded: continue without throwing.
  }
}

export interface MissedChengjuCandidate {
  readonly id: string;
  readonly state: string;
  readonly meetAt: number;
  readonly myArrivedAt: number | null;
}

/**
 * Picks the newest unseen `done` meal where the viewer arrived and `meetAt` is
 * within the last 24 hours.
 */
export function pickMissedChengju(
  items: readonly MissedChengjuCandidate[],
  now: number,
  isSeen: (mealId: string) => boolean = isChengjuSeen,
): string | null {
  let best: MissedChengjuCandidate | null = null;
  for (const item of items) {
    if (item.state !== 'done') continue;
    if (item.myArrivedAt === null) continue;
    if (now - item.meetAt > CHENGJU_MISSED_WINDOW_MS) continue;
    if (isSeen(item.id)) continue;
    if (best === null || item.meetAt > best.meetAt) {
      best = item;
    }
  }
  return best?.id ?? null;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let pendingMealId: string | null = null;

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPendingChengju(): string | null {
  return pendingMealId;
}

export function enqueueChengju(mealId: string): void {
  if (pendingMealId === mealId) return;
  pendingMealId = mealId;
  emit();
}

export function consumeChengju(mealId: string): void {
  if (pendingMealId !== mealId) return;
  pendingMealId = null;
  emit();
}

export function resetChengjuQueueForTests(): void {
  pendingMealId = null;
  emit();
}

export function usePendingChengju(): string | null {
  return useSyncExternalStore(subscribe, getPendingChengju, () => null);
}
