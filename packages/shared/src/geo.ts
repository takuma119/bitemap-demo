import { MIN_WALK_MINUTES, WALK_DETOUR_FACTOR, WALK_SPEED_M_PER_MIN } from './constants';

/** A point on the sphere; `lng` is normalised to [-180, 180). */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Mean Earth radius in metres (IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** Normalises a longitude to [-180, 180). */
function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Shortest signed difference `to - from` in degrees, in [-180, 180). */
function lngDelta(from: number, to: number): number {
  return normalizeLng(to - from);
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG;
  const lat2 = b.lat * DEG;
  const dLat = lat2 - lat1;
  const dLng = lngDelta(a.lng, b.lng) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing in degrees, [0, 360), 0 = north, clockwise. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG;
  const lat2 = b.lat * DEG;
  const dLng = lngDelta(a.lng, b.lng) * DEG;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (((Math.atan2(y, x) * RAD) % 360) + 360) % 360;
}

/** Point reached from `a` along `bearingDeg` for `distanceM` metres. */
export function destination(a: LatLng, bearingDeg: number, distanceM: number): LatLng {
  const lat1 = a.lat * DEG;
  const lng1 = a.lng * DEG;
  const theta = bearingDeg * DEG;
  const delta = distanceM / EARTH_RADIUS_M;
  const sinLat2 =
    Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta);
  const lat2 = Math.asin(clampUnit(sinLat2));
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { lat: lat2 * RAD, lng: normalizeLng(lng2 * RAD) };
}

/**
 * Shortest distance from `p` to the segment a–b (segments ≤ 5 km), using the
 * cross-track / along-track form on the sphere, clamped to the endpoints.
 */
export function pointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  const lengthM = haversineM(a, b);
  if (lengthM === 0) return haversineM(p, a);
  const delta12 = lengthM / EARTH_RADIUS_M;
  const delta13 = haversineM(a, p) / EARTH_RADIUS_M;
  const theta12 = bearingDeg(a, b) * DEG;
  const theta13 = bearingDeg(a, p) * DEG;
  const along = Math.atan2(Math.sin(delta13) * Math.cos(theta13 - theta12), Math.cos(delta13));
  if (along <= 0) return haversineM(p, a);
  if (along >= delta12) return haversineM(p, b);
  const cross = Math.asin(clampUnit(Math.sin(delta13) * Math.sin(theta13 - theta12)));
  return Math.abs(cross) * EARTH_RADIUS_M;
}

/** Shortest distance from `p` to a polyline, with the index of the nearest segment. */
export function pointToPolylineM(
  p: LatLng,
  line: readonly LatLng[],
): { distanceM: number; segmentIndex: number } {
  const first = line[0];
  if (first === undefined) throw new Error('polyline must have at least one point');
  if (line.length === 1) return { distanceM: haversineM(p, first), segmentIndex: 0 };
  let bestDistance = Infinity;
  let bestIndex = 0;
  for (let i = 0; i < line.length - 1; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    if (a === undefined || b === undefined) continue;
    const distance = pointToSegmentM(p, a, b);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return { distanceM: bestDistance, segmentIndex: bestIndex };
}

/** Bounding box around `c` that contains every point within `radiusM` metres. */
export function bboxAround(
  c: LatLng,
  radiusM: number,
): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  const delta = radiusM / EARTH_RADIUS_M;
  const latDelta = delta * RAD;
  const minLat = Math.max(-90, c.lat - latDelta);
  const maxLat = Math.min(90, c.lat + latDelta);
  const sinRatio = Math.sin(delta) / Math.cos(c.lat * DEG);
  // A cap reaching a pole spans every longitude.
  if (Math.abs(sinRatio) >= 1) {
    return { minLat, maxLat, minLng: -180, maxLng: 180 };
  }
  const lngDelta = Math.asin(Math.abs(sinRatio)) * RAD;
  return {
    minLat,
    maxLat,
    minLng: normalizeLng(c.lng - lngDelta),
    maxLng: normalizeLng(c.lng + lngDelta),
  };
}

/** Walking minutes: max(1, ceil(distanceM × 1.25 / 75)). */
export function walkMinutes(distanceM: number): number {
  return Math.max(
    MIN_WALK_MINUTES,
    Math.ceil((distanceM * WALK_DETOUR_FACTOR) / WALK_SPEED_M_PER_MIN),
  );
}
