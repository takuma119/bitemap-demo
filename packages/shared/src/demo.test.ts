/**
 * WP2.8 demo joystick acceptance tests (`rules.md` §18). The movement is
 * checked against `haversineM` as an oracle, never against hand-computed
 * coordinates.
 */
import { describe, expect, it } from 'vitest';

import {
  DEMO_JOYSTICK_DEADZONE,
  DEMO_JOYSTICK_RIM,
  DEMO_JOYSTICK_RIM_SPEED_MPS,
  DEMO_MAX_SPEED_MPS,
  DEMO_WALK_SPEED_MPS,
  DWELL_MS,
} from './constants';
import { dwellMsFor, impliedSpeedMps, joystickSpeedMps, joystickStep } from './demo';
import type { JoystickKnob } from './demo';
import { haversineM } from './geo';
import type { LatLng } from './geo';
import { mulberry32 } from './ids';

const HERE: LatLng = { lat: 24.957113, lng: 121.242553 };

const DIRECTIONS: Array<{ name: string; knob: JoystickKnob }> = [
  { name: 'east', knob: { x: 1, y: 0 } },
  { name: 'west', knob: { x: -1, y: 0 } },
  { name: 'north', knob: { x: 0, y: 1 } },
  { name: 'south', knob: { x: 0, y: -1 } },
  { name: 'north-east', knob: { x: 1, y: 1 } },
  { name: 'north-west', knob: { x: -1, y: 1 } },
  { name: 'south-east', knob: { x: 1, y: -1 } },
  { name: 'south-west', knob: { x: -1, y: -1 } },
];

describe('joystickSpeedMps', () => {
  it('is idle inside the deadzone and walks at its edge', () => {
    expect(joystickSpeedMps({ x: DEMO_JOYSTICK_DEADZONE - 0.001, y: 0 })).toBe(0);
    expect(joystickSpeedMps({ x: 0, y: 0 })).toBe(0);
    expect(joystickSpeedMps({ x: DEMO_JOYSTICK_DEADZONE, y: 0 })).toBe(DEMO_WALK_SPEED_MPS);
  });

  it('walks just inside the rim and runs at the rim speed', () => {
    expect(joystickSpeedMps({ x: DEMO_JOYSTICK_RIM - 0.001, y: 0 })).toBe(DEMO_WALK_SPEED_MPS);
    expect(joystickSpeedMps({ x: DEMO_JOYSTICK_RIM, y: 0 })).toBe(DEMO_JOYSTICK_RIM_SPEED_MPS);
    // Magnitude 1.7 is clamped to the unit circle: still the rim speed.
    expect(joystickSpeedMps({ x: 1.2, y: 1.2 })).toBe(DEMO_JOYSTICK_RIM_SPEED_MPS);
  });

  it('gives the rim speed in every direction', () => {
    for (const { knob } of DIRECTIONS) {
      expect(joystickSpeedMps(knob)).toBe(DEMO_JOYSTICK_RIM_SPEED_MPS);
    }
  });
});

describe('joystickStep', () => {
  it('moves the distance the speed and elapsed time imply', () => {
    const dtMs = 1_000;
    for (const { knob } of DIRECTIONS) {
      const next = joystickStep(HERE, knob, dtMs);
      const expectedM = (joystickSpeedMps(knob) * dtMs) / 1_000;
      const actualM = haversineM(HERE, next);
      expect(actualM).toBeGreaterThan(expectedM * 0.995);
      expect(actualM).toBeLessThan(expectedM * 1.005);
    }
  });

  it('moves east and west along longitude only', () => {
    const east = joystickStep(HERE, { x: 1, y: 0 }, 1_000);
    expect(east.lng).toBeGreaterThan(HERE.lng);
    expect(Math.abs(east.lat - HERE.lat)).toBeLessThan(1e-7);

    const west = joystickStep(HERE, { x: -1, y: 0 }, 1_000);
    expect(west.lng).toBeLessThan(HERE.lng);
    expect(Math.abs(west.lat - HERE.lat)).toBeLessThan(1e-7);
  });

  it('moves north and south along latitude only', () => {
    const north = joystickStep(HERE, { x: 0, y: 1 }, 1_000);
    expect(north.lat).toBeGreaterThan(HERE.lat);
    expect(Math.abs(north.lng - HERE.lng)).toBeLessThan(1e-7);

    const south = joystickStep(HERE, { x: 0, y: -1 }, 1_000);
    expect(south.lat).toBeLessThan(HERE.lat);
    expect(Math.abs(south.lng - HERE.lng)).toBeLessThan(1e-7);
  });

  it('moves both axes for a diagonal knob', () => {
    const northEast = joystickStep(HERE, { x: 1, y: 1 }, 1_000);
    expect(northEast.lat).toBeGreaterThan(HERE.lat);
    expect(northEast.lng).toBeGreaterThan(HERE.lng);
  });

  it('does not move for a non-positive time step', () => {
    expect(joystickStep(HERE, { x: 1, y: 0 }, 0)).toEqual(HERE);
    expect(joystickStep(HERE, { x: 1, y: 0 }, -100)).toEqual(HERE);
  });

  it('does not move for a neutral knob', () => {
    expect(joystickStep(HERE, { x: 0, y: 0 }, 1_000)).toEqual(HERE);
  });
});

describe('impliedSpeedMps', () => {
  it('is the haversine distance over the elapsed time', () => {
    const rng = mulberry32(0x73706565);
    for (let i = 0; i < 200; i += 1) {
      const prev = {
        lat: 24 + rng() * 2,
        lng: 121 + rng() * 2,
        at: Math.floor(rng() * 1_000_000_000),
      };
      const dtMs = 1 + Math.floor(rng() * 60_000);
      const next = {
        lat: 24 + rng() * 2,
        lng: 121 + rng() * 2,
        at: prev.at + dtMs,
      };
      const expected = haversineM(prev, next) / (dtMs / 1_000);
      expect(impliedSpeedMps(prev, next)).toBeCloseTo(expected, 9);
    }
  });

  it('treats a non-positive time step as untrustworthy unless the points agree', () => {
    const point = { lat: 24.957, lng: 121.242, at: 1_000 };
    expect(impliedSpeedMps(point, { ...point })).toBe(0);
    expect(impliedSpeedMps(point, { lat: point.lat + 0.001, lng: point.lng, at: point.at })).toBe(
      Number.POSITIVE_INFINITY,
    );
  });
});

describe('joystick walk property', () => {
  it('never implies more than the rim speed between consecutive sends', () => {
    const runs = 20;
    const durationMs = 10 * 60 * 1_000;
    for (let run = 0; run < runs; run += 1) {
      const rng = mulberry32((0x77616c6b + run) >>> 0);
      let pos: LatLng = HERE;
      let t = 0;
      let lastSendAt = 0;
      let lastSendPos: LatLng = pos;
      let sends = 0;

      while (t < durationMs) {
        const dtMs = 8 + Math.floor(rng() * 113);
        // Knobs anywhere in [-1.7, 1.7]²: ticks inside the deadzone, walking
        // vertically or horizontally fine, rim pushes and releases.
        const knob: JoystickKnob = { x: (rng() * 2 - 1) * 1.7, y: (rng() * 2 - 1) * 1.7 };
        pos = joystickStep(pos, knob, dtMs);
        t += dtMs;

        if (t - lastSendAt >= 5_000) {
          const speed = impliedSpeedMps({ ...lastSendPos, at: lastSendAt }, { ...pos, at: t });
          expect(speed).toBeLessThanOrEqual(DEMO_JOYSTICK_RIM_SPEED_MPS * 1.005);
          expect(speed).toBeLessThan(DEMO_MAX_SPEED_MPS);
          lastSendAt = t;
          lastSendPos = pos;
          sends += 1;
        }
      }

      expect(sends).toBeGreaterThan(1);
    }
  });
});

describe('dwellMsFor', () => {
  it('scales the dwell timer with the demo clock speed', () => {
    expect(dwellMsFor(1)).toBe(DWELL_MS);
    expect(dwellMsFor(16)).toBe(DWELL_MS / 16);
  });
});
