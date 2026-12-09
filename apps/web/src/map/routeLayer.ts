/**
 * MapLibre GeoJSON source + line layer for the active walking route
 * (`screens.md` map-nav). Added while `MapNavScreen` is mounted and removed on
 * unmount (including 結束).
 */
import type { LatLng } from '@bitemap/shared';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';

export const NAV_ROUTE_SOURCE_ID = 'bm-nav-route-src';
export const NAV_ROUTE_CASING_LAYER_ID = 'bm-nav-route-casing';
export const NAV_ROUTE_LAYER_ID = 'bm-nav-route-line';

function readToken(name: string): string {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function routeGeoJson(coords: readonly LatLng[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'LineString' as const,
      coordinates: coords.map((point) => [point.lng, point.lat]),
    },
  };
}

/** Adds or updates the route line on `map`. Safe to call after `style.load`. */
export function upsertRouteLayer(
  map: MapLibreMap,
  coords: readonly LatLng[],
  fallback: boolean,
): void {
  if (coords.length < 2) return;
  if (!map.isStyleLoaded()) return;
  const data = routeGeoJson(coords);
  const existing = map.getSource<GeoJSONSource>(NAV_ROUTE_SOURCE_ID);
  if (existing !== undefined) {
    existing.setData(data);
    if (map.getLayer(NAV_ROUTE_LAYER_ID) !== undefined) {
      map.setPaintProperty(NAV_ROUTE_LAYER_ID, 'line-dasharray', fallback ? [2, 2] : undefined);
    }
    return;
  }

  const lineColor = readToken('--c-coral-hi') || 'currentColor';
  const casingColor = readToken('--c-bg') || 'currentColor';

  map.addSource(NAV_ROUTE_SOURCE_ID, {
    type: 'geojson',
    data,
  });

  map.addLayer({
    id: NAV_ROUTE_CASING_LAYER_ID,
    type: 'line',
    source: NAV_ROUTE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': casingColor,
      'line-width': 9,
      'line-opacity': 0.85,
    },
  });

  map.addLayer({
    id: NAV_ROUTE_LAYER_ID,
    type: 'line',
    source: NAV_ROUTE_SOURCE_ID,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': lineColor,
      'line-width': 5,
      ...(fallback ? { 'line-dasharray': [2, 2] } : {}),
    },
  });
}

/** Removes the route layers and source from `map` if present. */
export function removeRouteLayer(map: MapLibreMap): void {
  try {
    if (map.getStyle() === undefined) return;
    if (map.getLayer(NAV_ROUTE_LAYER_ID) !== undefined) {
      map.removeLayer(NAV_ROUTE_LAYER_ID);
    }
    if (map.getLayer(NAV_ROUTE_CASING_LAYER_ID) !== undefined) {
      map.removeLayer(NAV_ROUTE_CASING_LAYER_ID);
    }
    if (map.getSource(NAV_ROUTE_SOURCE_ID) !== undefined) {
      map.removeSource(NAV_ROUTE_SOURCE_ID);
    }
  } catch {
    // Style already torn down (map removed); nothing left to clean up.
  }
}
