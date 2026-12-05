import { describe, expect, it } from 'vitest';

import {
  EARTH_RADIUS_M,
  bboxAround,
  bearingDeg,
  destination,
  haversineM,
  pointToPolylineM,
  pointToSegmentM,
  walkMinutes,
} from './geo';
import type { LatLng } from './geo';

/** Test-local copy of the mean Earth radius, independent of the module under test. */
const R = 6_371_008.8;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const SEGMENT_SAMPLES = 20_000;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// --- Independent n-vector oracles -------------------------------------------------

function toVec(p: LatLng): Vec3 {
  const lat = p.lat * DEG;
  const lng = p.lng * DEG;
  const cosLat = Math.cos(lat);
  return { x: cosLat * Math.cos(lng), y: cosLat * Math.sin(lng), z: Math.sin(lat) };
}

function fromVec(v: Vec3): LatLng {
  const len = Math.hypot(v.x, v.y, v.z);
  const z = Math.max(-1, Math.min(1, v.z / len));
  const lat = Math.asin(z) * RAD;
  return { lat, lng: normalizeLng(Math.atan2(v.y, v.x) * RAD) };
}

function normalizeLng(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function norm(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function scale(v: Vec3, k: number): Vec3 {
  return { x: v.x * k, y: v.y * k, z: v.z * k };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function unit(v: Vec3): Vec3 {
  return scale(v, 1 / norm(v));
}

/** Unit vectors {n, east, north} of the local tangent frame at p. */
function basis(p: LatLng): { n: Vec3; east: Vec3; north: Vec3 } {
  const n = toVec(p);
  const east = unit(cross({ x: 0, y: 0, z: 1 }, n));
  const north = unit(cross(n, east));
  return { n, east, north };
}

function oracleDistanceM(a: LatLng, b: LatLng): number {
  const n1 = toVec(a);
  const n2 = toVec(b);
  return R * Math.atan2(norm(cross(n1, n2)), dot(n1, n2));
}

function oracleBearingDeg(a: LatLng, b: LatLng): number {
  const n1 = toVec(a);
  const n2 = toVec(b);
  const { east, north } = basis(a);
  const c = cross(n1, n2);
  const d = cross(c, n1);
  const deg = Math.atan2(dot(d, east), dot(d, north)) * RAD;
  return ((deg % 360) + 360) % 360;
}

function oracleDestination(a: LatLng, bearing: number, distanceM: number): LatLng {
  const { n, east, north } = basis(a);
  const theta = bearing * DEG;
  const delta = distanceM / R;
  const dir = add(scale(north, Math.cos(theta)), scale(east, Math.sin(theta)));
  return fromVec(add(scale(n, Math.cos(delta)), scale(dir, Math.sin(delta))));
}

function oraclePointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  const length = oracleDistanceM(a, b);
  if (length === 0) return oracleDistanceM(p, a);
  const { n, east, north } = basis(a);
  const theta = oracleBearingDeg(a, b) * DEG;
  const dir = add(scale(north, Math.cos(theta)), scale(east, Math.sin(theta)));
  const pVec = toVec(p);
  const delta = length / R;
  let best = Infinity;
  for (let i = 0; i <= SEGMENT_SAMPLES; i += 1) {
    const angle = (delta * i) / SEGMENT_SAMPLES;
    const q = add(scale(n, Math.cos(angle)), scale(dir, Math.sin(angle)));
    const dist = R * Math.atan2(norm(cross(pVec, q)), dot(pVec, q));
    if (dist < best) best = dist;
  }
  return best;
}

function angleDiffDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function expectClose(
  actual: number,
  expected: number,
  rel: number,
  abs: number,
  msg: string,
): void {
  expect(Math.abs(actual - expected), msg).toBeLessThanOrEqual(rel * Math.abs(expected) + abs);
}

function randomLatLng(rand: () => number): LatLng {
  return { lat: -80 + rand() * 160, lng: -180 + rand() * 360 };
}

describe('geo', () => {
  it('exposes the mean Earth radius and a zero self-distance', () => {
    expect(EARTH_RADIUS_M).toBe(R);
    const a = { lat: 24.9576, lng: 121.241 };
    expect(haversineM(a, a)).toBeLessThanOrEqual(1e-9);
  });

  it('matches the n-vector oracle on 3000 random pairs', () => {
    const seed = 0x0badf00d;
    const rand = mulberry32(seed);
    for (let i = 0; i < 3_000; i += 1) {
      const a = randomLatLng(rand);
      const bearing = rand() * 360;
      const distanceM = 10 ** (rand() * Math.log10(15_000_000));
      const b = oracleDestination(a, bearing, distanceM);
      const msg = `seed=${seed} i=${i} a=${JSON.stringify(a)}`;
      expectClose(haversineM(a, b), oracleDistanceM(a, b), 1e-9, 1e-3, msg);
      expect(angleDiffDeg(bearingDeg(a, b), oracleBearingDeg(a, b)), msg).toBeLessThanOrEqual(1e-6);
      expect(oracleDistanceM(destination(a, bearing, distanceM), b), msg).toBeLessThanOrEqual(1e-3);
      const got = destination(a, bearing, distanceM);
      expect(got.lng, msg).toBeGreaterThanOrEqual(-180);
      expect(got.lng, msg).toBeLessThan(180);
      expect(got.lat, msg).toBeGreaterThanOrEqual(-90);
      expect(got.lat, msg).toBeLessThanOrEqual(90);
    }
  });

  it('round-trips distance and bearing', () => {
    const seed = 0x5eed1234;
    const rand = mulberry32(seed);
    for (let i = 0; i < 2_000; i += 1) {
      const a = randomLatLng(rand);
      const theta = rand() * 360;
      const d = 10 ** (rand() * Math.log10(19_000_000));
      const b = destination(a, theta, d);
      const msg = `seed=${seed} i=${i} a=${JSON.stringify(a)} theta=${theta} d=${d}`;
      expectClose(haversineM(a, b), d, 1e-6, 1e-3, msg);
      expect(angleDiffDeg(bearingDeg(a, b), theta), msg).toBeLessThanOrEqual(1e-6);
      const back = destination(a, bearingDeg(a, b), haversineM(a, b));
      expect(oracleDistanceM(back, b), msg).toBeLessThanOrEqual(1e-3);
    }
  });

  it('points the cardinal bearings the right way in both hemispheres', () => {
    const anchors: Array<{ name: string; at: LatLng }> = [
      { name: '中原大學', at: { lat: 24.9576, lng: 121.241 } },
      { name: 'southern', at: { lat: -33.8688, lng: 151.2093 } },
      { name: 'western', at: { lat: 40.7128, lng: -74.006 } },
    ];
    for (const { name, at } of anchors) {
      const north = destination(at, 0, 500);
      expect(north.lat, name).toBeGreaterThan(at.lat);
      expect(Math.abs(north.lng - at.lng), name).toBeLessThanOrEqual(1e-9);
      const east = destination(at, 90, 500);
      expect(east.lng, name).toBeGreaterThan(at.lng);
      const south = destination(at, 180, 500);
      expect(south.lat, name).toBeLessThan(at.lat);
      const west = destination(at, 270, 500);
      expect(west.lng, name).toBeLessThan(at.lng);
      expect(angleDiffDeg(bearingDeg(at, north), 0), name).toBeLessThanOrEqual(1e-6);
      expect(angleDiffDeg(bearingDeg(at, south), 180), name).toBeLessThanOrEqual(1e-6);
      expect(
        angleDiffDeg(bearingDeg(at, east), oracleBearingDeg(at, east)),
        name,
      ).toBeLessThanOrEqual(1e-6);
      expect(
        angleDiffDeg(bearingDeg(at, west), oracleBearingDeg(at, west)),
        name,
      ).toBeLessThanOrEqual(1e-6);
    }
  });

  it('crosses the antimeridian and keeps lng in [-180, 180)', () => {
    const a = { lat: 10, lng: 179.999 };
    const b = destination(a, 90, 1_000);
    expect(b.lng).toBeGreaterThanOrEqual(-180);
    expect(b.lng).toBeLessThanOrEqual(-179.99);
    expect(b.lat).toBeGreaterThanOrEqual(-90);
    expect(b.lat).toBeLessThanOrEqual(90);
  });

  it('is symmetric and obeys the triangle inequality', () => {
    const seed = 0x0c0ffee0;
    const rand = mulberry32(seed);
    for (let i = 0; i < 1_000; i += 1) {
      const a = randomLatLng(rand);
      const b = randomLatLng(rand);
      const c = randomLatLng(rand);
      const msg = `seed=${seed} i=${i}`;
      expectClose(haversineM(a, b), haversineM(b, a), 1e-12, 1e-6, msg);
      expect(haversineM(a, a), msg).toBeLessThanOrEqual(1e-9);
      expect(haversineM(a, c), msg).toBeLessThanOrEqual(haversineM(a, b) + haversineM(b, c) + 1e-6);
    }
  });

  it('finds the closest point on a segment against a brute-force oracle', () => {
    const seed = 0x00c0ffee;
    const rand = mulberry32(seed);
    const latitudes = [24.96, 60, -33.9];
    for (const baseLat of latitudes) {
      for (let k = 0; k < 20; k += 1) {
        const a = { lat: baseLat + (rand() - 0.5) * 0.1, lng: -179 + rand() * 358 };
        const direction = rand() * 360;
        const length = 10 ** (rand() * Math.log10(5_000));
        const b = oracleDestination(a, direction, length);
        const midpoint = oracleDestination(a, direction, length / 2);
        const p = oracleDestination(midpoint, rand() * 360, rand() * 3_000);
        const expected = oraclePointToSegmentM(p, a, b);
        const got = pointToSegmentM(p, a, b);
        expectClose(got, expected, 0.002, 0.5, `seed=${seed} lat=${baseLat} k=${k}`);
      }
    }
  });

  it('handles segment endpoints, interiors and degenerate segments', () => {
    const a = { lat: 24.9576, lng: 121.241 };
    const direction = 45;
    const b = oracleDestination(a, direction, 1_000);

    const beyondA = oracleDestination(a, direction + 180, 500);
    expectClose(
      pointToSegmentM(beyondA, a, b),
      oracleDistanceM(beyondA, a),
      1e-6,
      0.05,
      'beyond a',
    );

    const beyondB = oracleDestination(a, direction, 1_500);
    expectClose(
      pointToSegmentM(beyondB, a, b),
      oracleDistanceM(beyondB, b),
      1e-6,
      0.05,
      'beyond b',
    );

    const onSegment = oracleDestination(a, direction, 500);
    expect(pointToSegmentM(onSegment, a, b)).toBeLessThanOrEqual(0.05);

    const degenerate = { lat: -10, lng: 30 };
    expectClose(
      pointToSegmentM(beyondA, degenerate, degenerate),
      oracleDistanceM(beyondA, degenerate),
      1e-9,
      1e-3,
      'degenerate segment',
    );

    const midpoint = oracleDestination(a, direction, 500);
    const perpendicular = oracleDestination(midpoint, direction + 90, 100);
    expect(Math.abs(pointToSegmentM(perpendicular, a, b) - 100)).toBeLessThanOrEqual(0.2);
  });

  it('finds the nearest segment of a polyline', () => {
    const seed = 0xfeedface;
    const rand = mulberry32(seed);
    for (let i = 0; i < 200; i += 1) {
      const vertexCount = 2 + Math.floor(rand() * 11);
      const start = { lat: -80 + rand() * 160, lng: -179 + rand() * 358 };
      const segments: Array<[LatLng, LatLng]> = [];
      let previous = start;
      for (let v = 1; v < vertexCount; v += 1) {
        const next = oracleDestination(previous, rand() * 360, rand() * 500);
        segments.push([previous, next]);
        previous = next;
      }
      const p = oracleDestination(previous, rand() * 360, rand() * 1_000);
      const line = [start, ...segments.map(([, next]) => next)];
      const result = pointToPolylineM(p, line);
      const perSegment = segments.map(([s0, s1]) => pointToSegmentM(p, s0, s1));
      const best = Math.min(...perSegment);
      const msg = `seed=${seed} i=${i}`;
      expectClose(result.distanceM, best, 1e-9, 1e-6, msg);
      expect(result.segmentIndex, msg).toBeGreaterThanOrEqual(0);
      expect(result.segmentIndex, msg).toBeLessThan(perSegment.length);
      expect(perSegment[result.segmentIndex], msg).toBeCloseTo(result.distanceM, 6);
    }
  });

  it('handles single-point and empty polylines', () => {
    const p = { lat: 12.3, lng: 45.6 };
    const single = pointToPolylineM(p, [p]);
    expect(single.segmentIndex).toBe(0);
    expect(single.distanceM).toBeLessThanOrEqual(1e-9);
    const q = { lat: 12.3, lng: 45.601 };
    const fromSingle = pointToPolylineM(q, [p]);
    expect(fromSingle.segmentIndex).toBe(0);
    expectClose(fromSingle.distanceM, oracleDistanceM(q, p), 1e-9, 1e-3, 'single point');
    expect(() => pointToPolylineM(p, [])).toThrow();
  });

  it('builds a bounding box that contains the whole disc', () => {
    const seed = 0xabcdef01;
    const rand = mulberry32(seed);
    for (let i = 0; i < 300; i += 1) {
      // Keep centres away from the antimeridian: bbox wrapping is not in the contract.
      const c = { lat: -70 + rand() * 140, lng: -179 + rand() * 358 };
      const radius = 10 ** (1 + rand() * (Math.log10(5_000) - 1));
      const box = bboxAround(c, radius);
      const msg = `seed=${seed} i=${i} c=${JSON.stringify(c)} r=${radius}`;
      for (let deg = 0; deg < 360; deg += 1) {
        const q = destination(c, deg, radius * 0.999);
        expect(q.lat, msg).toBeGreaterThanOrEqual(box.minLat);
        expect(q.lat, msg).toBeLessThanOrEqual(box.maxLat);
        expect(q.lng, msg).toBeGreaterThanOrEqual(box.minLng);
        expect(q.lng, msg).toBeLessThanOrEqual(box.maxLng);
      }
      const north = destination(c, 0, radius * 1.001);
      expect(north.lat, msg).toBeGreaterThan(box.maxLat);
      const south = destination(c, 180, radius * 1.001);
      expect(south.lat, msg).toBeLessThan(box.minLat);
      const east = destination(c, 90, radius * 1.001);
      expect(east.lng, msg).toBeGreaterThan(box.maxLng);
      const west = destination(c, 270, radius * 1.001);
      expect(west.lng, msg).toBeLessThan(box.minLng);
    }
  });

  it('converts distance to walking minutes at 75 m/min with a 1.25 detour factor', () => {
    expect(walkMinutes(0)).toBe(1);
    expect(walkMinutes(60)).toBe(1);
    expect(walkMinutes(60.001)).toBe(2);
    for (let k = 1; k <= 60; k += 1) {
      expect(walkMinutes(60 * k), `k=${k}`).toBe(k);
      expect(walkMinutes(60 * k + 0.001), `k=${k}`).toBe(k + 1);
    }
  });
});
