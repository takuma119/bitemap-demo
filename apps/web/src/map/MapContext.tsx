import { createContext, useContext } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

import type { GeoFix, GeoPermission } from './geolocation';
import type { MapStyleMode } from './styles';

/** The three automatic map presentations from `screens.md` §1. */
export type MapViewMode = 'home' | 'night' | 'away';

export interface MapPlace {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  open: boolean;
  closesAt: number | null;
  score: number;
  walkMin: number;
}

export interface MapTown {
  id: string;
  slug: string;
  name: string;
  short: string;
  centerLat: number;
  centerLng: number;
  radiusM: number;
}

/** Everything a map screen needs from the one shared map instance. */
export interface MapEngine {
  map: MapLibreMap | null;
  mapReady: boolean;
  mode: MapViewMode;
  styleMode: MapStyleMode;
  places: MapPlace[];
  town: MapTown | null;
  /** null until a fix or the places query resolves. */
  inTown: boolean | null;
  fix: GeoFix | null;
  permission: GeoPermission;
  /** Dev-only `?allPlaces=1`: render a pin for every place, no 40-label cap. */
  allPlaces: boolean;
  openCount: number;
  locate: () => void;
}

export const MapContext = createContext<MapEngine | null>(null);

/** Null outside the app shell (e.g. a screen rendered in isolation). */
export function useMapEngine(): MapEngine | null {
  return useContext(MapContext);
}
