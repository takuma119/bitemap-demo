/**
 * Camera presets from `design.md` §7. Browse maps keep bearing 0 (rotation
 * off) while allowing manual 2D/3D pitch gestures; only navigation follows
 * a heading. Zooming in past `ZOOM_3D_ENTER` / `STREET_ZOOM_IN` eases into
 * 3D, while zooming out never auto-flattens to 2D.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

/** 校門口, the fallback centre when there is no geolocation fix. */
export const DEFAULT_MAP_CENTER = { lat: 24.9572279, lng: 121.2404276 } as const;

export interface CameraPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface CameraPreset {
  zoom: number;
  pitch: number;
  bearing: number;
  padding?: CameraPadding;
}

export const CAMERA_PRESETS = {
  browse: { zoom: 18.2, pitch: 50, bearing: 0 },
  street: { zoom: 19.6, pitch: 72, bearing: 0 },
  nav: {
    zoom: 19.2,
    pitch: 65,
    bearing: 0,
    padding: { top: 260, bottom: 0, left: 0, right: 0 },
  },
  away: { zoom: 14.8, pitch: 35, bearing: 0 },
} as const satisfies Record<string, CameraPreset>;

export type CameraPresetName = keyof typeof CAMERA_PRESETS;

/**
 * 隱私區域：家 (`screens.md` §7): at this flat zoom a 300 m radius draws about
 * 148 px, so the circle fits the 394 px phone viewport above the bottom card.
 */
export const HOME_ZONE_ZOOM = 15.1;

/** Zooming past this on a browse map eases into the street camera. */
export const STREET_ZOOM_IN = 19;
/** Zooming back below this returns to the diorama pitch. */
export const STREET_ZOOM_OUT = 18.8;
/**
 * Zooming to or past this on a browse map restores the diorama 3D pitch (50).
 * There is deliberately no 2D zoom threshold: zooming out below this never
 * auto-flattens to 2D, so the user's chosen angle is preserved.
 */
export const ZOOM_3D_ENTER = 16.9;

/** Pitches at or below this snap flat to 2D when a manual pitch gesture ends. */
export const FLAT_PITCH_SNAP_DEG = 8;

/**
 * Returns `0` when `pitch` is in the flat-snap band `(0, FLAT_PITCH_SNAP_DEG]`,
 * else `null` (leave the pitch alone). Already-flat `0` returns `null`.
 */
export function snapPitchToFlat(pitch: number): number | null {
  return pitch > 0 && pitch <= FLAT_PITCH_SNAP_DEG ? 0 : null;
}

/** Cubic ease-out: fast start, soft landing, for pitch transitions. */
export function cubicOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

export interface CameraTarget {
  lat: number;
  lng: number;
}

export interface EaseOptions {
  durationMs?: number;
  /** Bearing override, e.g. navigation heading. */
  bearing?: number;
  /** Pitch override; preserves the user's manual pitch across preset eases. */
  pitch?: number;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function durationFor(requested: number): number {
  return prefersReducedMotion() ? 0 : requested;
}

/** Eases the map to a preset around `center`. */
export function easeToPreset(
  map: MapLibreMap,
  preset: CameraPreset,
  center: CameraTarget,
  opts: EaseOptions = {},
): void {
  map.easeTo({
    center: [center.lng, center.lat],
    zoom: preset.zoom,
    pitch: opts.pitch ?? preset.pitch,
    bearing: opts.bearing ?? preset.bearing,
    ...(preset.padding === undefined ? {} : { padding: preset.padding }),
    duration: durationFor(opts.durationMs ?? 650),
  });
}

/**
 * Browse-map zoom pitch behaviour: zooming in eases into 3D (diorama pitch
 * from `ZOOM_3D_ENTER`, street pitch past `STREET_ZOOM_IN`), while zooming
 * out never auto-flattens to 2D — whatever angle `<= browse.pitch` the user
 * has (50°, 30°, 0°, etc.) is preserved. Returns the pitch to ease to, or
 * null when the current pitch should stay untouched.
 */
export function pitchForBrowseZoom(zoom: number, currentPitch: number): number | null {
  if (zoom > STREET_ZOOM_IN && currentPitch < CAMERA_PRESETS.street.pitch) {
    return CAMERA_PRESETS.street.pitch;
  }
  if (
    zoom >= ZOOM_3D_ENTER &&
    zoom <= STREET_ZOOM_OUT &&
    Math.abs(currentPitch - CAMERA_PRESETS.browse.pitch) > 1
  ) {
    return CAMERA_PRESETS.browse.pitch;
  }
  if (
    zoom > STREET_ZOOM_OUT &&
    zoom <= STREET_ZOOM_IN &&
    currentPitch < CAMERA_PRESETS.browse.pitch - 1
  ) {
    return CAMERA_PRESETS.browse.pitch;
  }
  if (zoom < STREET_ZOOM_OUT && currentPitch > CAMERA_PRESETS.browse.pitch + 1) {
    return CAMERA_PRESETS.browse.pitch;
  }
  return null;
}
