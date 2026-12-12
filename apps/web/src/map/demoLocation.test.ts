import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { DEMO_MAX_SPEED_MPS, destination, haversineM, impliedSpeedMps } from '@bitemap/shared';

import {
  DEMO_WALK_APPROACH_RADIUS_M,
  DEMO_WALK_ARRIVAL_RADIUS_M,
  DEMO_WALK_SPEED_MPS,
  DemoLocationSource,
  planDemoWalk,
  walkStep,
  type DemoLocationState,
} from './demoLocation';
import type { GeoFix } from './geolocation';

interface FakeGeolocation {
  watchPosition: Mock;
  clearWatch: Mock;
  getCurrentPosition: Mock;
}

let geolocation: FakeGeolocation;

function successOfCall(index = 0): (position: unknown) => void {
  const call = geolocation.watchPosition.mock.calls[index] as unknown[] | undefined;
  const handler = call?.[0];
  if (typeof handler !== 'function') throw new Error('watchPosition was not called');
  return handler as (position: unknown) => void;
}

function realPosition(lat: number, lng: number, at: number): unknown {
  return {
    coords: { latitude: lat, longitude: lng, accuracy: 12, heading: null, speed: null },
    timestamp: at,
  };
}

function makeSource(
  readDemo: () => Promise<DemoLocationState | null>,
  now = 1_000,
): {
  source: DemoLocationSource;
  fixes: GeoFix[];
} {
  const fixes: GeoFix[] = [];
  const source = new DemoLocationSource({
    onFix: (fix) => fixes.push(fix),
    onPermission: () => undefined,
    readDemo,
    now: () => now,
  });
  return { source, fixes };
}

beforeEach(() => {
  geolocation = {
    watchPosition: vi.fn(() => 7),
    clearWatch: vi.fn(),
    getCurrentPosition: vi.fn(),
  };
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: geolocation,
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T12:00:00+08:00'));
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined });
});

describe('DemoLocationSource', () => {
  it('stops the real watch and emits spoofed fixes while 示範位置 is on', () => {
    const { source, fixes } = makeSource(() =>
      Promise.resolve({
        on: true,
        lat: 24.9572,
        lng: 121.2404,
      }),
    );
    source.setDemo({ on: true, lat: 24.9572, lng: 121.2404 });
    source.start();

    expect(geolocation.watchPosition).not.toHaveBeenCalled();
    expect(fixes).toHaveLength(1);
    expect(fixes[0]).toMatchObject({
      lat: 24.9572,
      lng: 121.2404,
      accuracy: 5,
      spoofed: true,
      at: 1_000,
    });

    source.stop();
  });

  it('resets to the server position after spoof-speed', async () => {
    const server = { on: true, lat: 24.95, lng: 121.24 };
    const { source, fixes } = makeSource(() => Promise.resolve(server));
    source.setDemo({ on: true, lat: 24.99, lng: 121.99 });
    source.start();
    source.move({ x: 1, y: 0 }, 1_000);
    expect(fixes[fixes.length - 1]?.lat).not.toBe(server.lat);

    await source.recover();

    expect(fixes[fixes.length - 1]).toMatchObject({
      lat: server.lat,
      lng: server.lng,
      spoofed: true,
    });
    source.stop();
  });

  it('falls back to real GPS when 示範位置 turns off or the world is off', async () => {
    const { source, fixes } = makeSource(() =>
      Promise.resolve({ on: false, lat: null, lng: null }),
    );
    source.setDemo({ on: true, lat: 24.95, lng: 121.24 });
    source.start();
    expect(geolocation.watchPosition).not.toHaveBeenCalled();

    await source.recover();

    expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
    const before = fixes.length;
    successOfCall()(realPosition(25.033, 121.5654, 2_000));
    expect(fixes[before]).toMatchObject({ lat: 25.033, lng: 121.5654 });
    expect(fixes[before]?.spoofed).toBeUndefined();
    source.stop();
  });

  it('a spoof-off rejection also restores the real watch', async () => {
    const { source } = makeSource(() => Promise.resolve({ on: false, lat: 24.95, lng: 121.24 }));
    source.setDemo({ on: true, lat: 24.95, lng: 121.24 });
    source.start();
    await source.recover();
    expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
    source.stop();
    expect(geolocation.clearWatch).toHaveBeenCalled();
  });

  it('a mock-world-off rejection treats the demo as unavailable', async () => {
    const { source } = makeSource(() =>
      Promise.resolve({
        on: true,
        lat: 24.95,
        lng: 121.24,
        available: false,
      }),
    );
    source.setDemo({ on: true, lat: 24.95, lng: 121.24 });
    source.start();
    await source.recover();
    expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
    source.stop();
  });
});

describe('simulated walk to the door (simulate walk)', () => {
  const START = { lat: 24.957, lng: 121.24 };
  const DOOR = destination(START, 90, 100);

  it('steps at most DEMO_WALK_SPEED_MPS, always closer, and lands exactly on the target', () => {
    let at = START;
    for (let i = 0; i < 40; i += 1) {
      const next = walkStep(at, DOOR, 1_000);
      const before = haversineM(at, DOOR);
      const after = haversineM(next, DOOR);
      // Never past the target, never walking away from it.
      expect(after).toBeLessThanOrEqual(before + 1e-9);
      const speed = impliedSpeedMps({ ...at, at: i * 1_000 }, { ...next, at: (i + 1) * 1_000 });
      expect(speed).toBeLessThanOrEqual(DEMO_WALK_SPEED_MPS + 1e-9);
      at = next;
      if (after === 0) break;
    }
    expect(haversineM(at, DOOR)).toBeLessThan(1e-6);
  });

  it('never overshoots a short remaining distance and clamps to DEMO_MAX_SPEED_MPS', () => {
    const near = destination(DOOR, 90, -3);
    const landed = walkStep(near, DOOR, 1_000);
    expect(haversineM(near, landed)).toBeCloseTo(3, 6);
    expect(haversineM(landed, DOOR)).toBeLessThan(1e-6);

    const fast = walkStep(START, DOOR, 1_000, 100);
    const moved = haversineM(START, fast);
    expect(moved).toBeLessThanOrEqual(DEMO_MAX_SPEED_MPS + 1e-6);
    expect(moved).toBeCloseTo(DEMO_MAX_SPEED_MPS, 6);
  });

  it('plans an approach hop outside the geofence, then a ~16 m walk to the door', () => {
    const far = planDemoWalk(START, DOOR);
    expect(far.approach).not.toBeNull();
    expect(haversineM(far.approach!, DOOR)).toBeCloseTo(DEMO_WALK_APPROACH_RADIUS_M, 6);
    expect(haversineM(far.arrival, DOOR)).toBeCloseTo(DEMO_WALK_ARRIVAL_RADIUS_M, 6);
    expect(far.walkM).toBeCloseTo(DEMO_WALK_APPROACH_RADIUS_M - DEMO_WALK_ARRIVAL_RADIUS_M, 6);

    // A short teleport would already be inside the geofence: walk instead.
    const close = planDemoWalk(destination(DOOR, 90, -45), DOOR);
    expect(close.approach).toBeNull();
    expect(haversineM(close.arrival, DOOR)).toBeCloseTo(DEMO_WALK_ARRIVAL_RADIUS_M, 6);

    // Already at the door: stay put (an idempotent re-emit).
    const here = planDemoWalk(destination(DOOR, 90, -20), DOOR);
    expect(here.approach).toBeNull();
    expect(here.walkM).toBe(0);
    expect(haversineM(here.arrival, DOOR)).toBeCloseTo(20, 6);
  });

  it('emits a spoofed fix for every step and a zero-length step re-emits the point', () => {
    const { source, fixes } = makeSource(() => Promise.resolve(null));
    source.setDemo({ on: true, lat: START.lat, lng: START.lng });
    source.start();

    const next = source.stepToward(DOOR, 1_000);
    expect(next).not.toBeNull();
    expect(fixes[fixes.length - 1]).toMatchObject({
      lat: next!.lat,
      lng: next!.lng,
      spoofed: true,
    });
    expect(impliedSpeedMps({ ...START, at: 0 }, { ...next!, at: 1_000 })).toBeLessThanOrEqual(
      DEMO_WALK_SPEED_MPS + 1e-9,
    );

    const emitted = fixes.length;
    const again = source.stepToward(DOOR, 0);
    expect(again).toEqual(next);
    expect(fixes).toHaveLength(emitted + 1);
    expect(fixes[fixes.length - 1]).toMatchObject({
      lat: next!.lat,
      lng: next!.lng,
      spoofed: true,
    });

    source.stop();
  });

  it('does nothing while 示範位置 is off', () => {
    const { source, fixes } = makeSource(() => Promise.resolve(null));
    const emitted = fixes.length;
    expect(source.stepToward(DOOR, 1_000)).toBeNull();
    expect(fixes).toHaveLength(emitted);
  });
});
