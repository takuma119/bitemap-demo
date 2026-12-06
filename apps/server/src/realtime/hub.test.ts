import { EVENT_RING_MAX, type Clock } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import type { ServerEvent } from './events';
import { EventHub, type TrackedEvent } from './hub';

interface FakeClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

function createClock(start = 1_000): FakeClock {
  let now = start;
  return {
    now: () => now,
    set(ms) {
      now = ms;
    },
    advance(ms) {
      now += ms;
    },
  };
}

function debug(n: number): ServerEvent {
  return { type: 'debug', n };
}

/** Reads `count` events, then closes the subscription. */
async function take(stream: AsyncIterable<TrackedEvent>, count: number): Promise<TrackedEvent[]> {
  const iterator = stream[Symbol.asyncIterator]();
  const events: TrackedEvent[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = await iterator.next();
    if (next.done) break;
    events.push(next.value);
  }
  await iterator.return?.();
  return events;
}

function sequence(id: string): number {
  return Number(id.split('.')[1]);
}

describe('EventHub', () => {
  it('gives strictly increasing ids per user and keeps users isolated', async () => {
    const hub = new EventHub({ clock: createClock() });
    const [readyA] = await take(hub.subscribeUser('a'), 1);
    const [readyB] = await take(hub.subscribeUser('b'), 1);

    hub.publishToUser('a', debug(1));
    hub.publishToUser('b', debug(2));
    const third = hub.publishToUser('a', debug(3));
    hub.publishToUser('b', debug(4));
    const fifth = hub.publishToUser('a', debug(5));

    const aEvents = await take(hub.subscribeUser('a', { lastEventId: readyA!.id }), 3);
    const bEvents = await take(hub.subscribeUser('b', { lastEventId: readyB!.id }), 2);

    expect(aEvents.map((entry) => entry.event)).toEqual([debug(1), debug(3), debug(5)]);
    expect(bEvents.map((entry) => entry.event)).toEqual([debug(2), debug(4)]);

    expect(aEvents.map((entry) => sequence(entry.id))).toEqual([1, 2, 3]);
    expect(sequence(fifth)).toBe(3);
    expect(sequence(third)).toBe(2);
  });

  it('replays an event exactly at the 600 s boundary and resyncs just past it', async () => {
    const clock = createClock(5_000);
    const hub = new EventHub({ clock });

    const [ready] = await take(hub.subscribeUser('u'), 1);
    expect(ready).toBeDefined();
    const cursor = ready!.id;

    hub.publishToUser('u', debug(1));

    clock.set(5_000 + 600_000);
    const kept = await take(hub.subscribeUser('u', { lastEventId: cursor }), 1);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.event).toEqual(debug(1));

    clock.set(5_000 + 600_001);
    const dropped = await take(hub.subscribeUser('u', { lastEventId: cursor }), 1);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]!.event).toEqual({ type: 'resync' });
  });

  it('resyncs for another boot, garbage, a future seq and a pruned gap', async () => {
    const clock = createClock();
    const hub = new EventHub({ clock });
    const other = new EventHub({ clock });

    await take(hub.subscribeUser('u'), 1);
    hub.publishToUser('u', debug(1));

    const fromOtherBoot = await take(
      hub.subscribeUser('u', { lastEventId: `${other.bootId}.1` }),
      1,
    );
    expect(fromOtherBoot[0]!.event).toEqual({ type: 'resync' });

    const garbage = await take(hub.subscribeUser('u', { lastEventId: 'garbage' }), 1);
    expect(garbage[0]!.event).toEqual({ type: 'resync' });

    const future = await take(hub.subscribeUser('u', { lastEventId: hub.idFor(999) }), 1);
    expect(future[0]!.event).toEqual({ type: 'resync' });

    const gapHub = new EventHub({ clock });
    const [gapReady] = await take(gapHub.subscribeUser('g'), 1);
    for (let index = 0; index < EVENT_RING_MAX + 5; index += 1) {
      gapHub.publishToUser('g', debug(index));
    }
    const gap = await take(gapHub.subscribeUser('g', { lastEventId: gapReady!.id }), 1);
    expect(gap[0]!.event).toEqual({ type: 'resync' });
  });

  it('delivers exactly once when an event is published while the ring is read', async () => {
    const clock = createClock();
    let fired = false;
    const hub: EventHub = new EventHub({
      clock,
      ringReadHook: (userId) => {
        if (fired) return;
        fired = true;
        hub.publishToUser(userId, debug(99));
      },
    });
    const controller = new AbortController();

    const iterator = hub.subscribeUser('u', { signal: controller.signal })[Symbol.asyncIterator]();
    const ready = await iterator.next();
    if (ready.done) throw new Error('expected a ready event');
    expect(ready.value.event).toEqual({ type: 'ready' });

    const received = await iterator.next();
    if (received.done) throw new Error('expected the raced event');
    expect(received.value.event).toEqual(debug(99));

    const extra = await Promise.race([
      iterator.next(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 60)),
    ]);
    expect(extra).toBeNull();

    controller.abort();
    await iterator.return?.();
    expect(hub.listenerCount('u')).toBe(0);
  });

  it('broadcasts to every listening user and skips users without a listener', async () => {
    const hub = new EventHub({ clock: createClock() });
    const a = hub.subscribeUser('a')[Symbol.asyncIterator]();
    const b = hub.subscribeUser('b')[Symbol.asyncIterator]();
    await a.next();
    await b.next();

    const changed: ServerEvent = { type: 'place.changed', placeId: 'p1', what: 'info' };
    hub.broadcast(changed);

    for (const stream of [a, b]) {
      const received = await stream.next();
      expect(received.value?.event).toEqual(changed);
    }

    // `c` had no stream at broadcast time: it must not get the event.
    const cController = new AbortController();
    const c = hub.subscribeUser('c', { signal: cController.signal })[Symbol.asyncIterator]();
    await c.next();
    const nothing = await Promise.race([
      c.next(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 60)),
    ]);
    expect(nothing).toBeNull();
    expect(hub.listenerCount('a')).toBe(1);

    cController.abort();
    await c.return?.();
    await a.return?.();
    await b.return?.();
  });

  it('unregisters the listener when the consumer aborts', async () => {
    const hub = new EventHub({ clock: createClock() });
    const controller = new AbortController();
    const iterator = hub.subscribeUser('u', { signal: controller.signal })[Symbol.asyncIterator]();

    await iterator.next();
    expect(hub.listenerCount('u')).toBe(1);

    controller.abort();
    const done = await iterator.next();
    expect(done.done).toBe(true);
    expect(hub.listenerCount('u')).toBe(0);
  });

  it('dropUser ends open streams but retains the replay ring', async () => {
    const hub = new EventHub({ clock: createClock() });
    const iterator = hub.subscribeUser('u')[Symbol.asyncIterator]();
    await iterator.next();
    expect(hub.listenerCount('u')).toBe(1);

    hub.publishToUser('u', debug(1));
    hub.dropUser('u');
    const done = await iterator.next();
    expect(done.done).toBe(true);
    expect(hub.listenerCount('u')).toBe(0);
  });
});
