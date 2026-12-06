import type { LayerSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';

import { CAMERA_PRESETS } from './cameras';
import { BUILDING_HEIGHT_FACTOR, buildMapStyle } from './styles';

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

  it('uses the design palette', () => {
    const light = buildMapStyle('light');
    const dark = buildMapStyle('dark');
    const background = (style: ReturnType<typeof buildMapStyle>) => {
      const layer = layers(style).find((entry) => entry.id === 'background');
      return layer === undefined ? undefined : paint(layer)['background-color'];
    };

    expect(background(light)).toBe('#F2ECE2');
    expect(background(dark)).toBe('#192125');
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
