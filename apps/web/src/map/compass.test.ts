import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CompassService,
  type CompassServiceOptions,
  extractCompassHeading,
  normalizeHeading,
  readScreenOrientationAngle,
  requestCompassPermission,
  shortestAngleDelta,
} from './compass';

const services: CompassService[] = [];

afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(window, 'orientation');
});

function dispatchOrientation(type: string, props: Record<string, unknown>): void {
  const event = new Event(type);
  Object.assign(event, props);
  window.dispatchEvent(event);
}

/** `alpha` that yields `heading` on an absolute event at screen angle 0. */
function alphaForHeading(heading: number): number {
  return normalizeHeading(360 - heading);
}

function dispatchAbsoluteHeading(heading: number): void {
  dispatchOrientation('deviceorientationabsolute', { alpha: alphaForHeading(heading) });
}

function dispatchPlainWebkitHeading(heading: number): void {
  dispatchOrientation('deviceorientation', { alpha: null, webkitCompassHeading: heading });
}

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

function fireVisibilityChange(): void {
  document.dispatchEvent(new Event('visibilitychange'));
}

function makeService(opts: Partial<CompassServiceOptions> = {}) {
  const emitted: (number | null)[] = [];
  let nowMs = 0;
  const service = new CompassService({
    onHeading: (heading) => emitted.push(heading),
    now: () => nowMs,
    ...opts,
  });
  services.push(service);
  return {
    emitted,
    service,
    setNow: (value: number): void => {
      nowMs = value;
    },
    advance: (ms: number): void => {
      nowMs += ms;
    },
  };
}

describe('normalizeHeading', () => {
  it.each([
    ['zero stays zero', 0, 0],
    ['360 wraps to 0', 360, 0],
    ['720 wraps to 0', 720, 0],
    ['-360 wraps to 0', -360, 0],
    ['negative wraps into range', -90, 270],
    ['-1 wraps to 359', -1, 359],
    ['above 360 wraps', 450, 90],
    ['fractional above 360 wraps', 720.5, 0.5],
    ['fractional negative wraps', -0.5, 359.5],
    ['in-range value is unchanged', 179.25, 179.25],
  ])('%s', (_label, input, expected) => {
    expect(normalizeHeading(input)).toBe(expected);
  });

  it('never returns -0', () => {
    expect(Object.is(normalizeHeading(-0), -0)).toBe(false);
    expect(normalizeHeading(-0)).toBe(0);
    expect(Object.is(normalizeHeading(-360), -0)).toBe(false);
  });
});

describe('shortestAngleDelta', () => {
  it.each([
    ['350 -> 10 wraps forward', 350, 10, 20],
    ['10 -> 350 wraps backward', 10, 350, -20],
    ['0 -> 180 is +180', 0, 180, 180],
    ['180 -> 0 is +180 (range is (-180, 180])', 180, 0, 180],
    ['same angle is 0', 45, 45, 0],
    ['0 -> 270 goes backward', 0, 270, -90],
    ['270 -> 0 goes forward', 270, 0, 90],
    ['10 -> 190 is +180', 10, 190, 180],
    ['small negative delta', 10, 9, -1],
    ['small positive delta', 9, 10, 1],
  ])('%s', (_label, from, to, expected) => {
    expect(shortestAngleDelta(from, to)).toBe(expected);
  });
});

describe('extractCompassHeading', () => {
  it('prefers webkitCompassHeading over alpha', () => {
    expect(
      extractCompassHeading({ alpha: 10, absolute: true, webkitCompassHeading: 123 }, 90),
    ).toBe(123);
  });

  it('normalizes webkitCompassHeading', () => {
    expect(extractCompassHeading({ alpha: null, webkitCompassHeading: 370 })).toBe(10);
    expect(extractCompassHeading({ alpha: null, webkitCompassHeading: -10 })).toBe(350);
  });

  it.each([
    ['screen angle 0', 0, 350],
    ['screen angle 90', 90, 80],
    ['screen angle 180', 180, 170],
    ['screen angle 270', 270, 260],
  ])('mirrors alpha with %s', (_label, screenAngle, expected) => {
    expect(extractCompassHeading({ alpha: 10, absolute: true }, screenAngle)).toBe(expected);
  });

  it('defaults screenAngle to 0', () => {
    expect(extractCompassHeading({ alpha: 10, absolute: true })).toBe(350);
    expect(extractCompassHeading({ alpha: 0, absolute: true })).toBe(0);
  });

  it('returns null for a relative event without webkitCompassHeading', () => {
    expect(extractCompassHeading({ alpha: 10, absolute: false })).toBeNull();
    expect(extractCompassHeading({ alpha: 10 })).toBeNull();
  });

  it('returns null when alpha is null or not finite', () => {
    expect(extractCompassHeading({ alpha: null, absolute: true })).toBeNull();
    expect(extractCompassHeading({ alpha: Number.NaN, absolute: true })).toBeNull();
    expect(extractCompassHeading({ alpha: Infinity, absolute: true })).toBeNull();
  });

  it('falls back to alpha when webkitCompassHeading is not finite', () => {
    expect(
      extractCompassHeading({ alpha: 10, absolute: true, webkitCompassHeading: Number.NaN }),
    ).toBe(350);
  });
});

describe('readScreenOrientationAngle', () => {
  it('reads the modern screen.orientation.angle', () => {
    vi.stubGlobal('screen', { orientation: { angle: 90 } });
    expect(readScreenOrientationAngle()).toBe(90);
  });

  it('falls back to the legacy window.orientation', () => {
    vi.stubGlobal('screen', { orientation: { angle: Number.NaN } });
    Object.defineProperty(window, 'orientation', { configurable: true, value: 270 });
    expect(readScreenOrientationAngle()).toBe(270);
  });

  it('returns 0 when neither source is finite', () => {
    vi.stubGlobal('screen', { orientation: { angle: Number.NaN } });
    expect(readScreenOrientationAngle()).toBe(0);
  });

  it('returns 0 in SSR (no window)', () => {
    vi.stubGlobal('window', undefined);
    try {
      expect(readScreenOrientationAngle()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('requestCompassPermission', () => {
  it('reports unsupported when DeviceOrientationEvent is undefined', async () => {
    vi.stubGlobal('DeviceOrientationEvent', undefined);
    await expect(requestCompassPermission()).resolves.toBe('unsupported');
  });

  it('reports granted when requestPermission is absent (Android/desktop)', async () => {
    vi.stubGlobal('DeviceOrientationEvent', class FakeDeviceOrientationEvent {});
    await expect(requestCompassPermission()).resolves.toBe('granted');
  });

  it('maps an iOS granted answer to granted', async () => {
    vi.stubGlobal(
      'DeviceOrientationEvent',
      class FakeDeviceOrientationEvent {
        static requestPermission(): Promise<string> {
          return Promise.resolve('granted');
        }
      },
    );
    await expect(requestCompassPermission()).resolves.toBe('granted');
  });

  it('maps any non-granted iOS answer to denied', async () => {
    vi.stubGlobal(
      'DeviceOrientationEvent',
      class FakeDeviceOrientationEvent {
        static requestPermission(): Promise<string> {
          return Promise.resolve('denied');
        }
      },
    );
    await expect(requestCompassPermission()).resolves.toBe('denied');
  });

  it('reports denied when requestPermission rejects', async () => {
    vi.stubGlobal(
      'DeviceOrientationEvent',
      class FakeDeviceOrientationEvent {
        static requestPermission(): Promise<string> {
          return Promise.reject(new Error('nope'));
        }
      },
    );
    await expect(requestCompassPermission()).resolves.toBe('denied');
  });
});

describe('CompassService', () => {
  it('emits the first valid absolute sample immediately', () => {
    const { emitted, service } = makeService();
    service.start();
    dispatchAbsoluteHeading(90);
    expect(emitted).toEqual([90]);
  });

  it('accepts deviceorientationabsolute events with an explicit absolute flag', () => {
    const { emitted, service } = makeService();
    service.start();
    dispatchOrientation('deviceorientationabsolute', { alpha: 270, absolute: true });
    expect(emitted).toEqual([90]);
  });

  it('uses plain deviceorientation events until an absolute event arrives', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    dispatchPlainWebkitHeading(30);
    expect(emitted).toEqual([30]);
    advance(100);
    dispatchAbsoluteHeading(40);
    // Smoothed 25% of the way from 30 toward 40, past the deadband.
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toBeCloseTo(32.5);
  });

  it('ignores deviceorientation once deviceorientationabsolute has fired', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    dispatchAbsoluteHeading(10);
    expect(emitted).toEqual([10]);

    advance(100);
    dispatchPlainWebkitHeading(200);
    advance(100);
    dispatchOrientation('deviceorientation', { alpha: 160, absolute: true });
    expect(emitted).toEqual([10]);

    // The absolute stream still flows and was not corrupted by plain events:
    // 25% from 10 toward 20 is 12.5.
    advance(100);
    dispatchAbsoluteHeading(20);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toBeCloseTo(12.5);
  });

  it('ignores samples with no usable heading', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    dispatchOrientation('deviceorientationabsolute', { alpha: null });
    dispatchOrientation('deviceorientation', { alpha: 10, absolute: false });
    dispatchPlainWebkitHeading(Number.NaN);
    expect(emitted).toEqual([]);

    // Invalid samples do not count as the first sample or an absolute source.
    dispatchPlainWebkitHeading(45);
    expect(emitted).toEqual([45]);
    advance(100);
    dispatchAbsoluteHeading(90);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toBeCloseTo(56.25);
  });

  it('filters sub-deadband jitter with the default smoothing', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    dispatchAbsoluteHeading(0);
    expect(emitted).toEqual([0]);

    // Raw 4 smooths to 1.0, below the 1.5 degree deadband from the emit.
    advance(100);
    dispatchAbsoluteHeading(4);
    expect(emitted).toEqual([0]);

    // The next identical raw sample reaches 1.75 and passes the deadband.
    advance(100);
    dispatchAbsoluteHeading(4);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toBeCloseTo(1.75);
  });

  it('holds emits inside the deadband and releases at exactly deadbandDeg', () => {
    const { emitted, service, advance } = makeService({ smoothingAlpha: 1 });
    service.start();
    dispatchAbsoluteHeading(0);
    advance(100);
    dispatchAbsoluteHeading(1);
    advance(100);
    dispatchAbsoluteHeading(1.4);
    expect(emitted).toEqual([0]);
    advance(100);
    dispatchAbsoluteHeading(1.5);
    expect(emitted).toEqual([0, 1.5]);
  });

  it('throttles emits by minIntervalMs after the first sample', () => {
    const { emitted, service, setNow } = makeService({ smoothingAlpha: 1 });
    service.start();
    dispatchAbsoluteHeading(0);
    setNow(10);
    dispatchAbsoluteHeading(90);
    setNow(49);
    dispatchAbsoluteHeading(90);
    expect(emitted).toEqual([0]);
    setNow(50);
    dispatchAbsoluteHeading(90);
    expect(emitted).toEqual([0, 90]);
  });

  it('smooths across the 360/0 wraparound without swinging through 180', () => {
    const { emitted, service, advance } = makeService({
      smoothingAlpha: 0.5,
      deadbandDeg: 0,
      minIntervalMs: 0,
    });
    service.start();
    dispatchAbsoluteHeading(355);
    advance(1);
    dispatchAbsoluteHeading(5);
    advance(1);
    dispatchAbsoluteHeading(5);
    expect(emitted).toHaveLength(3);
    expect(emitted[0]).toBeCloseTo(355);
    expect(emitted[1]).toBeCloseTo(0);
    expect(emitted[2]).toBeCloseTo(2.5);
    for (const heading of emitted) {
      expect(Math.abs(shortestAngleDelta(0, heading as number))).toBeLessThanOrEqual(5);
    }
  });

  it('pauses while hidden and resumes when visible again', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    dispatchAbsoluteHeading(0);
    expect(emitted).toEqual([0]);

    setVisibility('hidden');
    fireVisibilityChange();
    advance(1_000);
    dispatchAbsoluteHeading(90);
    dispatchPlainWebkitHeading(90);
    expect(emitted).toEqual([0]);

    setVisibility('visible');
    fireVisibilityChange();
    advance(1_000);
    dispatchAbsoluteHeading(90);
    // Smoothing continued from the pre-hidden state: 25% from 0 toward 90.
    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toBeCloseTo(22.5);
  });

  it('stop() removes listeners, resets state, and is idempotent', () => {
    const { emitted, service, advance } = makeService();
    service.start();
    service.start();
    dispatchAbsoluteHeading(10);
    expect(emitted).toEqual([10]);

    service.stop();
    service.stop();
    advance(1_000);
    dispatchAbsoluteHeading(90);
    dispatchPlainWebkitHeading(90);
    expect(emitted).toEqual([10]);

    // After a restart the first sample emits immediately again and plain
    // events work again (the absolute-source latch was reset).
    service.start();
    dispatchPlainWebkitHeading(90);
    expect(emitted).toEqual([10, 90]);
  });
});
