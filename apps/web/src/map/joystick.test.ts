import { describe, expect, it } from 'vitest';

import { knobFromPointer } from './joystick-vector';

const RADIUS = 48;

describe('knobFromPointer', () => {
  it('is the zero vector at the centre', () => {
    expect(knobFromPointer(0, 0, RADIUS)).toEqual({ x: 0, y: 0 });
  });

  it('reaches magnitude 1 at the rim', () => {
    const east = knobFromPointer(RADIUS, 0, RADIUS);
    expect(east.x).toBeCloseTo(1);
    expect(east.y).toBeCloseTo(0);
    expect(Math.hypot(east.x, east.y)).toBeCloseTo(1);
  });

  it('clamps beyond the rim', () => {
    const knob = knobFromPointer(RADIUS * 4, RADIUS * 3, RADIUS);
    expect(Math.hypot(knob.x, knob.y)).toBeCloseTo(1);
    expect(knob.x).toBeCloseTo(0.8);
    expect(knob.y).toBeCloseTo(-0.6);
  });

  it('maps up on screen to north (+y)', () => {
    const up = knobFromPointer(0, -RADIUS, RADIUS);
    expect(up.x).toBeCloseTo(0);
    expect(up.y).toBeCloseTo(1);
    const down = knobFromPointer(0, RADIUS, RADIUS);
    expect(down.y).toBeCloseTo(-1);
  });
});
