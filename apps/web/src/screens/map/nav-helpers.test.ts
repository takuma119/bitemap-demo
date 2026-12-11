import { bearingDeg } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  computeInitialNavBearing,
  computeNavRouteBounds,
  NAV_ROUTE_MIN_SPAN_DEG,
} from './nav-helpers';

const ORIGIN = { lat: 24.957, lng: 121.24 };
const TARGET = { lat: 24.959, lng: 121.242 };

describe('computeNavRouteBounds', () => {
  it('covers origin and target when no route is given', () => {
    expect(computeNavRouteBounds(ORIGIN, TARGET)).toEqual([
      [121.24, 24.957],
      [121.242, 24.959],
    ]);
    expect(computeNavRouteBounds(ORIGIN, TARGET, null)).toEqual([
      [121.24, 24.957],
      [121.242, 24.959],
    ]);
    expect(computeNavRouteBounds(ORIGIN, TARGET, [])).toEqual([
      [121.24, 24.957],
      [121.242, 24.959],
    ]);
  });

  it('extends to route points beyond origin and target', () => {
    // Route coords are `{lat, lng}` objects (`NavRouteOutput.coords`).
    expect(
      computeNavRouteBounds(ORIGIN, TARGET, [
        { lat: 24.956, lng: 121.239 },
        { lat: 24.96, lng: 121.243 },
        { lat: 24.958, lng: 121.241 },
      ]),
    ).toEqual([
      [121.239, 24.956],
      [121.243, 24.96],
    ]);
  });

  it('accepts GeoJSON [lng, lat] pairs', () => {
    expect(
      computeNavRouteBounds(ORIGIN, TARGET, [
        [121.239, 24.956],
        [121.243, 24.96],
      ]),
    ).toEqual([
      [121.239, 24.956],
      [121.243, 24.96],
    ]);
  });

  it('pads identical origin and target to the minimum span', () => {
    const bounds = computeNavRouteBounds(ORIGIN, ORIGIN);
    const [[minLng, minLat], [maxLng, maxLat]] = bounds;
    expect(maxLng - minLng).toBeCloseTo(NAV_ROUTE_MIN_SPAN_DEG, 12);
    expect(maxLat - minLat).toBeCloseTo(NAV_ROUTE_MIN_SPAN_DEG, 12);
    expect(minLng).toBeLessThan(ORIGIN.lng);
    expect(maxLng).toBeGreaterThan(ORIGIN.lng);
    expect(minLat).toBeLessThan(ORIGIN.lat);
    expect(maxLat).toBeGreaterThan(ORIGIN.lat);
    expect((minLng + maxLng) / 2).toBeCloseTo(ORIGIN.lng, 12);
    expect((minLat + maxLat) / 2).toBeCloseTo(ORIGIN.lat, 12);
  });

  it('pads only the tiny axis when the other axis already spans wide', () => {
    const bounds = computeNavRouteBounds(
      { lat: 24.957, lng: 121.24 },
      { lat: 24.957, lng: 121.25 },
    );
    const [[minLng, minLat], [maxLng, maxLat]] = bounds;
    expect(minLng).toBe(121.24);
    expect(maxLng).toBe(121.25);
    expect(maxLat - minLat).toBeCloseTo(NAV_ROUTE_MIN_SPAN_DEG, 12);
  });
});

describe('computeInitialNavBearing', () => {
  it('faces down the first street when the route goes east then turns north', () => {
    // GeoJSON [lng, lat] pairs: start, ~200 m east, then ~220 m north. The
    // straight-line bearing to the target is diagonal, so ~90 deg proves the
    // camera follows the first road segment, not `origin -> target`.
    const bearing = computeInitialNavBearing(ORIGIN, TARGET, [
      [121.24, 24.957],
      [121.242, 24.957],
      [121.242, 24.959],
    ]);
    expect(bearing).toBeGreaterThan(85);
    expect(bearing).toBeLessThan(95);
    expect(bearing).toBeCloseTo(bearingDeg(ORIGIN, { lat: 24.957, lng: 121.242 }), 9);
    expect(Math.abs(bearing - bearingDeg(ORIGIN, TARGET))).toBeGreaterThan(10);
  });

  it('accepts {lat, lng} route coords (NavRouteOutput shape)', () => {
    const bearing = computeInitialNavBearing(ORIGIN, TARGET, [
      { lat: 24.957, lng: 121.24 },
      { lat: 24.957, lng: 121.242 },
      { lat: 24.959, lng: 121.242 },
    ]);
    expect(bearing).toBeGreaterThan(85);
    expect(bearing).toBeLessThan(95);
  });

  it('falls back to origin -> target when the route is empty, null, or omitted', () => {
    const expected = bearingDeg(ORIGIN, TARGET);
    expect(computeInitialNavBearing(ORIGIN, TARGET, [])).toBeCloseTo(expected, 12);
    expect(computeInitialNavBearing(ORIGIN, TARGET, null)).toBeCloseTo(expected, 12);
    expect(computeInitialNavBearing(ORIGIN, TARGET)).toBeCloseTo(expected, 12);
  });

  it('skips a first point closer than 8 m and uses the next one', () => {
    // First point ~5 m north of the origin: skipped. The picked point lies
    // ~200 m east, so the bearing faces east, not north toward the near point.
    const bearing = computeInitialNavBearing(ORIGIN, TARGET, [
      [121.24, 24.957045],
      [121.242, 24.957],
      [121.242, 24.959],
    ]);
    expect(bearing).toBeGreaterThan(85);
    expect(bearing).toBeLessThan(95);
    expect(bearing).toBeCloseTo(bearingDeg(ORIGIN, { lat: 24.957, lng: 121.242 }), 9);
  });

  it('falls back to origin -> target when every route point is within 8 m', () => {
    const bearing = computeInitialNavBearing(ORIGIN, TARGET, [
      [121.24, 24.957045],
      [121.24004, 24.95702],
    ]);
    expect(bearing).toBeCloseTo(bearingDeg(ORIGIN, TARGET), 12);
  });
});
