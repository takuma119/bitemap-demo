/**
 * The single place that decides whether fixes come from the browser's GPS or
 * the 示範位置 (`rules.md` §18). Everything downstream (mode, marker, lists,
 * presence) consumes the same `onFix` path.
 */
import {
  DEMO_FIX_ACCURACY_M,
  DEMO_MAX_SPEED_MPS,
  bearingDeg,
  destination,
  haversineM,
  joystickStep,
  type JoystickKnob,
  type LatLng,
} from '@bitemap/shared';

import { GeolocationService, type GeoFix, type GeoPermission } from './geolocation';

/**
 * Speed of the 模擬走到店門口 walk, metres per second. Deliberately below the
 * server's `DEMO_MAX_SPEED_MPS` (§18) so a frame-by-frame walk never implies a
 * rejected `spoof-speed` fix, and fast enough for a ~3.5 s stage beat.
 */
export const DEMO_WALK_SPEED_MPS = 4.5;
/** Where the walk ends: this far from the destination centre, inside the 50 m geofence. */
export const DEMO_WALK_ARRIVAL_RADIUS_M = 36;
/**
 * A walk from further out first hops to this radius through `demo.setLocation`
 * (which resets the server's spoof baseline) — just outside the geofence, so
 * the hop itself never counts as an arrival.
 */
export const DEMO_WALK_APPROACH_RADIUS_M = 52;
/** Longest frame the walk integrates, so a backgrounded tab never jumps. */
export const DEMO_WALK_MAX_FRAME_MS = 250;
/** The walk counts as arrived within this distance of the arrival point, in metres. */
export const DEMO_WALK_DONE_M = 0.5;
/**
 * After arriving the walker stays at the door and keeps re-emitting an idle
 * fix (1 Hz) for this long, so the throttled `presence.update` cadence (at most
 * `PRESENCE_SEND_DWELL_MS` for a still fix) carries the arrival to the server,
 * which opens the visit and its dwell. The position never changes in this
 * phase, so it can never imply a `spoof-speed` fix.
 */
export const DEMO_WALK_HOLD_MS = 18_000;
/** Idle fix cadence while holding at the door, in milliseconds. */
export const DEMO_WALK_HOLD_FIX_MS = 1_000;

/** The subset of `demo.get` this source needs. */
export interface DemoLocationState {
  on: boolean;
  lat: number | null;
  lng: number | null;
  available?: boolean;
}

export interface DemoLocationSourceOptions {
  onFix: (fix: GeoFix) => void;
  onPermission: (permission: GeoPermission) => void;
  /** Refetch `demo.get` after the server rejects a spoofed fix. */
  readDemo: () => Promise<DemoLocationState | null>;
  /** Injectable clock for `at`; never `Date.now()` in tests. */
  now?: () => number;
}

/** The demo position a `demo.get` row describes, or null when it is off. */
export function demoPointOf(state: DemoLocationState | null): LatLng | null {
  if (state === null || !state.on) return null;
  if (state.available === false) return null;
  if (state.lat === null || state.lng === null) return null;
  return { lat: state.lat, lng: state.lng };
}

/**
 * The point `speedMps × dtMs / 1000` metres from `from` toward `target`, never
 * past it. The speed is clamped to `DEMO_MAX_SPEED_MPS` (§18), so no single
 * step can imply a spoofed fix the server would reject.
 */
export function walkStep(
  from: LatLng,
  target: LatLng,
  dtMs: number,
  speedMps = DEMO_WALK_SPEED_MPS,
): LatLng {
  if (dtMs <= 0) return from;
  const distanceM = haversineM(from, target);
  if (distanceM === 0) return from;
  const speed = Math.min(Math.max(speedMps, 0), DEMO_MAX_SPEED_MPS);
  const stepM = Math.min(distanceM, (speed * dtMs) / 1_000);
  return destination(from, bearingDeg(from, target), stepM);
}

/** What 模擬走到店門口 has to do for a given origin. */
export interface DemoWalkPlan {
  /** Where the walk ends: `DEMO_WALK_ARRIVAL_RADIUS_M` from the destination. */
  arrival: LatLng;
  /** Point for `demo.setLocation` first (outside the geofence), or null. */
  approach: LatLng | null;
  /** Straight-line metres the walk covers (0 when already at the door). */
  walkM: number;
}

/**
 * Plans the simulated walk to `target`'s door from `from`.
 *
 * - within {@link DEMO_WALK_ARRIVAL_RADIUS_M} of the door: stay put and just
 *   re-emit the fix (idempotent);
 * - within {@link DEMO_WALK_APPROACH_RADIUS_M}: walk straight to the arrival
 *   point (a `spoofed` fix there is inside the geofence but slow enough);
 * - further out: hop to the approach ring with `demo.setLocation` (the server
 *   resets its spoof baseline there, so no `spoof-speed`), then walk in.
 */
export function planDemoWalk(from: LatLng, target: LatLng): DemoWalkPlan {
  const distanceM = haversineM(from, target);
  if (distanceM <= DEMO_WALK_ARRIVAL_RADIUS_M) {
    return { arrival: from, approach: null, walkM: 0 };
  }
  // The arrival point sits on the line back toward the walker.
  const backBearing = bearingDeg(target, from);
  const arrival = destination(target, backBearing, DEMO_WALK_ARRIVAL_RADIUS_M);
  if (distanceM <= DEMO_WALK_APPROACH_RADIUS_M) {
    return { arrival, approach: null, walkM: distanceM - DEMO_WALK_ARRIVAL_RADIUS_M };
  }
  return {
    arrival,
    approach: destination(target, backBearing, DEMO_WALK_APPROACH_RADIUS_M),
    walkM: DEMO_WALK_APPROACH_RADIUS_M - DEMO_WALK_ARRIVAL_RADIUS_M,
  };
}

export class DemoLocationSource {
  private readonly geo: GeolocationService;
  private readonly onFix: (fix: GeoFix) => void;
  private readonly readDemo: () => Promise<DemoLocationState | null>;
  private readonly now: () => number;
  private started = false;
  private demo: LatLng | null = null;

  constructor(opts: DemoLocationSourceOptions) {
    this.onFix = opts.onFix;
    this.readDemo = opts.readDemo;
    this.now = opts.now ?? (() => Date.now());
    this.geo = new GeolocationService({
      onFix: (fix) => {
        // A demo position wins over any late real fix until it is turned off.
        if (this.demo === null) this.onFix(fix);
      },
      onPermission: opts.onPermission,
    });
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    // Pause before starting so an already-on demo never opens a real watch.
    if (this.demo !== null) this.geo.pause();
    this.geo.start();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.geo.stop();
  }

  /** Switches between real GPS and the named demo position. */
  setDemo(state: DemoLocationState | null): void {
    const point = demoPointOf(state);
    if (point === null) {
      const wasDemo = this.demo !== null;
      this.demo = null;
      if (this.started) this.geo.resume();
      if (wasDemo) this.geo.locate();
      return;
    }
    this.demo = point;
    this.geo.pause();
    this.emitDemoFix();
  }

  /** Requests a one-off real fix (the locate button when there is none yet). */
  locate(): void {
    if (this.demo === null) this.geo.locate();
  }

  /** Advances the demo position by `dtMs` of joystick movement. */
  move(knob: JoystickKnob, dtMs: number): LatLng | null {
    if (this.demo === null) return null;
    this.demo = joystickStep(this.demo, knob, dtMs);
    this.emitDemoFix();
    return this.demo;
  }

  /**
   * Walks the demo position toward `target` for `dtMs` (模擬走到店門口) and
   * emits the spoofed fix. `dtMs = 0` re-emits the current point, which makes
   * an already-arrived tap idempotent.
   */
  stepToward(target: LatLng, dtMs: number, speedMps = DEMO_WALK_SPEED_MPS): LatLng | null {
    if (this.demo === null) return null;
    this.demo = walkStep(this.demo, target, dtMs, speedMps);
    this.emitDemoFix();
    return this.demo;
  }

  /**
   * After a rejected spoofed fix, take the server's word: `spoof-speed` resets
   * to the stored demo position, `spoof-off`/`mock-world-off` fall back to GPS.
   */
  async recover(): Promise<void> {
    const state = await this.readDemo();
    this.setDemo(state);
  }

  private emitDemoFix(): void {
    if (this.demo === null) return;
    this.onFix({
      lat: this.demo.lat,
      lng: this.demo.lng,
      accuracy: DEMO_FIX_ACCURACY_M,
      heading: null,
      speed: null,
      at: this.now(),
      spoofed: true,
    });
  }
}
