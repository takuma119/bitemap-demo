import { describe, expect, it } from 'vitest';

import { bearingDeg, destination, haversineM, type LatLng } from '../geo';
import type { NavRouteOutput } from '../nav-api';
import { routeProgress } from './progress';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildFixtureRoute(): { route: NavRouteOutput; lineLength: number } {
  const p0: LatLng = { lat: 24.9575, lng: 121.241 };
  const p1 = destination(p0, 90, 80); // east 80 m
  const p2 = destination(p1, 0, 70); // north 70 m
  const p3 = destination(p2, 240, 60); // sharp bend SW 60 m
  const p4 = destination(p3, 180, 90); // south 90 m
  const coords = [p0, p1, p2, p3, p4];

  let lineLength = 0;
  for (let i = 0; i < coords.length - 1; i += 1) {
    lineLength += haversineM(coords[i]!, coords[i + 1]!);
  }
  const durationS = lineLength / 1.4;

  const route: NavRouteOutput = {
    coords,
    distanceM: lineLength,
    durationS,
    steps: [
      {
        maneuver: 'depart',
        modifier: null,
        street: '中北路',
        distanceM: 80,
        durationS: 80 / 1.4,
        location: p0,
        textZh: '出發',
      },
      {
        maneuver: 'turn',
        modifier: 'left',
        street: '實踐路',
        distanceM: 70,
        durationS: 70 / 1.4,
        location: p1,
        textZh: '左轉 實踐路',
      },
      {
        maneuver: 'turn',
        modifier: 'sharp left',
        street: '日新路',
        distanceM: 60,
        durationS: 60 / 1.4,
        location: p2,
        textZh: '左轉 日新路',
      },
      {
        maneuver: 'turn',
        modifier: 'slight left',
        street: '弘揚路',
        distanceM: 90,
        durationS: 90 / 1.4,
        location: p3,
        textZh: '靠左 弘揚路',
      },
      {
        maneuver: 'arrive',
        modifier: null,
        street: null,
        distanceM: 0,
        durationS: 0,
        location: p4,
        textZh: '抵達 巷口咖哩',
      },
    ],
    fallback: false,
  };

  return { route, lineLength };
}

function densifyPolyline(coords: readonly LatLng[], stepM: number): LatLng[] {
  const pts: LatLng[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const len = haversineM(a, b);
    const brg = bearingDeg(a, b);
    const n = Math.max(1, Math.ceil(len / stepM));
    for (let k = 0; k < n; k += 1) {
      pts.push(destination(a, brg, (len * k) / n));
    }
  }
  pts.push(coords[coords.length - 1]!);
  return pts;
}

describe('routeProgress', () => {
  it('matches a 0.5 m densified brute-force oracle for 200 random positions', () => {
    const { route, lineLength } = buildFixtureRoute();
    const dense = densifyPolyline(route.coords, 0.5);
    const rng = mulberry32(20261208);
    const now = 1_765_000_000_000;

    for (let i = 0; i < 200; i += 1) {
      const anchor = dense[Math.floor(rng() * dense.length)]!;
      const offsetDist = rng() * 60;
      const offsetBrg = rng() * 360;
      const pos = destination(anchor, offsetBrg, offsetDist);

      let oracleDist = Infinity;
      for (const pt of dense) {
        const d = haversineM(pos, pt);
        if (d < oracleDist) oracleDist = d;
      }

      const prog = routeProgress(route, pos, now);
      expect(Math.abs(prog.offRouteM - oracleDist)).toBeLessThanOrEqual(0.6);
      expect(Math.abs(prog.alongM + prog.remainingM - lineLength)).toBeLessThanOrEqual(0.01);
      expect(prog.remainingS).toBeCloseTo((route.durationS * prog.remainingM) / lineLength, 6);
      expect(prog.etaAt).toBeCloseTo(now + prog.remainingS * 1000, 4);
    }
  });

  it('advances nextStepIndex monotonically along the line and ends with remainingM < 1', () => {
    const { route } = buildFixtureRoute();
    const walkPoints = densifyPolyline(route.coords, 2);
    const now = 1_765_000_000_000;

    let prevStepIndex = 0;
    for (const pt of walkPoints) {
      const prog = routeProgress(route, pt, now);
      expect(prog.nextStepIndex).toBeGreaterThanOrEqual(prevStepIndex);
      prevStepIndex = prog.nextStepIndex;
    }

    const endProg = routeProgress(route, route.coords[route.coords.length - 1]!, now);
    expect(endProg.remainingM).toBeLessThan(1);
    expect(endProg.nextStepIndex).toBe(route.steps.length - 1);
    expect(endProg.distanceToNextM).toBe(0);
  });
});
