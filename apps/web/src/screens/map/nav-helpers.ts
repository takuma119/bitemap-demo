/**
 * Pure formatting and ETA-throttle helpers for `map-nav` (`rules.md` §10, §11.1).
 */
import {
  bearingDeg,
  haversineM,
  stepTextZh,
  type NavRouteOutput,
  type NavStep,
  type RouteProgress,
} from '@bitemap/shared';

export type ManeuverKind = 'left' | 'right' | 'straight' | 'uturn' | 'arrive';

/** MapLibre bounds as `[[minLng, minLat], [maxLng, maxLat]]`. */
export type LngLatBoundsTuple = [[number, number], [number, number]];

/** Minimum lng/lat span (~50 m) so `fitBounds` never zooms to a single pixel. */
export const NAV_ROUTE_MIN_SPAN_DEG = 0.0005;

/** A route point: `{lat, lng}` (the shape of `NavRouteOutput.coords`) or a GeoJSON `[lng, lat]` pair. */
export type NavRoutePoint =
  { readonly lat: number; readonly lng: number } | readonly [number, number];

function routePointLngLat(point: NavRoutePoint): readonly [number, number] {
  return 'lat' in point ? [point.lng, point.lat] : point;
}

/**
 * Bounds covering `origin`, `target` and every route point, for the Google
 * Maps-style `fitBounds` framing on navigation start. A near-zero span in
 * either axis is padded to `NAV_ROUTE_MIN_SPAN_DEG` around its centre.
 */
export function computeNavRouteBounds(
  origin: { readonly lat: number; readonly lng: number },
  target: { readonly lat: number; readonly lng: number },
  routeCoords?: readonly NavRoutePoint[] | null,
): LngLatBoundsTuple {
  let minLng = Math.min(origin.lng, target.lng);
  let maxLng = Math.max(origin.lng, target.lng);
  let minLat = Math.min(origin.lat, target.lat);
  let maxLat = Math.max(origin.lat, target.lat);
  for (const point of routeCoords ?? []) {
    const [lng, lat] = routePointLngLat(point);
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  if (maxLng - minLng < NAV_ROUTE_MIN_SPAN_DEG) {
    const centre = (minLng + maxLng) / 2;
    minLng = centre - NAV_ROUTE_MIN_SPAN_DEG / 2;
    maxLng = centre + NAV_ROUTE_MIN_SPAN_DEG / 2;
  }
  if (maxLat - minLat < NAV_ROUTE_MIN_SPAN_DEG) {
    const centre = (minLat + maxLat) / 2;
    minLat = centre - NAV_ROUTE_MIN_SPAN_DEG / 2;
    maxLat = centre + NAV_ROUTE_MIN_SPAN_DEG / 2;
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

/** Minimum distance (m) ahead of the origin before a route point sets the initial camera bearing. */
export const NAV_BEARING_MIN_AHEAD_M = 8;

/**
 * Bearing (0..360 deg) for the initial heading-up navigation camera:
 * looks toward the first route coordinate at least 8 m ahead of `origin`
 * (so the camera faces straight down the actual starting street rather than
 * straight-line through buildings), falling back to `origin -> target`.
 */
export function computeInitialNavBearing(
  origin: { readonly lat: number; readonly lng: number },
  target: { readonly lat: number; readonly lng: number },
  routeCoords?: readonly NavRoutePoint[] | null,
): number {
  for (const point of routeCoords ?? []) {
    const [lng, lat] = routePointLngLat(point);
    const candidate = { lat, lng };
    if (haversineM(origin, candidate) >= NAV_BEARING_MIN_AHEAD_M) {
      return bearingDeg(origin, candidate);
    }
  }
  return bearingDeg(origin, target);
}

export const ETA_SEND_MIN_INTERVAL_MS = 15_000;

const TAIPEI_HHMM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Formats an epoch timestamp as `HH:MM` in `Asia/Taipei`. */
export function formatTaipeiHHMM(epochMs: number): string {
  return TAIPEI_HHMM.format(new Date(epochMs));
}

/** Rounds a distance in metres to the nearest 10 m (`screens.md` map-nav). */
export function roundDistance10M(meters: number): number {
  return Math.max(0, Math.round(meters / 10) * 10);
}

/** Maps a route step to the five turn-card maneuver icons. */
export function maneuverKind(
  step: Pick<NavStep, 'maneuver' | 'modifier'> | undefined,
): ManeuverKind {
  if (step === undefined) return 'straight';
  if (step.maneuver === 'arrive') return 'arrive';
  switch (step.modifier) {
    case 'left':
    case 'sharp left':
    case 'slight left':
      return 'left';
    case 'right':
    case 'sharp right':
    case 'slight right':
      return 'right';
    case 'uturn':
      return 'uturn';
    default:
      return 'straight';
  }
}

export interface TurnCardView {
  kind: ManeuverKind;
  title: string;
  subtitle: string;
  distanceToNextM: number;
  remainingMin: number;
  remainingM: number;
  etaHHMM: string;
}

/**
 * Formats the turn card and sheet summary from `routeProgress` output.
 * Fallback routes show the straight-line 「往{place}方向走」 prompt.
 */
export function formatTurnCard(
  route: NavRouteOutput,
  progress: RouteProgress,
  placeName: string,
): TurnCardView {
  const step = route.steps[progress.nextStepIndex];
  const distanceToNextM = roundDistance10M(progress.distanceToNextM);
  const remainingM = roundDistance10M(progress.remainingM);
  const remainingMin = Math.max(0, Math.ceil(progress.remainingS / 60));
  const etaHHMM = formatTaipeiHHMM(progress.etaAt);

  let title: string;
  if (route.fallback) {
    const trimmed = placeName.trim();
    title = trimmed.length > 0 ? `往${trimmed}方向走` : '往目的地方向走';
  } else if (step !== undefined) {
    title = step.textZh || stepTextZh(step, placeName);
  } else {
    title = stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, placeName);
  }

  return {
    kind: route.fallback ? 'straight' : maneuverKind(step),
    title,
    subtitle: `再走 ${distanceToNextM} 公尺 · ${etaHHMM} 抵達`,
    distanceToNextM,
    remainingMin,
    remainingM,
    etaHHMM,
  };
}

export interface EtaThrottle {
  /** Report the latest remaining minutes at `now` (ms). Sends if allowed. */
  report(minutes: number, now: number): boolean;
  /** Send `null` to clear the ETA (used on 結束, never on arrival). */
  clear(): void;
}

/**
 * Throttles `meals.setEta` calls (`rules.md` §11.1):
 * - Sends once when navigation starts.
 * - Sends again only when `minutes` changes AND at least `intervalMs` (15 s)
 *   have elapsed since the previous send.
 * - `clear()` sends `null` unconditionally.
 */
export function createEtaThrottle(
  send: (minutes: number | null) => void,
  intervalMs: number = ETA_SEND_MIN_INTERVAL_MS,
): EtaThrottle {
  let lastSentMin: number | null = null;
  let lastSentAt: number | null = null;

  return {
    report(minutes: number, now: number): boolean {
      const normalized = Math.max(0, Math.round(minutes));
      if (lastSentAt === null) {
        lastSentMin = normalized;
        lastSentAt = now;
        send(normalized);
        return true;
      }
      if (normalized === lastSentMin) return false;
      if (now - lastSentAt < intervalMs) return false;
      lastSentMin = normalized;
      lastSentAt = now;
      send(normalized);
      return true;
    },
    clear(): void {
      lastSentMin = null;
      lastSentAt = null;
      send(null);
    },
  };
}
