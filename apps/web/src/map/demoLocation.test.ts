import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { DemoLocationSource, type DemoLocationState } from './demoLocation';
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
