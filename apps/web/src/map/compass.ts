/**
 * Browser compass/gyro heading for the map: listens to
 * `deviceorientationabsolute` (Android Chrome/Edge) and `deviceorientation`
 * (iOS `webkitCompassHeading` / absolute events), smooths noisy sensor
 * readings, pauses while the tab is hidden, and reports a clockwise compass
 * heading in degrees `[0, 360)` where 0 = North, 90 = East, 180 = South and
 * 270 = West. Complements the GPS `coords.heading`, which is `null` while
 * standing still.
 */

/** Wraps any finite degree value into `[0, 360)`, avoiding `-0`. */
export function normalizeHeading(deg: number): number {
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped === 0 ? 0 : wrapped;
}

/** Signed shortest angular difference in `(-180, 180]` from `from` to `to`. */
export function shortestAngleDelta(from: number, to: number): number {
  const delta = normalizeHeading(to - from);
  return delta > 180 ? delta - 360 : delta;
}

export interface CompassOrientationEventLike {
  alpha: number | null;
  absolute?: boolean;
  webkitCompassHeading?: number;
}

/** Screen portrait/landscape angle in degrees; `0` when unavailable or SSR. */
export function readScreenOrientationAngle(): number {
  if (typeof window === 'undefined') return 0;
  const modern = window.screen?.orientation?.angle;
  if (typeof modern === 'number' && Number.isFinite(modern)) return modern;
  const legacy = (window as unknown as { orientation?: unknown }).orientation;
  if (typeof legacy === 'number' && Number.isFinite(legacy)) return legacy;
  return 0;
}

/**
 * Derives a compass heading from a raw orientation event. iOS reports
 * `webkitCompassHeading` directly; absolute `alpha` events run counter to
 * compass heading, so they are mirrored and offset by the screen angle.
 * Returns `null` when the event carries no usable absolute heading.
 */
export function extractCompassHeading(
  event: CompassOrientationEventLike,
  screenAngle = 0,
): number | null {
  if (
    typeof event.webkitCompassHeading === 'number' &&
    Number.isFinite(event.webkitCompassHeading)
  ) {
    return normalizeHeading(event.webkitCompassHeading);
  }
  if (event.absolute === true && typeof event.alpha === 'number' && Number.isFinite(event.alpha)) {
    return normalizeHeading(360 - event.alpha + screenAngle);
  }
  return null;
}

export type CompassPermission = 'granted' | 'denied' | 'unsupported';

/** Requests compass permission where the platform requires it (iOS Safari). */
export async function requestCompassPermission(): Promise<CompassPermission> {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    return 'unsupported';
  }
  const ctor = DeviceOrientationEvent as unknown as { requestPermission?: unknown };
  if (typeof ctor.requestPermission === 'function') {
    try {
      const result = await (ctor.requestPermission as () => Promise<string>)();
      return result === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  return 'granted';
}

export interface CompassServiceOptions {
  onHeading: (heading: number | null) => void;
  /** Exponential moving-average factor on the shortest angular delta. */
  smoothingAlpha?: number;
  /** Minimum delta from the last emitted heading before emitting again. */
  deadbandDeg?: number;
  /** Minimum ms between emits after the first sample. */
  minIntervalMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

const DEFAULT_SMOOTHING_ALPHA = 0.25;
const DEFAULT_DEADBAND_DEG = 1.5;
const DEFAULT_MIN_INTERVAL_MS = 50;

/** `deviceorientation` wrapper; start once and stop on unmount. */
export class CompassService {
  private readonly onHeading: (heading: number | null) => void;
  private readonly smoothingAlpha: number;
  private readonly deadbandDeg: number;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private started = false;
  private visible = true;
  private orientationAttached = false;
  private hasAbsoluteSource = false;
  private smoothed: number | null = null;
  private lastEmitted: number | null = null;
  private lastEmitAt: number | null = null;

  private readonly visibilityHandler = (): void => {
    if (typeof document === 'undefined') return;
    const visible = document.visibilityState !== 'hidden';
    if (visible === this.visible) return;
    this.visible = visible;
    if (!this.started) return;
    if (visible) this.attachOrientation();
    else this.detachOrientation();
  };

  private readonly absoluteHandler = (event: Event): void => {
    const raw = event as unknown as CompassOrientationEventLike;
    // Some browsers omit `absolute` on the `deviceorientationabsolute` event
    // itself; anything but an explicit `false` counts as absolute here.
    const heading = extractCompassHeading(
      {
        alpha: raw.alpha,
        absolute: raw.absolute !== false,
        webkitCompassHeading: raw.webkitCompassHeading,
      },
      readScreenOrientationAngle(),
    );
    if (heading === null) return;
    this.hasAbsoluteSource = true;
    this.onRawHeading(heading);
  };

  private readonly orientationHandler = (event: Event): void => {
    // Once the absolute stream has spoken, plain events may be relative
    // (Android) and must not drag the heading around.
    if (this.hasAbsoluteSource) return;
    const heading = extractCompassHeading(
      event as unknown as CompassOrientationEventLike,
      readScreenOrientationAngle(),
    );
    if (heading === null) return;
    this.onRawHeading(heading);
  };

  constructor(opts: CompassServiceOptions) {
    this.onHeading = opts.onHeading;
    this.smoothingAlpha = opts.smoothingAlpha ?? DEFAULT_SMOOTHING_ALPHA;
    this.deadbandDeg = opts.deadbandDeg ?? DEFAULT_DEADBAND_DEG;
    this.minIntervalMs = opts.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.now = opts.now ?? ((): number => Date.now());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (typeof window === 'undefined') return;
    if (typeof document !== 'undefined') {
      this.visible = document.visibilityState !== 'hidden';
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
    if (this.visible) this.attachOrientation();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.detachOrientation();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    this.hasAbsoluteSource = false;
    this.smoothed = null;
    this.lastEmitted = null;
    this.lastEmitAt = null;
  }

  private attachOrientation(): void {
    if (this.orientationAttached || typeof window === 'undefined') return;
    window.addEventListener('deviceorientationabsolute', this.absoluteHandler);
    window.addEventListener('deviceorientation', this.orientationHandler);
    this.orientationAttached = true;
  }

  private detachOrientation(): void {
    if (!this.orientationAttached || typeof window === 'undefined') return;
    window.removeEventListener('deviceorientationabsolute', this.absoluteHandler);
    window.removeEventListener('deviceorientation', this.orientationHandler);
    this.orientationAttached = false;
  }

  private onRawHeading(raw: number): void {
    if (!this.started || !this.visible) return;
    const at = this.now();
    if (this.smoothed === null || this.lastEmitted === null || this.lastEmitAt === null) {
      this.smoothed = raw;
      this.lastEmitted = raw;
      this.lastEmitAt = at;
      this.onHeading(raw);
      return;
    }
    this.smoothed = normalizeHeading(
      this.smoothed + shortestAngleDelta(this.smoothed, raw) * this.smoothingAlpha,
    );
    if (
      at - this.lastEmitAt >= this.minIntervalMs &&
      Math.abs(shortestAngleDelta(this.lastEmitted, this.smoothed)) >= this.deadbandDeg
    ) {
      this.lastEmitted = this.smoothed;
      this.lastEmitAt = at;
      this.onHeading(this.smoothed);
    }
  }
}
