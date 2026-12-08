import { OFF_ROUTE_DISTANCE_M, OFF_ROUTE_DURATION_MS, REROUTE_MIN_INTERVAL_MS } from '../constants';

export interface OffRouteState {
  offSince: number | null;
  lastRerouteAt: number | null;
}

export const INITIAL_OFF_ROUTE_STATE: OffRouteState = {
  offSince: null,
  lastRerouteAt: null,
};

/**
 * Pure off-route detector (`rules.md` §10):
 * - Off when `offRouteM > OFF_ROUTE_DISTANCE_M` (40 m).
 * - Triggers reroute when continuously off for >= `OFF_ROUTE_DURATION_MS` (15 s)
 *   AND >= `REROUTE_MIN_INTERVAL_MS` (20 s) since the last reroute.
 * - A fix back on the line resets the off timer; after a reroute the off timer restarts.
 */
export function offRouteStep(
  state: OffRouteState,
  input: { offRouteM: number; at: number },
): { state: OffRouteState; reroute: boolean } {
  if (input.offRouteM <= OFF_ROUTE_DISTANCE_M) {
    return {
      state: { offSince: null, lastRerouteAt: state.lastRerouteAt },
      reroute: false,
    };
  }

  const offSince = state.offSince ?? input.at;
  const offDuration = input.at - offSince;
  const sinceLastReroute = state.lastRerouteAt === null ? Infinity : input.at - state.lastRerouteAt;

  if (offDuration >= OFF_ROUTE_DURATION_MS && sinceLastReroute >= REROUTE_MIN_INTERVAL_MS) {
    return {
      state: { offSince: input.at, lastRerouteAt: input.at },
      reroute: true,
    };
  }

  return {
    state: { offSince, lastRerouteAt: state.lastRerouteAt },
    reroute: false,
  };
}
