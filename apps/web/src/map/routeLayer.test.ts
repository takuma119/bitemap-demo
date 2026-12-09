import type { LatLng } from '@bitemap/shared';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';

import {
  NAV_ROUTE_LAYER_ID,
  NAV_ROUTE_SOURCE_ID,
  removeRouteLayer,
  upsertRouteLayer,
} from './routeLayer';

const COORDS_A: LatLng[] = [
  { lat: 24.957, lng: 121.24 },
  { lat: 24.959, lng: 121.242 },
];
const COORDS_B: LatLng[] = [
  { lat: 24.96, lng: 121.241 },
  { lat: 24.961, lng: 121.243 },
];

interface AddedLayer {
  id?: string;
  paint?: Record<string, unknown>;
}

/** Minimal MapLibre stand-in recording sources, layers, and paint updates. */
class FakeMap {
  styleLoaded = true;
  tornDown = false;
  sources = new Map<string, { setData: (data: unknown) => void }>();
  layers = new Map<string, AddedLayer>();
  paintCalls: Array<[string, string, unknown]> = [];
  dataUpdates: unknown[] = [];

  isStyleLoaded(): boolean {
    return this.styleLoaded;
  }

  getStyle(): object | undefined {
    return this.tornDown ? undefined : {};
  }

  getSource<T>(id: string): T | undefined {
    return this.sources.get(id) as T | undefined;
  }

  addSource(id: string): void {
    const updates = this.dataUpdates;
    this.sources.set(id, {
      setData: (data: unknown) => {
        updates.push(data);
      },
    });
  }

  addLayer(layer: AddedLayer): void {
    if (layer.id !== undefined) this.layers.set(layer.id, layer);
  }

  getLayer(id: string): AddedLayer | undefined {
    return this.layers.get(id);
  }

  setPaintProperty(layerId: string, name: string, value: unknown): void {
    this.paintCalls.push([layerId, name, value]);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  asMap(): MapLibreMap {
    return this as unknown as MapLibreMap;
  }
}

describe('upsertRouteLayer', () => {
  it('does not throw and adds nothing while the style is not loaded', () => {
    const map = new FakeMap();
    map.styleLoaded = false;

    expect(() => upsertRouteLayer(map.asMap(), COORDS_A, false)).not.toThrow();
    expect(map.sources.size).toBe(0);
    expect(map.layers.size).toBe(0);
  });

  it('creates the route layer with a dasharray for a fallback route', () => {
    const map = new FakeMap();

    upsertRouteLayer(map.asMap(), COORDS_A, true);

    expect(map.getSource(NAV_ROUTE_SOURCE_ID)).toBeDefined();
    expect(map.layers.get(NAV_ROUTE_LAYER_ID)?.paint?.['line-dasharray']).toEqual([2, 2]);
  });

  it('updates data and line-dasharray when fallback changes on an existing route', () => {
    const map = new FakeMap();
    upsertRouteLayer(map.asMap(), COORDS_A, true);

    // Fallback (dashed) -> real route (solid): dasharray cleared.
    upsertRouteLayer(map.asMap(), COORDS_B, false);
    expect(map.dataUpdates).toHaveLength(1);
    expect(map.dataUpdates[0]).toEqual({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [
          [121.241, 24.96],
          [121.243, 24.961],
        ],
      },
    });
    expect(map.paintCalls).toContainEqual([NAV_ROUTE_LAYER_ID, 'line-dasharray', undefined]);

    // Solid -> fallback (dashed): dasharray restored.
    upsertRouteLayer(map.asMap(), COORDS_A, true);
    expect(map.paintCalls).toContainEqual([NAV_ROUTE_LAYER_ID, 'line-dasharray', [2, 2]]);
  });
});

describe('removeRouteLayer', () => {
  it('removes the route layer and source when the style is present', () => {
    const map = new FakeMap();
    upsertRouteLayer(map.asMap(), COORDS_A, false);

    removeRouteLayer(map.asMap());

    expect(map.layers.size).toBe(0);
    expect(map.sources.size).toBe(0);
  });

  it('does not throw after the style was torn down', () => {
    const map = new FakeMap();
    map.tornDown = true;

    expect(() => removeRouteLayer(map.asMap())).not.toThrow();
  });
});
