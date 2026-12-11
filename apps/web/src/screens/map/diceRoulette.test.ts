/**
 * Invariant tests for the dice roulette helpers: radius/open filtering,
 * overview framing and the decelerating hop schedule are checked as
 * properties over many inputs (seeded rngs, swept points), never against
 * hand-derived schedules.
 */
import { haversineM } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import type { MapPlace } from '../../map/MapContext';
import {
  buildRouletteSchedule,
  computeDiceOverviewCamera,
  isInsideBounds,
  selectDiceCandidates,
  selectViewportDiceCandidates,
  type RoulettePlace,
  type ViewportBounds,
} from './diceRoulette';

const ORIGIN = { lat: 24.9572, lng: 121.2404 };

/** Seeded rng (mulberry32) so sweeps are deterministic. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mapPlace(id: string, lat: number, lng: number, open = true): MapPlace {
  return {
    id,
    name: `店 ${id}`,
    category: 'noodles',
    lat,
    lng,
    open,
    closesAt: null,
    score: 3,
    walkMin: 5,
  };
}

function roulettePlace(id: string, lat = ORIGIN.lat, lng = ORIGIN.lng): RoulettePlace {
  return { id, name: `店 ${id}`, lat, lng, open: true };
}

/** A place `meters` north of the origin (and `eastM` east of it). */
function offset(meters: number, eastM = 0): { lat: number; lng: number } {
  return {
    lat: ORIGIN.lat + meters / 111_320,
    lng: ORIGIN.lng + eastM / (111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180)),
  };
}

describe('selectDiceCandidates', () => {
  it('keeps only places within the radius, nearest first, winner excluded', () => {
    const at = (id: string, metersNorth: number): MapPlace => {
      const point = offset(metersNorth);
      return mapPlace(id, point.lat, point.lng);
    };
    const places = [
      at('far', 900),
      at('mid', 400),
      at('win', 0),
      at('near', 150),
      at('edge-in', 649),
      at('edge-out', 651),
    ];
    const result = selectDiceCandidates(ORIGIN, { id: 'win', name: 'w', lat: 0, lng: 0 }, places);
    const ids = result.map((place) => place.id);
    expect(ids).not.toContain('win');
    expect(ids).not.toContain('far');
    expect(ids).not.toContain('edge-out');
    expect(ids).toContain('edge-in');
    const distances = result.map((place) => haversineM(ORIGIN, place));
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(ids[0]).toBe('near');
  });

  it('prefers open places and falls back to all places below three open', () => {
    const manyOpen = [
      mapPlace('o1', offset(100).lat, offset(100).lng, true),
      mapPlace('o2', offset(200).lat, offset(200).lng, true),
      mapPlace('o3', offset(300).lat, offset(300).lng, true),
      mapPlace('c1', offset(50).lat, offset(50).lng, false),
    ];
    const openOnly = selectDiceCandidates(ORIGIN, null, manyOpen);
    expect(openOnly.map((place) => place.id)).not.toContain('c1');
    expect(openOnly).toHaveLength(3);

    const fewOpen = [
      mapPlace('o1', offset(100).lat, offset(100).lng, true),
      mapPlace('o2', offset(200).lat, offset(200).lng, true),
      mapPlace('c1', offset(50).lat, offset(50).lng, false),
      mapPlace('c2', offset(60).lat, offset(60).lng, false),
    ];
    const fallback = selectDiceCandidates(ORIGIN, null, fewOpen);
    expect(fallback.map((place) => place.id)).toEqual(
      expect.arrayContaining(['c1', 'c2', 'o1', 'o2']),
    );
    expect(fallback[0]?.id).toBe('c1');
  });

  it('widens the radius to 1100 m and caps at maxOthers (default 8)', () => {
    const places = Array.from({ length: 12 }, (_, i) => {
      const at = offset(100 + i * 80);
      return mapPlace(`p${i}`, at.lat, at.lng);
    });
    const widenedFar = mapPlace('wide', offset(1000).lat, offset(1000).lng);
    const narrow = selectDiceCandidates(ORIGIN, null, [...places, widenedFar]);
    expect(narrow.map((place) => place.id)).not.toContain('wide');
    // 100..580 m north fall inside 650 m: seven of the twelve.
    expect(narrow).toHaveLength(7);

    // With the cap out of the way, widening reaches the 1000 m store…
    const widened = selectDiceCandidates(ORIGIN, null, [...places.slice(0, 5), widenedFar], {
      widen: true,
    });
    expect(widened.map((place) => place.id)).toContain('wide');
    // …while the default cap still takes only the nearest eight.
    const cappedWidened = selectDiceCandidates(ORIGIN, null, [...places, widenedFar], {
      widen: true,
    });
    expect(cappedWidened).toHaveLength(8);
    expect(cappedWidened.map((place) => place.id)).not.toContain('wide');

    const capped = selectDiceCandidates(ORIGIN, null, places, { widen: true, maxOthers: 3 });
    expect(capped).toHaveLength(3);
    expect(capped.map((place) => place.id)).toEqual(['p0', 'p1', 'p2']);
  });

  it('returns an empty list when nothing is in range', () => {
    const places = [mapPlace('far', offset(5000).lat, offset(5000).lng)];
    expect(selectDiceCandidates(ORIGIN, roulettePlace('win'), places)).toEqual([]);
  });
});

describe('computeDiceOverviewCamera', () => {
  const viewport = { width: 394, height: 852 };

  it('is flat 2D with the overview padding and zoom inside the band', () => {
    const target = computeDiceOverviewCamera(
      ORIGIN,
      [offset(300, 200), offset(-200, -150)],
      viewport,
    );
    expect(target.pitch).toBe(0);
    expect(target.bearing).toBe(0);
    expect(target.padding).toEqual({ top: 64, bottom: 84, left: 32, right: 32 });
    expect(target.zoom).toBeGreaterThanOrEqual(15.6);
    expect(target.zoom).toBeLessThanOrEqual(16.9);
  });

  it('centres on the bbox midpoint of origin and points', () => {
    const north = offset(400);
    const south = offset(-400);
    const target = computeDiceOverviewCamera(ORIGIN, [north, south], viewport);
    expect(target.center[0]).toBeCloseTo(ORIGIN.lng, 9);
    expect(target.center[1]).toBeCloseTo((north.lat + south.lat) / 2, 9);
  });

  it('defaults to zoom 16.3 on the origin when there are no points', () => {
    const target = computeDiceOverviewCamera(ORIGIN, [], viewport);
    expect(target.zoom).toBe(16.3);
    expect(target.center).toEqual([ORIGIN.lng, ORIGIN.lat]);
    expect(target.pitch).toBe(0);
  });

  it('keeps zoom in band across a sweep of spreads and viewports', () => {
    const rng = mulberry32(7);
    for (let trial = 0; trial < 200; trial += 1) {
      const points = Array.from({ length: Math.floor(rng() * 9) }, () => ({
        lat: ORIGIN.lat + (rng() - 0.5) * 0.05,
        lng: ORIGIN.lng + (rng() - 0.5) * 0.05,
      }));
      const vp = { width: 200 + rng() * 600, height: 300 + rng() * 900 };
      const target = computeDiceOverviewCamera(ORIGIN, points, vp);
      expect(target.zoom).toBeGreaterThanOrEqual(15.6);
      expect(target.zoom).toBeLessThanOrEqual(16.9);
      expect(Number.isFinite(target.center[0])).toBe(true);
      expect(Number.isFinite(target.center[1])).toBe(true);
    }
  });

  it('zooms out for wider spreads and in for tighter ones', () => {
    const tight = computeDiceOverviewCamera(ORIGIN, [offset(60)], viewport);
    const wide = computeDiceOverviewCamera(ORIGIN, [offset(600, 600)], viewport);
    expect(tight.zoom).toBeGreaterThan(wide.zoom);
  });
});

describe('buildRouletteSchedule', () => {
  const winner = roulettePlace('win');

  it('always ends on the winner as the only final hop, at totalMs', () => {
    const others = [roulettePlace('a'), roulettePlace('b'), roulettePlace('c')];
    for (const seed of [1, 2, 3, 42, 99]) {
      const hops = buildRouletteSchedule(others, winner, { rng: mulberry32(seed) });
      expect(hops).toHaveLength(14);
      const last = hops.at(-1);
      expect(last?.place.id).toBe('win');
      expect(last?.isFinal).toBe(true);
      expect(hops.slice(0, -1).every((hop) => hop.isFinal === false)).toBe(true);
      expect(last?.atMs).toBe(2200);
      expect(hops[0]?.atMs).toBe(0);
    }
  });

  it('never repeats a place back to back, over many rng seeds and pool sizes', () => {
    for (let seed = 0; seed < 60; seed += 1) {
      for (const otherCount of [1, 2, 3, 5, 8]) {
        const others = Array.from({ length: otherCount }, (_, i) => roulettePlace(`o${i}`));
        const hops = buildRouletteSchedule(others, winner, {
          rng: mulberry32(seed * 31 + otherCount),
        });
        for (let i = 1; i < hops.length; i += 1) {
          expect(hops[i]?.place.id, `seed ${seed} pool ${otherCount} hop ${i}`).not.toBe(
            hops[i - 1]?.place.id,
          );
        }
        expect(hops.at(-1)?.place.id).toBe('win');
      }
    }
  });

  it('decelerates: step intervals are non-decreasing and span totalMs', () => {
    const others = [roulettePlace('a'), roulettePlace('b'), roulettePlace('c'), roulettePlace('d')];
    const hops = buildRouletteSchedule(others, winner, { rng: mulberry32(5) });
    const steps = hops.slice(1).map((hop, i) => hop.atMs - (hops[i]?.atMs ?? 0));
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i]).toBeGreaterThanOrEqual((steps[i - 1] as number) - 1e-9);
    }
    expect(steps.at(-1)).toBeGreaterThan(steps[0] as number);
    expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(2200, 6);
  });

  it('honours hopCount and totalMs options', () => {
    const others = [roulettePlace('a'), roulettePlace('b')];
    const hops = buildRouletteSchedule(others, winner, {
      hopCount: 5,
      totalMs: 900,
      rng: mulberry32(3),
    });
    expect(hops).toHaveLength(5);
    expect(hops.at(-1)?.atMs).toBe(900);
    expect(hops.at(-1)?.isFinal).toBe(true);
  });

  it('returns a single final hop when there are no others', () => {
    const hops = buildRouletteSchedule([], winner, { rng: mulberry32(1) });
    expect(hops).toEqual([{ place: winner, atMs: 0, isFinal: true }]);
  });

  it('hops only through the given others and the winner', () => {
    const others = [roulettePlace('a'), roulettePlace('b')];
    const hops = buildRouletteSchedule(others, winner, { rng: mulberry32(11) });
    const allowed = new Set(['a', 'b', 'win']);
    expect(hops.every((hop) => allowed.has(hop.place.id))).toBe(true);
    expect(new Set(hops.slice(0, -1).map((hop) => hop.place.id)).size).toBeGreaterThan(1);
  });
});

/** A ±0.002° box around the origin: about ±222 m north-south. */
const BOUNDS: ViewportBounds = {
  minLat: ORIGIN.lat - 0.002,
  maxLat: ORIGIN.lat + 0.002,
  minLng: ORIGIN.lng - 0.002,
  maxLng: ORIGIN.lng + 0.002,
};

function placeAt(id: string, metersNorth: number, eastM = 0, open = true): MapPlace {
  const point = offset(metersNorth, eastM);
  return mapPlace(id, point.lat, point.lng, open);
}

describe('isInsideBounds', () => {
  it('includes the centre and every edge and corner', () => {
    expect(isInsideBounds(ORIGIN, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: BOUNDS.minLat, lng: ORIGIN.lng }, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: BOUNDS.maxLat, lng: ORIGIN.lng }, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: ORIGIN.lat, lng: BOUNDS.minLng }, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: ORIGIN.lat, lng: BOUNDS.maxLng }, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: BOUNDS.maxLat, lng: BOUNDS.maxLng }, BOUNDS)).toBe(true);
    expect(isInsideBounds({ lat: BOUNDS.minLat, lng: BOUNDS.minLng }, BOUNDS)).toBe(true);
  });

  it('excludes a point just outside each side', () => {
    const eps = 1e-9;
    expect(isInsideBounds({ lat: BOUNDS.minLat - eps, lng: ORIGIN.lng }, BOUNDS)).toBe(false);
    expect(isInsideBounds({ lat: BOUNDS.maxLat + eps, lng: ORIGIN.lng }, BOUNDS)).toBe(false);
    expect(isInsideBounds({ lat: ORIGIN.lat, lng: BOUNDS.minLng - eps }, BOUNDS)).toBe(false);
    expect(isInsideBounds({ lat: ORIGIN.lat, lng: BOUNDS.maxLng + eps }, BOUNDS)).toBe(false);
  });
});

describe('selectViewportDiceCandidates', () => {
  it('keeps only in-bounds places, nearest first, winner excluded', () => {
    const places = [
      placeAt('out-north', 300),
      placeAt('o3', 180),
      placeAt('win', 10),
      placeAt('o1', 60),
      placeAt('out-east', 0, 300),
      placeAt('o2', 120),
      placeAt('out-far', 5000, 5000),
    ];
    const winner: RoulettePlace = { id: 'win', name: 'w', lat: ORIGIN.lat, lng: ORIGIN.lng };
    const result = selectViewportDiceCandidates(ORIGIN, winner, places, BOUNDS);
    expect(result.map((place) => place.id)).toEqual(['o1', 'o2', 'o3']);
    expect(result.every((place) => isInsideBounds(place, BOUNDS))).toBe(true);
  });

  it('excludes a near-origin place that sits outside the bounds', () => {
    // 30 m east of the origin, but the viewport ends 20 m east of it.
    const tight: ViewportBounds = {
      minLat: ORIGIN.lat - 0.002,
      maxLat: ORIGIN.lat + 0.002,
      minLng: ORIGIN.lng - 0.002,
      maxLng: ORIGIN.lng + 20 / (111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180)),
    };
    const places = [placeAt('just-out', 0, 30), placeAt('inside', 0, -30)];
    const result = selectViewportDiceCandidates(ORIGIN, null, places, tight);
    expect(result.map((place) => place.id)).toEqual(['inside']);
  });

  it('prefers open places and falls back to all in-bounds places below three open', () => {
    const winner: RoulettePlace = { id: 'win', name: 'w', lat: ORIGIN.lat, lng: ORIGIN.lng };
    const manyOpen = [
      placeAt('o1', 60),
      placeAt('o2', 120),
      placeAt('o3', 180),
      placeAt('c1', 30, 0, false),
    ];
    const openOnly = selectViewportDiceCandidates(ORIGIN, winner, manyOpen, BOUNDS);
    expect(openOnly.map((place) => place.id)).toEqual(['o1', 'o2', 'o3']);

    const fewOpen = [
      placeAt('o1', 100),
      placeAt('o2', 200),
      placeAt('c1', 50, 0, false),
      placeAt('c2', 60, 0, false),
    ];
    const fallback = selectViewportDiceCandidates(ORIGIN, winner, fewOpen, BOUNDS);
    expect(fallback.map((place) => place.id)).toEqual(['c1', 'c2', 'o1', 'o2']);
  });

  it('caps at maxOthers (default 8) with the nearest places kept', () => {
    const places = Array.from({ length: 12 }, (_, i) => placeAt(`p${i}`, 20 + i * 15));
    const capped = selectViewportDiceCandidates(ORIGIN, null, places, BOUNDS);
    expect(capped).toHaveLength(8);
    expect(capped.map((place) => place.id)).toEqual([
      'p0',
      'p1',
      'p2',
      'p3',
      'p4',
      'p5',
      'p6',
      'p7',
    ]);
    const three = selectViewportDiceCandidates(ORIGIN, null, places, BOUNDS, { maxOthers: 3 });
    expect(three.map((place) => place.id)).toEqual(['p0', 'p1', 'p2']);
  });

  it('returns an empty list when nothing lies inside the bounds', () => {
    const places = [placeAt('far', 5000), placeAt('far2', -5000)];
    expect(selectViewportDiceCandidates(ORIGIN, null, places, BOUNDS)).toEqual([]);
  });

  it('only ever returns in-bounds, non-winner places sorted by distance (sweep)', () => {
    const rng = mulberry32(23);
    for (let trial = 0; trial < 200; trial += 1) {
      const places = Array.from({ length: Math.floor(rng() * 14) }, (_, i) =>
        mapPlace(
          `s${i}`,
          ORIGIN.lat + (rng() - 0.5) * 0.01,
          ORIGIN.lng + (rng() - 0.5) * 0.01,
          rng() < 0.7,
        ),
      );
      const winner: RoulettePlace = {
        id: 's0',
        name: 'w',
        lat: ORIGIN.lat,
        lng: ORIGIN.lng,
      };
      const result = selectViewportDiceCandidates(ORIGIN, winner, places, BOUNDS);
      for (const place of result) {
        expect(isInsideBounds(place, BOUNDS)).toBe(true);
        expect(place.id).not.toBe('s0');
      }
      const distances = result.map((place) => haversineM(ORIGIN, place));
      expect(distances).toEqual([...distances].sort((a, b) => a - b));
      expect(result.length).toBeLessThanOrEqual(8);
    }
  });
});
