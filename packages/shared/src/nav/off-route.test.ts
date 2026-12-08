import { describe, expect, it } from 'vitest';

import { INITIAL_OFF_ROUTE_STATE, offRouteStep } from './off-route';

describe('offRouteStep', () => {
  it('triggers reroute after 15 s continuously > 40 m, not at 14.9 s or at 40 m exactly', () => {
    let state = INITIAL_OFF_ROUTE_STATE;
    const t0 = 1_000_000;

    // 40 m exactly is on route
    let res = offRouteStep(state, { offRouteM: 40, at: t0 });
    expect(res.reroute).toBe(false);
    expect(res.state.offSince).toBeNull();
    state = res.state;

    // Off 41 m at t0 + 1000
    res = offRouteStep(state, { offRouteM: 41, at: t0 + 1_000 });
    expect(res.reroute).toBe(false);
    state = res.state;

    // Still off at +14.9 s
    res = offRouteStep(state, { offRouteM: 41, at: t0 + 1_000 + 14_900 });
    expect(res.reroute).toBe(false);
    state = res.state;

    // Off at +15.0 s → reroute
    res = offRouteStep(state, { offRouteM: 41, at: t0 + 1_000 + 15_000 });
    expect(res.reroute).toBe(true);
  });

  it('resets the off timer when a fix returns on route', () => {
    let state = INITIAL_OFF_ROUTE_STATE;
    const t0 = 2_000_000;

    state = offRouteStep(state, { offRouteM: 45, at: t0 }).state;
    // Back on route at 10 s
    const back = offRouteStep(state, { offRouteM: 30, at: t0 + 10_000 });
    expect(back.reroute).toBe(false);
    expect(back.state.offSince).toBeNull();
    state = back.state;

    // Off again at 11 s; at 25 s (only 14 s off) → no reroute
    state = offRouteStep(state, { offRouteM: 50, at: t0 + 11_000 }).state;
    const at14s = offRouteStep(state, { offRouteM: 50, at: t0 + 25_000 });
    expect(at14s.reroute).toBe(false);

    // At 26 s (15 s off) → reroute
    const at15s = offRouteStep(at14s.state, { offRouteM: 50, at: t0 + 26_000 });
    expect(at15s.reroute).toBe(true);
  });

  it('enforces >= 20 s between consecutive reroutes when continuously off', () => {
    let state = INITIAL_OFF_ROUTE_STATE;
    const t0 = 3_000_000;

    state = offRouteStep(state, { offRouteM: 50, at: t0 }).state;
    const first = offRouteStep(state, { offRouteM: 50, at: t0 + 15_000 });
    expect(first.reroute).toBe(true);
    state = first.state;

    // 15 s later (30 s total): offDuration >= 15 s, but only 15 s since last reroute
    const at30s = offRouteStep(state, { offRouteM: 50, at: t0 + 30_000 });
    expect(at30s.reroute).toBe(false);
    state = at30s.state;

    // 19.9 s after first reroute
    const at34900 = offRouteStep(state, { offRouteM: 50, at: t0 + 34_900 });
    expect(at34900.reroute).toBe(false);
    state = at34900.state;

    // 20 s after first reroute (35 s total) → second reroute
    const at35s = offRouteStep(state, { offRouteM: 50, at: t0 + 35_000 });
    expect(at35s.reroute).toBe(true);
  });
});
