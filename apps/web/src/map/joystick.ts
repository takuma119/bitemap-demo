/**
 * Joystick vector maths (`rules.md` §18). The knob's DOM offset is pixels down
 * from the base centre; the domain knob is `x` east, `y` north in [-1, 1].
 */
import type { JoystickKnob } from '@bitemap/shared';

export function knobFromPointer(offsetX: number, offsetY: number, radius: number): JoystickKnob {
  if (radius <= 0) return { x: 0, y: 0 };
  let x = offsetX / radius;
  // Screen y grows down, so inverting it makes "up" mean north.
  let y = -offsetY / radius;
  // Normalise -0 so the centre reads as the plain zero vector.
  if (x === 0) x = 0;
  if (y === 0) y = 0;
  const magnitude = Math.hypot(x, y);
  if (magnitude > 1) {
    x /= magnitude;
    y /= magnitude;
  }
  return { x, y };
}
