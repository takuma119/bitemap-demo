import { createContext, useContext } from 'react';
import type { JoystickKnob, LatLng, PresenceSnapshotOutput } from '@bitemap/shared';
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
  /**
   * True when the place has an open table or a friend's meal today, the only
   * condition `screens.md` map-home allows for a stall bubble. No server field
   * supplies it yet (WP2.4/Phase 4), so no bubbles render today.
   */
  hasOpenTable?: boolean;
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
  /** Live compass/gyro heading in degrees [0, 360), falling back to GPS heading. */
  heading?: number | null;
  /** Debounced fix (`MAP_PLACES_FIX_DEBOUNCE_MS`); use for route & progress queries. */
  settledFix?: GeoFix | null;
  permission: GeoPermission;
  /** Dev-only `?allPlaces=1`: render a pin for every place, no 40-label cap. */
  allPlaces: boolean;
  openCount: number;
  locate: () => void;
  /** Ease the shared camera to a point, keeping the zoom unless given. */
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  /** The place whose label draws v5's selected look; null when none. */
  selectedPlaceId: string | null;
  /** Select a place (or clear with null); map-place's `?id=` is the contract. */
  selectPlace: (id: string | null) => void;
  /** 示範位置 state from `demo.get`; null until it resolves or when signed out. */
  demo?: {
    available: boolean;
    on: boolean;
    spotName: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
  /** Advance the spoofed position by joystick movement; returns the new point. */
  moveDemo?: (knob: JoystickKnob, dtMs: number) => LatLng | null;
  /**
   * 模擬走到店門口: walk the spoofed position toward `target` for `dtMs` at
   * `speedMps` (clamped under `DEMO_MAX_SPEED_MPS`); returns the new point.
   */
  stepDemoToward?: (target: LatLng, dtMs: number, speedMps?: number) => LatLng | null;
  /** Snap the spoofed position to a point (after `demo.setLocation`); null turns it off. */
  setDemoPoint?: (point: LatLng | null) => void;
  /**
   * `presence.snapshot` for the current view; shared by the overlays and the
   * 附近 N 人 pill. Null while signed out, on map-night or before the first
   * response.
   */
  presence?: PresenceSnapshotOutput | null;
}

export const MapContext = createContext<MapEngine | null>(null);

/** Null outside the app shell (e.g. a screen rendered in isolation). */
export function useMapEngine(): MapEngine | null {
  return useContext(MapContext);
}
