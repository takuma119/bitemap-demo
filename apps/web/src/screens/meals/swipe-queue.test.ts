/** The deck swipe queue (WP4.4): order, idempotent success and remount. */
import { describe, expect, it } from 'vitest';

import { createSwipeQueue, swipeQueueKey, type SwipeOp } from './swipe-queue';

interface FakeStorage {
  map: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function fakeStorage(): FakeStorage {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const A: SwipeOp = { placeId: 'place-a', liked: true };
const B: SwipeOp = { placeId: 'place-b', liked: false };
const C: SwipeOp = { placeId: 'place-c', liked: true };

describe('createSwipeQueue', () => {
  it('retries a failed send in order and never re-sends a success', async () => {
    const storage = fakeStorage();
    const sent: SwipeOp[] = [];
    let failures = 1;
    const queue = createSwipeQueue({
      mealId: 'meal-1',
      round: 1,
      storage,
      send: (op) => {
        sent.push(op);
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error('offline'));
        }
        return Promise.resolve();
      },
    });

    queue.enqueue(A);
    queue.enqueue(B);
    await expect.poll(() => queue.flush()).toBe(true);
    expect(sent).toEqual([A, A, B]);

    // A later flush resends nothing.
    expect(await queue.flush()).toBe(true);
    expect(sent).toEqual([A, A, B]);
    expect(queue.pending()).toEqual([]);
    expect(storage.map.has(swipeQueueKey('meal-1', 1))).toBe(false);
    queue.stop();
  });

  it('keeps a failed op for a remount and sends it in order then', async () => {
    const storage = fakeStorage();
    const firstSent: SwipeOp[] = [];
    const first = createSwipeQueue({
      mealId: 'meal-2',
      round: 3,
      storage,
      send: (op) => {
        firstSent.push(op);
        return Promise.reject(new Error('offline'));
      },
    });

    first.enqueue(A);
    first.enqueue(B);
    await first.flush();
    expect(first.pending()).toEqual([A, B]);
    first.stop();

    const stored = JSON.parse(storage.map.get(swipeQueueKey('meal-2', 3)) ?? '[]') as SwipeOp[];
    expect(stored).toEqual([A, B]);

    const sent: SwipeOp[] = [];
    const second = createSwipeQueue({
      mealId: 'meal-2',
      round: 3,
      storage,
      send: (op) => {
        sent.push(op);
        return Promise.resolve();
      },
    });
    expect(second.pending()).toEqual([A, B]);
    expect(await second.flush()).toBe(true);
    expect(sent).toEqual([A, B]);
    second.stop();
  });

  it('serialises concurrent enqueues and keeps only failures', async () => {
    const sent: SwipeOp[] = [];
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const queue = createSwipeQueue({
      mealId: 'meal-3',
      round: 1,
      storage: fakeStorage(),
      send: async (op) => {
        sent.push(op);
        if (op === A) await gate;
      },
    });

    queue.enqueue(A);
    queue.enqueue(B);
    queue.enqueue(C);
    await expect.poll(() => sent.length).toBe(1);
    openGate();
    await expect.poll(() => queue.pending().length).toBe(0);
    expect(sent).toEqual([A, B, C]);
    queue.stop();
  });
});
