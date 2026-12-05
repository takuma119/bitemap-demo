/* eslint-disable @typescript-eslint/no-unused-vars -- stubs: parameter names document the contract */
/** A point on the sphere; `lng` is normalised to [-180, 180). */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Mean Earth radius in metres (IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  throw new Error('not implemented');
}

/** Initial bearing in degrees, [0, 360), 0 = north, clockwise. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  throw new Error('not implemented');
}

/** Point reached from `a` along `bearingDeg` for `distanceM` metres. */
export function destination(a: LatLng, bearingDeg: number, distanceM: number): LatLng {
  throw new Error('not implemented');
}

/** Shortest distance from `p` to the segment a–b (segments ≤ 5 km). */
export function pointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  throw new Error('not implemented');
}

/** Shortest distance from `p` to a polyline, with the index of the nearest segment. */
export function pointToPolylineM(
  p: LatLng,
  line: readonly LatLng[],
): { distanceM: number; segmentIndex: number } {
  throw new Error('not implemented');
}

/** Bounding box around `c` that contains every point within `radiusM` metres. */
export function bboxAround(
  c: LatLng,
  radiusM: number,
): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  throw new Error('not implemented');
}

/** Walking minutes: max(1, ceil(distanceM × 1.25 / 75)). */
export function walkMinutes(distanceM: number): number {
  throw new Error('not implemented');
}
