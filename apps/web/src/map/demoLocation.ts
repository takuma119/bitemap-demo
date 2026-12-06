/**
 * The single place that decides whether fixes come from the browser's GPS or
 * the 示範位置 (`rules.md` §18). Everything downstream (mode, marker, lists,
 * presence) consumes the same `onFix` path.
 */
import { DEMO_FIX_ACCURACY_M, joystickStep, type JoystickKnob, type LatLng } from '@bitemap/shared';

import { GeolocationService, type GeoFix, type GeoPermission } from './geolocation';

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
