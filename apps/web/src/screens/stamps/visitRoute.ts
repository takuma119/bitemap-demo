/**
 * The arrival → stamp routing table (`rules.md` §9, `screens.md` map-arrive /
 * stamp / stamp-dry). Kept pure so the watcher and the unit tests agree on
 * every transition: the store holds the visit, the router holds the current
 * location, and this decides what the screen layer should do next.
 */
import type { VisitStatus } from '@bitemap/shared';

export interface VisitRouteState {
  visitId: string;
  placeName: string;
  /** True when the visit was entered while navigating to the place. */
  nav: boolean;
  /** The user pressed 乾了叫我 on the stamp screen. */
  notify: boolean;
}

export interface VisitRouteLocation {
  /** The registry id of the current route, or null off the registry. */
  screen: string | null;
  /** The `?visit=` value on the current route, if any. */
  visitId: string | null;
}

export type VisitRoute =
  | { kind: 'none' }
  | { kind: 'arrive'; visitId: string }
  | { kind: 'prompt'; visitId: string; placeName: string }
  | { kind: 'stamp-dry'; visitId: string }
  | { kind: 'toast'; visitId: string; placeName: string }
  | { kind: 'voided'; visitId: string };

/** The two screens that belong to one visit's arrival/drying flow. */
const ARRIVAL_SCREENS: ReadonlySet<string> = new Set(['map-arrive', 'stamp']);

/**
 * What to do for `event` on `state` while the app is at `location`.
 * - while dwelling: a nav visit opens `map-arrive` (replacing history); a
 *   detected-but-unsought visit only gets the map prompt on `map-home`
 * - counted: on either flow screen go to `stamp-dry`, elsewhere only a
 *   requested 乾了叫我 produces a toast
 * - voided: the flow screens show the 沒待滿 sheet
 */
export function nextVisitRoute(
  state: VisitRouteState,
  event: VisitStatus,
  location: VisitRouteLocation,
): VisitRoute {
  if (state.visitId === '') return { kind: 'none' };

  const onThisArrival =
    location.visitId === state.visitId &&
    location.screen !== null &&
    ARRIVAL_SCREENS.has(location.screen);

  switch (event) {
    case 'dwelling':
      if (onThisArrival) return { kind: 'none' };
      if (state.nav) return { kind: 'arrive', visitId: state.visitId };
      if (location.screen === 'map-home') {
        return { kind: 'prompt', visitId: state.visitId, placeName: state.placeName };
      }
      return { kind: 'none' };
    case 'counted':
      if (onThisArrival) return { kind: 'stamp-dry', visitId: state.visitId };
      if (state.notify)
        return { kind: 'toast', visitId: state.visitId, placeName: state.placeName };
      return { kind: 'none' };
    case 'voided':
      if (onThisArrival) return { kind: 'voided', visitId: state.visitId };
      return { kind: 'none' };
    case 'skipped':
      return { kind: 'none' };
  }
}
