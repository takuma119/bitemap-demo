import type { Map as MapLibreMap } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';

import {
  CAMERA_PRESETS,
  FLAT_PITCH_SNAP_DEG,
  STREET_ZOOM_IN,
  STREET_ZOOM_OUT,
  ZOOM_3D_ENTER,
  cubicOut,
  easeToPreset,
  pitchForBrowseZoom,
  snapPitchToFlat,
} from './cameras';

const CENTER = { lat: 24.9572279, lng: 121.2404276 };

function fakeMap() {
  const easeTo = vi.fn();
  const map = { easeTo } as unknown as MapLibreMap;
  return { easeTo, map };
}

describe('snapPitchToFlat', () => {
  it('snaps at or below the flat threshold', () => {
    expect(FLAT_PITCH_SNAP_DEG).toBe(8);
  });

  it.each([
    ['just above flat', 0.1],
    ['a slight tilt', 1],
    ['mid-band', 4],
    ['just inside the band', FLAT_PITCH_SNAP_DEG - 0.1],
    ['exactly at the threshold', FLAT_PITCH_SNAP_DEG],
  ])('returns 0 for %s (%s deg)', (_label, pitch) => {
    expect(snapPitchToFlat(pitch)).toBe(0);
  });

  it.each([
    ['already flat', 0],
    ['just past the threshold', FLAT_PITCH_SNAP_DEG + 0.1],
    ['the diorama pitch', CAMERA_PRESETS.browse.pitch],
    ['the street pitch', CAMERA_PRESETS.street.pitch],
    ['negative (never produced by MapLibre)', -1],
  ])('returns null for %s (%s deg)', (_label, pitch) => {
    expect(snapPitchToFlat(pitch)).toBeNull();
  });

  it('matches the (0, threshold] rule across a sweep', () => {
    for (let step = -20; step <= 180; step += 1) {
      const pitch = step / 2;
      const expected = pitch > 0 && pitch <= FLAT_PITCH_SNAP_DEG ? 0 : null;
      expect(snapPitchToFlat(pitch)).toBe(expected);
    }
  });
});

describe('easeToPreset pitch override', () => {
  it('uses the preset pitch by default', () => {
    const { easeTo, map } = fakeMap();
    easeToPreset(map, CAMERA_PRESETS.browse, CENTER);
    expect(easeTo).toHaveBeenCalledTimes(1);
    expect(easeTo.mock.calls[0]?.[0]).toMatchObject({ pitch: CAMERA_PRESETS.browse.pitch });
  });

  it.each([
    ['a manual 2D pitch of 0', 0],
    ['a slight tilt', 5],
    ['an intermediate pitch', 23.5],
    ['past the preset pitch', 80],
  ])('opts.pitch wins over the preset pitch: %s', (_label, pitch) => {
    const { easeTo, map } = fakeMap();
    easeToPreset(map, CAMERA_PRESETS.browse, CENTER, { pitch });
    expect(easeTo.mock.calls[0]?.[0]).toMatchObject({ pitch });
  });

  it('keeps the bearing override and preset padding alongside a pitch override', () => {
    const { easeTo, map } = fakeMap();
    easeToPreset(map, CAMERA_PRESETS.nav, CENTER, { pitch: 12, bearing: 90 });
    expect(easeTo.mock.calls[0]?.[0]).toMatchObject({
      pitch: 12,
      bearing: 90,
      padding: CAMERA_PRESETS.nav.padding,
    });
  });

  it('still centres on the target with an override', () => {
    const { easeTo, map } = fakeMap();
    easeToPreset(map, CAMERA_PRESETS.away, CENTER, { pitch: 0 });
    expect(easeTo.mock.calls[0]?.[0]).toMatchObject({
      center: [CENTER.lng, CENTER.lat],
      zoom: CAMERA_PRESETS.away.zoom,
      pitch: 0,
    });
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

describe('pitchForBrowseZoom', () => {
  const BROWSE_PITCH = CAMERA_PRESETS.browse.pitch;
  const STREET_PITCH = CAMERA_PRESETS.street.pitch;

  it('orders zoom thresholds monotonically', () => {
    expect(ZOOM_3D_ENTER).toBe(16.9);
    expect(STREET_ZOOM_OUT).toBe(18.8);
    expect(STREET_ZOOM_IN).toBe(19);
    expect(ZOOM_3D_ENTER).toBeLessThan(STREET_ZOOM_OUT);
    expect(STREET_ZOOM_OUT).toBeLessThan(STREET_ZOOM_IN);
  });

  it.each([
    ['past street zoom from flat 2D', STREET_ZOOM_IN + 0.1, 0],
    ['past street zoom from diorama 3D', STREET_ZOOM_IN + 0.1, BROWSE_PITCH],
  ])('eases to street pitch: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBe(STREET_PITCH);
  });

  it('leaves street pitch alone when already at street pitch past street zoom', () => {
    expect(pitchForBrowseZoom(STREET_ZOOM_IN + 0.2, STREET_PITCH)).toBeNull();
  });

  it.each([
    ['at 3D enter threshold from flat 2D', ZOOM_3D_ENTER, 0],
    ['in browse band from flat 2D', 18.0, 0],
    ['in browse band from shallow tilt', 18.0, 20],
    ['in browse band from street pitch', 18.0, STREET_PITCH],
    ['at street-out threshold from street pitch', STREET_ZOOM_OUT, STREET_PITCH],
    ['in street hysteresis band from flat 2D', 18.9, 0],
  ])('eases to diorama 3D pitch: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBe(BROWSE_PITCH);
  });

  it.each([
    ['already at diorama pitch in browse band', 17.5, BROWSE_PITCH],
    ['diorama pitch in street hysteresis band', 18.9, BROWSE_PITCH],
    ['street pitch in street hysteresis band', 18.9, STREET_PITCH],
  ])('leaves pitch alone in close tiers: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBeNull();
  });

  it.each([
    ['zoomed out in 3D diorama', 15.0, BROWSE_PITCH],
    ['just below 3D threshold in 3D', ZOOM_3D_ENTER - 0.1, BROWSE_PITCH],
    ['zoomed out at intermediate tilt', 14.5, 30],
    ['zoomed out in flat 2D', 14.5, 0],
  ])('never auto-flattens to 2D on zoom-out: %s', (_label, zoom, pitch) => {
    expect(pitchForBrowseZoom(zoom, pitch)).toBeNull();
  });

  it('still settles street pitch down to diorama pitch when zooming far out', () => {
    expect(pitchForBrowseZoom(15.0, STREET_PITCH)).toBe(BROWSE_PITCH);
  });
});
