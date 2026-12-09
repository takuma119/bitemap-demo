import { describe, expect, it } from 'vitest';

import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import type { GeoFix } from '../../map/geolocation';
import type { MapEngine, MapTown } from '../../map/MapContext';
import { browseOrigin } from './browse';

function fixAt(lat: number, lng: number): GeoFix {
  return { lat, lng, accuracy: 10, heading: null, speed: null, at: 0 };
}

const TOWN: MapTown = {
  id: 'town-1',
  slug: 'town-1',
  name: '中原',
  short: '中原',
  centerLat: 24.957,
  centerLng: 121.245,
  radiusM: 1500,
};

function engine(overrides: Partial<MapEngine>): MapEngine {
  return {
    map: null,
    mapReady: false,
    mode: 'home',
    styleMode: 'light',
    places: [],
    town: null,
    inTown: null,
    fix: null,
    permission: 'prompt',
    allPlaces: false,
    openCount: 0,
    locate: () => undefined,
    flyTo: () => undefined,
    selectedPlaceId: null,
    selectPlace: () => undefined,
    ...overrides,
  };
}

describe('browseOrigin', () => {
  it('prefers the settled fix over the raw fix and the town centre', () => {
    const settled = fixAt(25.01, 121.51);
    const raw = fixAt(25.02, 121.52);
    expect(browseOrigin(engine({ settledFix: settled, fix: raw, town: TOWN }))).toEqual({
      lat: 25.01,
      lng: 121.51,
    });
  });

  it('falls back to the raw fix while no settled fix exists yet', () => {
    const raw = fixAt(25.02, 121.52);
    expect(browseOrigin(engine({ settledFix: null, fix: raw, town: TOWN }))).toEqual({
      lat: raw.lat,
      lng: raw.lng,
    });
    expect(browseOrigin(engine({ fix: raw, town: TOWN }))).toEqual({
      lat: raw.lat,
      lng: raw.lng,
    });
  });

  it('falls back to the town centre, then the default centre', () => {
    expect(browseOrigin(engine({ town: TOWN }))).toEqual({
      lat: TOWN.centerLat,
      lng: TOWN.centerLng,
    });
    expect(browseOrigin(engine({}))).toEqual({ ...DEFAULT_MAP_CENTER });
    expect(browseOrigin(null)).toEqual({ ...DEFAULT_MAP_CENTER });
  });
});
