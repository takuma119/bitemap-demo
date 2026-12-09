import type { LayerSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';

import { CAMERA_PRESETS } from './cameras';
import { BUILDING_HEIGHT_EXPRESSION, BUILDING_HEIGHT_FACTOR, buildMapStyle } from './styles';

function layers(style: ReturnType<typeof buildMapStyle>): LayerSpecification[] {
  return style.layers;
}

function buildingLayer(style: ReturnType<typeof buildMapStyle>): LayerSpecification {
  const layer = layers(style).find((entry) => entry.id === 'buildings');
  if (layer === undefined) throw new Error('the style has no buildings layer');
  return layer;
}

function paint(layer: LayerSpecification): Record<string, unknown> {
  return layer.paint ?? {};
}

describe('buildMapStyle', () => {
  it.each(['light', 'dark'] as const)('builds a valid %s style', (mode) => {
    const style = buildMapStyle(mode);

    expect(style.version).toBe(8);
    expect(style.sources?.openmaptiles).toMatchObject({ type: 'vector' });
    expect(layers(style).length).toBeGreaterThan(3);
    expect(JSON.parse(JSON.stringify(style))).toEqual(style);
  });

  it('draws no POI or transit layers', () => {
    for (const mode of ['light', 'dark'] as const) {
      const style = buildMapStyle(mode);
      for (const layer of layers(style)) {
        expect(layer.id).not.toMatch(/poi|transit/i);
        const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
        if (sourceLayer !== undefined) {
          expect(sourceLayer).not.toMatch(/^(poi|transit|aerodrome_label)$/);
        }
        expect(style.sprite).toBeUndefined();
      }
    }
  });

  it('builds extruded buildings at the toy height factor', () => {
    for (const mode of ['light', 'dark'] as const) {
      const layer = buildingLayer(buildMapStyle(mode));
      expect(layer.type).toBe('fill-extrusion');
      expect(paint(layer)['fill-extrusion-vertical-gradient']).toBe(true);

      const height = paint(layer)['fill-extrusion-height'];
      expect(JSON.stringify(height)).toContain(String(BUILDING_HEIGHT_FACTOR));
      expect(BUILDING_HEIGHT_FACTOR).toBe(0.6);
    }
  });

  it('flattens buildings to 0 at zoom 16.0 and reaches full toy height at zoom 16.8', () => {
    for (const mode of ['light', 'dark'] as const) {
      const layer = buildingLayer(buildMapStyle(mode));
      expect(paint(layer)['fill-extrusion-height']).toEqual([
        'interpolate',
        ['linear'],
        ['zoom'],
        16.0,
        0,
        16.8,
        BUILDING_HEIGHT_EXPRESSION,
      ]);
    }
  });

  it('uses the design palette', () => {
    const light = buildMapStyle('light');
    const dark = buildMapStyle('dark');
    const background = (style: ReturnType<typeof buildMapStyle>) => {
      const layer = layers(style).find((entry) => entry.id === 'background');
      return layer === undefined ? undefined : paint(layer)['background-color'];
    };

    expect(background(light)).toBe('#FAF0CE');
    expect(background(dark)).toBe('#0D191F');
  });

  it('colours buildings with a deterministic five-colour match', () => {
    const lightColors = ['#B6D49F', '#B4D0D6', '#F0CB74', '#ECA87E', '#EAD9BC'];
    const darkColors = ['#172E2C', '#1A2536', '#26232D', '#1C2B27', '#1F2B34'];

    for (const [mode, colors] of [
      ['light', lightColors],
      ['dark', darkColors],
    ] as const) {
      const layer = buildingLayer(buildMapStyle(mode));
      const color = paint(layer)['fill-extrusion-color'];
      const serialized = JSON.stringify(color);

      expect(Array.isArray(color)).toBe(true);
      expect((color as unknown[])[0]).toBe('match');
      for (const hex of colors) {
        expect(serialized).toContain(hex);
      }
      expect(paint(layer)['fill-extrusion-opacity']).toBe(0.96);
    }
  });

  it('includes block lots and prototype road layers', () => {
    for (const mode of ['light', 'dark'] as const) {
      const ids = layers(buildMapStyle(mode)).map((entry) => entry.id);

      expect(ids).toContain('block-lots');
      expect(ids).toContain('road-casing');
      expect(ids).toContain('roads');
      expect(ids).toContain('road-accent');
      expect(ids).toContain('service-roads-casing');
      expect(ids).toContain('service-roads');
      expect(ids).toContain('park-lots');
    }
  });

  it('keeps zero POI or transit layers and no sprite', () => {
    for (const mode of ['light', 'dark'] as const) {
      const style = buildMapStyle(mode);

      expect(style.sprite).toBeUndefined();
      for (const layer of layers(style)) {
        expect(layer.id).not.toMatch(/poi|transit/i);
        const sourceLayer = (layer as { 'source-layer'?: string })['source-layer'];
        if (sourceLayer !== undefined) {
          expect(sourceLayer).not.toMatch(/^(poi|transit|aerodrome_label)$/);
        }
      }
    }
  });
});

describe('camera presets', () => {
  it('matches design.md §7 exactly', () => {
    expect(CAMERA_PRESETS).toEqual({
      browse: { zoom: 18.2, pitch: 50, bearing: 0 },
      street: { zoom: 19.6, pitch: 72, bearing: 0 },
      nav: {
        zoom: 19.2,
        pitch: 65,
        bearing: 0,
        padding: { top: 260, bottom: 0, left: 0, right: 0 },
      },
      away: { zoom: 14.8, pitch: 35, bearing: 0 },
    });
  });
});
