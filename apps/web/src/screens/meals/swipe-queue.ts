/**
 * The offline-tolerant deck swipe queue (WP4.4): a swipe is saved in the
 * background, the UI moves on at once. Failed sends stay in order, are kept in
 * `sessionStorage` under the meal and round so a remount resumes them, and are
 * flushed again on `online` and every `SWIPE_RETRY_MS`.
 *
 * `meals.swipe` upserts per (round, member, place), so replaying an op the
 * server already stored is idempotent.
 */
import { SWIPE_RETRY_MS } from '@bitemap/shared';

export interface SwipeOp {
  placeId: string;
  liked: boolean;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SwipeQueueOptions {
  mealId: string;
  round: number;
  send: (op: SwipeOp) => Promise<unknown>;
  /** Defaults to `sessionStorage`; tests pass a fake. */
  storage?: StorageLike | null;
}

export interface SwipeQueue {
  /** Appends a swipe and starts the flush (never blocks the caller). */
  enqueue(op: SwipeOp): void;
  /** Sends queued ops in order; false when the first failure stopped it. */
  flush(): Promise<boolean>;
  /** Starts the retry interval and the `online` listener. */
  start(): void;
  /** Removes the retry interval and the `online` listener. */
  stop(): void;
  /** The ops still waiting, oldest first. */
  pending(): SwipeOp[];
}

export function swipeQueueKey(mealId: string, round: number): string {
  return `bm.swipe-queue:${mealId}:${round}`;
}

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function isOp(value: unknown): value is SwipeOp {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry['placeId'] === 'string' && typeof entry['liked'] === 'boolean';
}

export function createSwipeQueue(opts: SwipeQueueOptions): SwipeQueue {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const key = swipeQueueKey(opts.mealId, opts.round);

  const load = (): SwipeOp[] => {
    try {
      const raw = storage?.getItem(key) ?? null;
      if (raw === null) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isOp) : [];
    } catch {
      return [];
    }
  };

  const queue = load();
  let flushing = false;
  let retry: ReturnType<typeof setInterval> | null = null;
  let online: (() => void) | null = null;

  const persist = (): void => {
    try {
      if (queue.length === 0) storage?.removeItem(key);
      else storage?.setItem(key, JSON.stringify(queue));
    } catch {
      /* a full or blocked storage keeps the in-memory queue working */
    }
  };

  const flush = async (): Promise<boolean> => {
    if (flushing) return false;
    flushing = true;
    try {
      while (queue.length > 0) {
        const op = queue[0];
        if (op === undefined) break;
        try {
          await opts.send(op);
        } catch {
          return false;
        }
        queue.shift();
        persist();
      }
      return true;
    } finally {
      flushing = false;
    }
  };

  return {
    enqueue(op) {
      queue.push(op);
      persist();
      void flush();
    },
    flush,
    start() {
      if (retry === null) {
        retry = setInterval(() => {
          void flush();
        }, SWIPE_RETRY_MS);
      }
      if (online === null && typeof globalThis.addEventListener === 'function') {
        online = () => {
          void flush();
        };
        globalThis.addEventListener('online', online);
      }
      if (queue.length > 0) void flush();
    },
    stop() {
      if (retry !== null) {
        clearInterval(retry);
        retry = null;
      }
      if (online !== null) {
        globalThis.removeEventListener('online', online);
        online = null;
      }
    },
    pending() {
      return [...queue];
    },
  };
}
