import { destination, haversineM } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import type { GeoFix } from './geolocation';
import { MAP_PLACES_FIX_MIN_MOVE_M, shouldUpdatePlacesFix } from './MapHost';

const BASE: GeoFix = {
  lat: 25.033,
  lng: 121.5654,
  accuracy: 10,
  heading: null,
  speed: null,
  at: 0,
};

/** A fix `meters` east of BASE on the same sphere `haversineM` measures. */
function movedEast(meters: number, extra: Partial<GeoFix> = {}): GeoFix {
  return { ...BASE, ...destination(BASE, 90, meters), ...extra };
}

describe('shouldUpdatePlacesFix', () => {
  it('accepts the first fix', () => {
    expect(MAP_PLACES_FIX_MIN_MOVE_M).toBe(50);
    expect(shouldUpdatePlacesFix(null, BASE)).toBe(true);
  });

  it('ignores GPS jitter below the minimum move', () => {
    for (const meters of [0, 1, 5, 15, 49]) {
      const next = movedEast(meters);
      expect(haversineM(BASE, next)).toBeLessThan(MAP_PLACES_FIX_MIN_MOVE_M);
      expect(shouldUpdatePlacesFix(BASE, next)).toBe(false);
    }
  });

  it('accepts a move at or past the minimum move', () => {
    for (const meters of [50, 51, 100, 500]) {
      const next = movedEast(meters);
      expect(shouldUpdatePlacesFix(BASE, next)).toBe(
        haversineM(BASE, next) >= MAP_PLACES_FIX_MIN_MOVE_M,
      );
    }
    expect(shouldUpdatePlacesFix(BASE, movedEast(51))).toBe(true);
    expect(shouldUpdatePlacesFix(BASE, movedEast(500))).toBe(true);
  });

  it('matches the haversine threshold at the boundary', () => {
    for (const meters of [49, 49.5, 49.9, 50, 50.1, 50.5, 51]) {
      const next = movedEast(meters);
      expect(shouldUpdatePlacesFix(BASE, next)).toBe(
        haversineM(BASE, next) >= MAP_PLACES_FIX_MIN_MOVE_M,
      );
    }
  });

  it('accepts a spoofed toggle even at the same point', () => {
    expect(shouldUpdatePlacesFix(BASE, { ...BASE, spoofed: true })).toBe(true);
    expect(shouldUpdatePlacesFix({ ...BASE, spoofed: true }, { ...BASE, spoofed: false })).toBe(
      true,
    );
    expect(shouldUpdatePlacesFix({ ...BASE, spoofed: true }, { ...BASE })).toBe(true);
    expect(shouldUpdatePlacesFix(BASE, { ...BASE, spoofed: false })).toBe(false);
    expect(shouldUpdatePlacesFix({ ...BASE, spoofed: true }, { ...BASE, spoofed: true })).toBe(
      false,
    );
  });

  it('accumulates drift against the settled fix, not the last jitter', () => {
    let settled = BASE;
    for (const meters of [10, 20, 30, 40, 49]) {
      const next = movedEast(meters);
      settled = shouldUpdatePlacesFix(settled, next) ? next : settled;
      expect(settled).toBe(BASE);
    }
    const past = movedEast(55);
    settled = shouldUpdatePlacesFix(settled, past) ? past : settled;
    expect(settled).toBe(past);
  });
});
