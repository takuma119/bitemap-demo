import { describe, expect, it } from 'vitest';

import { haversineM, walkMinutes, type LatLng } from '../geo';
import { fallbackRoute } from './fallback';

describe('fallbackRoute', () => {
  it('returns straight line with haversine distance, walkMinutes*60 duration, and fallback texts', () => {
    const from: LatLng = { lat: 24.9575, lng: 121.241 };
    const to: LatLng = { lat: 24.9595, lng: 121.244 };
    const expectedDist = haversineM(from, to);

    const route = fallbackRoute(from, to, '巷口咖哩');
    expect(route.fallback).toBe(true);
    expect(route.coords).toEqual([from, to]);
    expect(route.distanceM).toBeCloseTo(expectedDist, 6);
    expect(route.durationS).toBe(walkMinutes(expectedDist) * 60);
    expect(route.steps).toHaveLength(2);
    expect(route.steps[0]?.textZh).toBe('往巷口咖哩方向走');
    expect(route.steps[1]?.textZh).toBe('抵達 巷口咖哩');
  });

  it('handles null placeName cleanly', () => {
    const from: LatLng = { lat: 24.9575, lng: 121.241 };
    const to: LatLng = { lat: 24.9585, lng: 121.242 };
    const route = fallbackRoute(from, to, null);
    expect(route.steps[0]?.textZh).toBe('往目的地方向走');
    expect(route.steps[1]?.textZh).toBe('抵達');
  });
});
