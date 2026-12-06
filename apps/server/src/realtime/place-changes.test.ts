import { PLACE_CHANGED_COALESCE_MS } from '@bitemap/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ServerEvent } from './events';
import type { EventHub } from './hub';
import { notifyPlaceChanged } from './place-changes';

type PlaceChanged = Extract<ServerEvent, { type: 'place.changed' }>;

function fakeHub(): { hub: EventHub; events: PlaceChanged[] } {
  const events: PlaceChanged[] = [];
  const hub = {
    broadcast: (event: ServerEvent) => {
      if (event.type === 'place.changed') events.push(event);
    },
  } as unknown as EventHub;
  return { hub, events };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('notifyPlaceChanged', () => {
  it('sends the first event at once and one trailing event for a burst', () => {
    const { hub, events } = fakeHub();
    notifyPlaceChanged(hub, 'p1', 'info');
    for (let index = 0; index < 4; index += 1) {
      vi.advanceTimersByTime(200);
      notifyPlaceChanged(hub, 'p1', 'info');
    }
    expect(events).toEqual([{ type: 'place.changed', placeId: 'p1', what: 'info' }]);

    vi.advanceTimersByTime(PLACE_CHANGED_COALESCE_MS - 800);
    expect(events).toHaveLength(2);
    expect(events[1]).toEqual({ type: 'place.changed', placeId: 'p1', what: 'info' });

    vi.advanceTimersByTime(PLACE_CHANGED_COALESCE_MS);
    expect(events).toHaveLength(2);
  });

  it('collapses differing whats into one info event', () => {
    const { hub, events } = fakeHub();
    notifyPlaceChanged(hub, 'p1', 'info');
    vi.advanceTimersByTime(100);
    notifyPlaceChanged(hub, 'p1', 'hours');
    vi.advanceTimersByTime(100);
    notifyPlaceChanged(hub, 'p1', 'status');
    vi.advanceTimersByTime(PLACE_CHANGED_COALESCE_MS - 200);
    expect(events[1]).toEqual({ type: 'place.changed', placeId: 'p1', what: 'info' });
  });

  it('sends a call after the window immediately', () => {
    const { hub, events } = fakeHub();
    notifyPlaceChanged(hub, 'p1', 'info');
    vi.advanceTimersByTime(PLACE_CHANGED_COALESCE_MS + 100);
    expect(events).toHaveLength(1);

    notifyPlaceChanged(hub, 'p1', 'hours');
    expect(events).toEqual([
      { type: 'place.changed', placeId: 'p1', what: 'info' },
      { type: 'place.changed', placeId: 'p1', what: 'hours' },
    ]);
  });

  it('keeps two places in separate windows', () => {
    const { hub, events } = fakeHub();
    notifyPlaceChanged(hub, 'p1', 'info');
    notifyPlaceChanged(hub, 'p2', 'status');
    expect(events).toHaveLength(2);
    notifyPlaceChanged(hub, 'p1', 'hours');
    vi.advanceTimersByTime(PLACE_CHANGED_COALESCE_MS);
    expect(events).toEqual([
      { type: 'place.changed', placeId: 'p1', what: 'info' },
      { type: 'place.changed', placeId: 'p2', what: 'status' },
      { type: 'place.changed', placeId: 'p1', what: 'hours' },
    ]);
  });
});
