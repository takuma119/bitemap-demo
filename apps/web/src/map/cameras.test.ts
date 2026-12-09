import { describe, expect, it } from 'vitest';

import {
  CAMERA_PRESETS,
  STREET_ZOOM_IN,
  STREET_ZOOM_OUT,
  ZOOM_2D_ENTER,
  ZOOM_3D_ENTER,
  cubicOut,
  pitchForBrowseZoom,
} from './cameras';

const STREET_PITCH = CAMERA_PRESETS.street.pitch;
const BROWSE_PITCH = CAMERA_PRESETS.browse.pitch;

describe('zoom tier thresholds', () => {
  it('orders the tiers 2D < 3D < street-out < street-in', () => {
    expect(ZOOM_2D_ENTER).toBe(16.6);
    expect(ZOOM_3D_ENTER).toBe(16.9);
    expect(ZOOM_2D_ENTER).toBeLessThan(ZOOM_3D_ENTER);
    expect(ZOOM_3D_ENTER).toBeLessThan(STREET_ZOOM_OUT);
    expect(STREET_ZOOM_OUT).toBeLessThan(STREET_ZOOM_IN);
  });
});

describe('pitchForBrowseZoom street tier', () => {
  it.each([
    ['just past the threshold from the diorama pitch', STREET_ZOOM_IN + 0.1, BROWSE_PITCH],
    ['well past the threshold from flat', 20.5, 0],
    ['past the threshold from just below street pitch', 19.6, STREET_PITCH - 1],
  ])('eases to the street pitch: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBe(STREET_PITCH);
  });

  it.each([
    ['exactly at the in-threshold', STREET_ZOOM_IN, BROWSE_PITCH],
    ['exactly at the in-threshold from flat', STREET_ZOOM_IN, 0],
    ['already at the street pitch', 19.6, STREET_PITCH],
    ['above the street pitch', 20, STREET_PITCH + 5],
  ])('leaves the pitch alone: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBeNull();
  });
});

describe('pitchForBrowseZoom 2D tier', () => {
  it.each([
    ['just below the 2D threshold from the diorama pitch', ZOOM_2D_ENTER - 0.1, BROWSE_PITCH],
    ['well below the 2D threshold from the street pitch', 14.8, STREET_PITCH],
    ['far out from a slight tilt', 12, 1],
    ['below the threshold from just above the flat tolerance', ZOOM_2D_ENTER - 0.01, 0.6],
  ])('flattens to pitch 0: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBe(0);
  });

  it.each([
    ['already flat', 15, 0],
    ['at the flat tolerance', 15, 0.5],
    ['exactly at the 2D threshold already at the diorama pitch', ZOOM_2D_ENTER, BROWSE_PITCH],
  ])('leaves the pitch alone: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBeNull();
  });

  it('at the 2D threshold from the street pitch settles to the diorama pitch, not flat', () => {
    expect(pitchForBrowseZoom(ZOOM_2D_ENTER, STREET_PITCH)).toBe(BROWSE_PITCH);
  });
});

describe('pitchForBrowseZoom 3D browse tier', () => {
  it.each([
    ['at the 3D threshold from flat', ZOOM_3D_ENTER, 0],
    ['in the band from flat', 17.5, 0],
    ['in the band from the street pitch', 18, STREET_PITCH],
    ['at the street-out threshold from the street pitch', STREET_ZOOM_OUT, STREET_PITCH],
    ['in the band from just outside the browse tolerance below', 17, BROWSE_PITCH - 1.1],
    ['in the band from just outside the browse tolerance above', 17, BROWSE_PITCH + 1.1],
  ])('eases back to the diorama pitch: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBe(BROWSE_PITCH);
  });

  it.each([
    ['already at the diorama pitch', 17.5, BROWSE_PITCH],
    ['at the upper tolerance edge', 17, BROWSE_PITCH + 1],
    ['at the lower tolerance edge', 17, BROWSE_PITCH - 1],
    ['just past the street-out threshold at the street pitch', STREET_ZOOM_OUT + 0.1, STREET_PITCH],
    [
      'just past the street-out threshold at the diorama pitch',
      STREET_ZOOM_OUT + 0.1,
      BROWSE_PITCH,
    ],
    ['just past the street-out threshold from flat', STREET_ZOOM_OUT + 0.1, 0],
  ])('leaves the pitch alone: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBeNull();
  });
});

describe('pitchForBrowseZoom hysteresis band', () => {
  const bandZoom = (ZOOM_2D_ENTER + ZOOM_3D_ENTER) / 2;

  it.each([
    ['flat stays flat', 0],
    ['within the flat tolerance stays', 0.4],
    ['the diorama pitch stays', BROWSE_PITCH],
    ['within tolerance above the diorama pitch stays', BROWSE_PITCH + 0.5],
    ['within tolerance below the diorama pitch stays', BROWSE_PITCH - 0.5],
  ])('%s in the hysteresis band', (_label, pitch) => {
    expect(pitchForBrowseZoom(bandZoom, pitch)).toBeNull();
  });

  it.each([
    ['street pitch settles to the diorama', STREET_PITCH],
    ['just above the diorama tolerance settles to the diorama', BROWSE_PITCH + 1.1],
  ])('%s inside the band', (_label, pitch) => {
    expect(pitchForBrowseZoom(bandZoom, pitch)).toBe(BROWSE_PITCH);
  });

  it('keeps the current tier across the band in both directions', () => {
    // Zooming out through the band from 3D never reaches flat...
    expect(pitchForBrowseZoom(bandZoom, BROWSE_PITCH)).toBeNull();
    expect(pitchForBrowseZoom(ZOOM_2D_ENTER - 0.1, BROWSE_PITCH)).toBe(0);
    // ...and zooming back in through the band from 2D never reaches 3D early.
    expect(pitchForBrowseZoom(bandZoom, 0)).toBeNull();
    expect(pitchForBrowseZoom(ZOOM_3D_ENTER, 0)).toBe(BROWSE_PITCH);
  });
});

describe('pitchForBrowseZoom invariants', () => {
  it('only ever returns a tier pitch, and the unconditional tiers always win', () => {
    const tierPitches = [0, BROWSE_PITCH, STREET_PITCH];
    for (let step = 0; step <= 80; step += 1) {
      const zoom = 12 + step * 0.1;
      for (const pitch of [0, 0.4, 25, BROWSE_PITCH, STREET_PITCH]) {
        const next = pitchForBrowseZoom(zoom, pitch);
        if (next !== null) expect(tierPitches).toContain(next);
        if (zoom > STREET_ZOOM_IN && pitch < STREET_PITCH) {
          expect(next).toBe(STREET_PITCH);
        }
        if (zoom < ZOOM_2D_ENTER && pitch > 0.5) {
          expect(next).toBe(0);
        }
        if (next !== null) expect(next).not.toBe(pitch);
      }
    }
  });
});

describe('cubicOut', () => {
  it.each([
    [0, 0],
    [1, 1],
    [0.5, 0.875],
    [0.25, 0.578125],
    [0.75, 0.984375],
  ])('cubicOut(%s) = %s', (t, expected) => {
    expect(cubicOut(t)).toBeCloseTo(expected);
  });

  it('is monotonic and stays within [0, 1] across the unit interval', () => {
    let previous = cubicOut(0);
    expect(previous).toBe(0);
    for (let step = 1; step <= 100; step += 1) {
      const value = cubicOut(step / 100);
      expect(value).toBeGreaterThan(previous);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
    expect(previous).toBe(1);
  });

  it('starts fast and lands soft: steep at 0, flat at 1', () => {
    const earlySlope = cubicOut(0.01) - cubicOut(0);
    const lateSlope = cubicOut(1) - cubicOut(0.99);
    expect(earlySlope).toBeGreaterThan(lateSlope * 10);
  });
});
