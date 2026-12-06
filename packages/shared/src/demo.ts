/**
 * Pure helpers for the demo location (`rules.md` §18). WP2.8 implements them;
 * the contracts below are what its tests are written against.
 */
import type { LatLng } from './geo';

/** A joystick knob position: `x` = east, `y` = north, each in [-1, 1]. */
export interface JoystickKnob {
  x: number;
  y: number;
}

/**
 * The walking speed a knob position implies, in metres per second.
 *
 * Idle (`|knob| < DEMO_JOYSTICK_DEADZONE`) → 0; at or past the rim
 * (`|knob| ≥ DEMO_JOYSTICK_RIM`) → `DEMO_JOYSTICK_RIM_SPEED_MPS`; anywhere
 * between → `DEMO_WALK_SPEED_MPS`. `|knob|` is the vector magnitude, clamped
 * to 1.
 */
export function joystickSpeedMps(knob: JoystickKnob): number {
  void knob;
  throw new Error('not implemented');
}

/**
 * The position after `dtMs` of joystick movement, in metres, moved from `pos`
 * along the knob's direction by `joystickSpeedMps(knob) × dtMs / 1000`, using
 * the great-circle distance of the shared `haversineM`. `dtMs ≤ 0` returns
 * `pos` unchanged. The offset is applied on the sphere (a destination point),
 * so a large `dtMs` still lands on the ground.
 */
export function joystickStep(pos: LatLng, knob: JoystickKnob, dtMs: number): LatLng {
  void pos;
  void knob;
  void dtMs;
  throw new Error('not implemented');
}

/**
 * The speed two consecutive spoofed fixes imply, in metres per second:
 * haversine metres between the points divided by the seconds between `at`s.
 * When `dt ≤ 0`, returns 0 if the points are equal and `Infinity` otherwise
 * (a fix that is not after its predecessor cannot be trusted). A caller
 * compares this against `DEMO_MAX_SPEED_MPS` (§18).
 */
export function impliedSpeedMps(
  prev: { lat: number; lng: number; at: number },
  next: { lat: number; lng: number; at: number },
): number {
  void prev;
  void next;
  throw new Error('not implemented');
}

/**
 * The dwell timer for a user on the given demo clock speed: `DWELL_MS / clockSpeed`
 * (180 s at ×1, 11.25 s at ×16). §18 says ×16 scales only this user's dwell
 * timer; other users' stays at 180 s.
 */
export function dwellMsFor(clockSpeed: 1 | 16): number {
  void clockSpeed;
  throw new Error('not implemented');
}
