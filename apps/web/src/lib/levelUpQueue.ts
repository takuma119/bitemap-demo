/**
 * Client-side queue for pending level-up celebrations (`screens.md` levelup).
 *
 * The `rewards` realtime handler enqueues each `levelUp` payload here; the
 * queue survives page reloads in `sessionStorage`, de-duplicates by level, and
 * is consumed by `LevelUpWatcher` once the user leaves any blocking flow.
 */
import { useSyncExternalStore } from 'react';

export interface LevelUpEntry {
  readonly level: number;
  readonly rewards: readonly string[];
}

export const LEVEL_UP_QUEUE_STORAGE_KEY = 'bm:levelup-queue';

/** Screens that must finish before a queued level-up celebration takes over. */
export const LEVEL_UP_BLOCKED_SCREENS: ReadonlySet<string> = new Set([
  'map-arrive',
  'stamp',
  'stamp-dry',
  'chengju',
  'levelup',
]);

type Listener = () => void;

const listeners = new Set<Listener>();

function readStorage(): readonly LevelUpEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(LEVEL_UP_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: LevelUpEntry[] = [];
    const seen = new Set<number>();
    for (const entry of parsed) {
      if (
        entry !== null &&
        typeof entry === 'object' &&
        typeof (entry as { level?: unknown }).level === 'number' &&
        Number.isInteger((entry as { level: number }).level) &&
        Array.isArray((entry as { rewards?: unknown }).rewards) &&
        (entry as { rewards: unknown[] }).rewards.every((r) => typeof r === 'string')
      ) {
        const level = (entry as { level: number }).level;
        if (seen.has(level)) continue;
        seen.add(level);
        items.push({ level, rewards: [...(entry as { rewards: string[] }).rewards] });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function writeStorage(next: readonly LevelUpEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (next.length === 0) {
      window.sessionStorage.removeItem(LEVEL_UP_QUEUE_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(LEVEL_UP_QUEUE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Storage quota or private mode: keep the in-memory queue working.
  }
}

let queue: readonly LevelUpEntry[] = readStorage();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLevelUpQueue(): readonly LevelUpEntry[] {
  return queue;
}

export function peekLevelUp(): LevelUpEntry | null {
  return queue[0] ?? null;
}

export function enqueueLevelUp(entry: LevelUpEntry): void {
  if (queue.some((existing) => existing.level === entry.level)) return;
  queue = [...queue, { level: entry.level, rewards: [...entry.rewards] }];
  writeStorage(queue);
  emit();
}

export function dequeueLevelUp(): LevelUpEntry | null {
  const head = queue[0];
  if (head === undefined) return null;
  queue = queue.slice(1);
  writeStorage(queue);
  emit();
  return head;
}

export function clearLevelUpQueue(): void {
  if (queue.length === 0) {
    writeStorage([]);
    return;
  }
  queue = [];
  writeStorage(queue);
  emit();
}

export function useLevelUpQueue(): readonly LevelUpEntry[] {
  return useSyncExternalStore(subscribe, getLevelUpQueue, getLevelUpQueue);
}
