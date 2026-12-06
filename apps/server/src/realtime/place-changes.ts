/**
 * `place.changed` broadcasts (`rules.md` §21, `data-and-api.md` §3). Events
 * for one place are coalesced: the first goes out at once, later ones within
 * `PLACE_CHANGED_COALESCE_MS` collapse into one trailing event.
 */
import { PLACE_CHANGED_COALESCE_MS } from '@bitemap/shared';

import type { ServerEvent } from './events';
import type { EventHub } from './hub';

type PlaceChangedEvent = Extract<ServerEvent, { type: 'place.changed' }>;

export type PlaceChangedWhat = PlaceChangedEvent['what'];

interface Coalescer {
  queued: Set<PlaceChangedWhat>;
}

/** One coalescer per place, per hub (so tests with fresh hubs stay isolated). */
const coalescers = new WeakMap<object, Map<string, Coalescer>>();

function stateFor(hub: EventHub): Map<string, Coalescer> {
  let map = coalescers.get(hub);
  if (map === undefined) {
    map = new Map();
    coalescers.set(hub, map);
  }
  return map;
}

function emit(hub: EventHub, placeId: string, what: PlaceChangedWhat): void {
  hub.broadcast({ type: 'place.changed', placeId, what });
}

/** Arms the window that ends in a trailing event when anything was queued. */
function arm(hub: EventHub, placeId: string, map: Map<string, Coalescer>): void {
  const state: Coalescer = { queued: new Set() };
  map.set(placeId, state);
  const timer = setTimeout(() => {
    map.delete(placeId);
    const queued = [...state.queued];
    if (queued.length === 0) return;
    const what = queued.length === 1 ? (queued[0] as PlaceChangedWhat) : 'info';
    emit(hub, placeId, what);
    arm(hub, placeId, map);
  }, PLACE_CHANGED_COALESCE_MS) as unknown as { unref?: () => void };
  timer.unref?.();
}

/** Publishes a place change, coalescing repeated changes of the same place. */
export function notifyPlaceChanged(hub: EventHub, placeId: string, what: PlaceChangedWhat): void {
  const map = stateFor(hub);
  const existing = map.get(placeId);
  if (existing === undefined) {
    emit(hub, placeId, what);
    arm(hub, placeId, map);
    return;
  }
  existing.queued.add(what);
}
