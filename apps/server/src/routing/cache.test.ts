import { ROUTE_CACHE_TTL_MS } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { RouteCache } from './cache';
import type { ProviderRoute } from './provider';

function sampleRoute(distanceM: number): ProviderRoute {
  return {
    coords: [
      { lat: 24.9575, lng: 121.241 },
      { lat: 24.9554, lng: 121.2427 },
    ],
    distanceM,
    durationS: distanceM / 1.4,
    steps: [],
  };
}

describe('RouteCache', () => {
  it('hits on same rounded from/to within TTL and expires after TTL', () => {
    let now = 1_765_000_000_000;
    const cache = new RouteCache({ clock: { now: () => now } });
    const reqA = {
      from: { lat: 24.95751, lng: 121.24101 },
      to: { lat: 24.9554, lng: 121.2427 },
    };
    const reqSameRounded = {
      from: { lat: 24.95754, lng: 121.24104 },
      to: { lat: 24.9554, lng: 121.2427 },
    };
    const reqDiffTo = {
      from: { lat: 24.95751, lng: 121.24101 },
      to: { lat: 24.956, lng: 121.243 },
    };

    const route = sampleRoute(250);
    cache.set(reqA, route);

    expect(cache.get(reqSameRounded)).toBe(route);
    expect(cache.get(reqDiffTo)).toBeUndefined();

    now += ROUTE_CACHE_TTL_MS - 1;
    expect(cache.get(reqSameRounded)).toBe(route);

    now += 1;
    expect(cache.get(reqSameRounded)).toBeUndefined();
  });

  it('evicts the oldest entry when full', () => {
    const cache = new RouteCache({
      clock: { now: () => 1_765_000_000_000 },
      maxEntries: 2,
    });
    const r1 = { from: { lat: 24.951, lng: 121.241 }, to: { lat: 24.955, lng: 121.242 } };
    const r2 = { from: { lat: 24.952, lng: 121.241 }, to: { lat: 24.955, lng: 121.242 } };
    const r3 = { from: { lat: 24.953, lng: 121.241 }, to: { lat: 24.955, lng: 121.242 } };

    cache.set(r1, sampleRoute(100));
    cache.set(r2, sampleRoute(200));
    cache.set(r3, sampleRoute(300));

    expect(cache.size).toBe(2);
    expect(cache.get(r1)).toBeUndefined();
    expect(cache.get(r2)?.distanceM).toBe(200);
    expect(cache.get(r3)?.distanceM).toBe(300);
  });
});
