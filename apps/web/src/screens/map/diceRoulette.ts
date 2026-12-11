/**
 * Pure helpers for the 今天吃什麼 dice sheet's 2D overview + roulette hop.
 *
 * The sheet freezes one `places.dice` call per roll, eases the shared map
 * flat to a 2D overview (so the named `.bm-gpin` pins render), hops the ring
 * across the nearby stores with decelerating steps, then locks onto the
 * winner still in 2D. Everything here is pure: no React, no map, no clock.
 */
import { haversineM } from '@bitemap/shared';

import type { MapPlace } from '../../map/MapContext';

/** A store the roulette can hop to: the winner or a nearby other. */
export interface RoulettePlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
  open?: boolean;
}

/** A full camera state, captured before the dice takes over the map. */
export interface CameraSnapshot {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  padding: { top: number; bottom: number; left: number; right: number };
}

/** The flat 2D overview the roulette plays out over. */
export interface OverviewCameraTarget {
  center: [number, number];
  zoom: number;
  pitch: 0;
  bearing: 0;
  padding: { top: number; bottom: number; left: number; right: number };
}

/** One scheduled hop of the roulette ring. */
export interface RouletteHop {
  place: RoulettePlace;
  atMs: number;
  isFinal: boolean;
}

/** Stores farther than this from the dice origin never join the roulette. */
export const DICE_ROULETTE_RADIUS_M = 650;
/** The widened pool (「放寬到 20 分鐘」) reaches this far instead. */
export const DICE_ROULETTE_WIDEN_RADIUS_M = 1100;
/** At most this many other stores hop through the roulette. */
export const DICE_ROULETTE_MAX_OTHERS = 8;
/** Fewer than this many open stores nearby, and closed stores may hop too. */
export const DICE_ROULETTE_MIN_OPEN = 3;

/**
 * Overview zoom band. The floor stays above `ZOOM_2D_DOTS_ONLY` (15.2 in
 * `map/overlays.tsx`) so named 2D pins render; the ceiling stays below the
 * 3D browse zoom (18.2), so the overview reads as a zoomed-out flat map.
 */
export const DICE_OVERVIEW_MIN_ZOOM = 15.6;
export const DICE_OVERVIEW_MAX_ZOOM = 16.9;
/** Overview zoom when there is nothing but the origin to frame. */
export const DICE_OVERVIEW_EMPTY_ZOOM = 16.3;
/** The bbox fills about this share of the usable viewport. */
export const DICE_OVERVIEW_FILL = 0.82;

/** How many hops the roulette plays before locking onto the winner. */
export const DICE_ROULETTE_HOP_COUNT = 14;
/** Total hop span in ms; the final hop lands exactly here. */
export const DICE_ROULETTE_TOTAL_MS = 2200;
/** Step-duration curve ends, pre-normalisation (see `buildRouletteSchedule`). */
export const DICE_ROULETTE_MIN_STEP_MS = 85;
export const DICE_ROULETTE_MAX_STEP_MS = 340;
/** Deceleration curve exponent: steps grow with `(i / n) ** 2.4`. */
export const DICE_ROULETTE_EASE_POWER = 2.4;

const OVERVIEW_PADDING = { top: 64, bottom: 84, left: 32, right: 32 } as const;

interface LatLng {
  lat: number;
  lng: number;
}

/**
 * The other nearby stores the roulette may hop through: the winner excluded,
 * within the radius of `origin`, nearest first. Open stores win; when fewer
 * than `DICE_ROULETTE_MIN_OPEN` are open in range, closed stores join too so
 * the hop still has somewhere to go.
 */
export function selectDiceCandidates(
  origin: LatLng,
  winner: RoulettePlace | null,
  places: readonly MapPlace[],
  opts?: { widen?: boolean; maxOthers?: number },
): RoulettePlace[] {
  const maxRadiusM = opts?.widen === true ? DICE_ROULETTE_WIDEN_RADIUS_M : DICE_ROULETTE_RADIUS_M;
  const maxOthers = opts?.maxOthers ?? DICE_ROULETTE_MAX_OTHERS;
  const within = places
    .filter((place) => place.id !== winner?.id)
    .map((place) => ({ place, distanceM: haversineM(origin, place) }))
    .filter((entry) => entry.distanceM <= maxRadiusM)
    .sort((a, b) => a.distanceM - b.distanceM)
    .map((entry) => entry.place);
  const open = within.filter((place) => place.open === true);
  const pool = open.length >= DICE_ROULETTE_MIN_OPEN ? open : within;
  return pool.slice(0, Math.max(0, maxOthers)).map((place) => ({
    id: place.id,
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    open: place.open,
  }));
}

/**
 * The map viewport rectangle a viewport-scoped draw restricts itself to.
 * Matches `DiceBounds` from `@bitemap/shared` so sheet code can pass it
 * straight into `places.dice`.
 */
export interface ViewportBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** True when `point` lies inside `bounds`, edges included. */
export function isInsideBounds(
  point: { lat: number; lng: number },
  bounds: ViewportBounds,
): boolean {
  return (
    point.lat >= bounds.minLat &&
    point.lat <= bounds.maxLat &&
    point.lng >= bounds.minLng &&
    point.lng <= bounds.maxLng
  );
}

/**
 * The in-viewport stores the roulette may hop through on a
 * viewport-scoped draw: the winner excluded, only places inside
 * `bounds`, nearest (to `origin`) first. Open stores win; when fewer
 * than `DICE_ROULETTE_MIN_OPEN` are open inside the viewport, closed
 * stores join too so the hop still has somewhere to go.
 */
export function selectViewportDiceCandidates(
  origin: LatLng,
  winner: RoulettePlace | null,
  places: readonly MapPlace[],
  bounds: ViewportBounds,
  opts?: { maxOthers?: number },
): RoulettePlace[] {
  const maxOthers = opts?.maxOthers ?? DICE_ROULETTE_MAX_OTHERS;
  const within = places
    .filter((place) => place.id !== winner?.id)
    .filter((place) => isInsideBounds(place, bounds))
    .map((place) => ({ place, distanceM: haversineM(origin, place) }))
    .sort((a, b) => a.distanceM - b.distanceM)
    .map((entry) => entry.place);
  const open = within.filter((place) => place.open === true);
  const pool = open.length >= DICE_ROULETTE_MIN_OPEN ? open : within;
  return pool.slice(0, Math.max(0, maxOthers)).map((place) => ({
    id: place.id,
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    open: place.open,
  }));
}

/** Mercator world fraction (0 at the top) for a latitude. */
function mercatorY(latDeg: number): number {
  const rad = (latDeg * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

/** Zoom at which `spanFraction` of the world fits `usablePx` at `fill`. */
function zoomToFit(spanFraction: number, usablePx: number): number {
  if (spanFraction <= 0) return Number.POSITIVE_INFINITY;
  return Math.log2((usablePx * DICE_OVERVIEW_FILL) / (256 * spanFraction));
}

/**
 * The flat overview framing `origin` plus `points`: the bbox midpoint at the
 * shallowest zoom (clamped to the overview band) that fits them all inside
 * the padding box with margin. No points: centred on the origin.
 */
export function computeDiceOverviewCamera(
  origin: LatLng,
  points: readonly LatLng[],
  viewport: { width: number; height: number },
): OverviewCameraTarget {
  const padding = { ...OVERVIEW_PADDING };
  if (points.length === 0) {
    return {
      center: [origin.lng, origin.lat],
      zoom: DICE_OVERVIEW_EMPTY_ZOOM,
      pitch: 0,
      bearing: 0,
      padding,
    };
  }
  let minLat = origin.lat;
  let maxLat = origin.lat;
  let minLng = origin.lng;
  let maxLng = origin.lng;
  for (const point of points) {
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
  }
  const usableWidth = Math.max(1, viewport.width - padding.left - padding.right);
  const usableHeight = Math.max(1, viewport.height - padding.top - padding.bottom);
  const byLng = zoomToFit((maxLng - minLng) / 360, usableWidth);
  const byLat = zoomToFit(Math.abs(mercatorY(maxLat) - mercatorY(minLat)), usableHeight);
  const zoom = Math.min(
    DICE_OVERVIEW_MAX_ZOOM,
    Math.max(DICE_OVERVIEW_MIN_ZOOM, Math.min(byLng, byLat)),
  );
  return {
    center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
    zoom,
    pitch: 0,
    bearing: 0,
    padding,
  };
}

/** One Fisher-Yates shuffle of `pool` driven by `rng` (in place, returned). */
function shuffled<T>(pool: readonly T[], rng: () => number): T[] {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/**
 * The non-final hops before the winner lock-on. The pool cycles shuffled
 * permutations (the winner joins the pool only when at least two others
 * exist, so it can flash by mid-roulette); cycle seams are rotated so no two
 * neighbours share an id, and the last non-final hop is never the winner, so
 * the transition into the final hop also differs.
 */
function buildLeadHops(
  others: readonly RoulettePlace[],
  winner: RoulettePlace,
  count: number,
  rng: () => number,
): RoulettePlace[] {
  if (count <= 0) return [];
  if (others.length === 1) {
    const other = others[0] as RoulettePlace;
    // Alternate so neighbours differ; start on whichever side puts `other`
    // last, keeping the hop into the final winner a real change.
    const startWithWinner = (count - 1) % 2 === 1;
    return Array.from({ length: count }, (_, i) =>
      (i % 2 === 0) === startWithWinner ? winner : other,
    );
  }
  const pool = others.length >= 2 ? [...others, winner] : [...others];
  const seq: RoulettePlace[] = [];
  while (seq.length < count) {
    const cycle = shuffled(pool, rng);
    const last = seq.at(-1);
    if (last !== undefined && cycle[0]?.id === last.id && cycle.length > 1) {
      // Rotate the seam away: the cycle's second store leads instead.
      cycle.push(cycle.shift() as RoulettePlace);
    }
    for (const place of cycle) {
      if (seq.length >= count) break;
      if (seq.at(-1)?.id === place.id) continue;
      seq.push(place);
    }
    // A degenerate rng could starve the loop above (every draw rejected);
    // force progress with the first pool store that differs from the tail.
    if (seq.length === 0) seq.push(cycle[0] as RoulettePlace);
  }
  const tail = seq.at(-1);
  if (tail !== undefined && tail.id === winner.id) {
    const donorIndex = seq.findIndex(
      (place, index) =>
        index < seq.length - 1 &&
        place.id !== winner.id &&
        seq[index - 1]?.id !== winner.id &&
        seq[index + 1]?.id !== winner.id &&
        seq.at(-2)?.id !== place.id,
    );
    if (donorIndex >= 0) {
      const donor = seq[donorIndex] as RoulettePlace;
      seq[donorIndex] = tail;
      seq[seq.length - 1] = donor;
    } else {
      // No swap works: overwrite the tail with an other that differs from
      // its new predecessor (only reachable with a hostile rng).
      const fallback = others.find((place) => place.id !== seq.at(-2)?.id) ?? others[0];
      if (fallback !== undefined) seq[seq.length - 1] = fallback;
    }
  }
  return seq;
}

/**
 * The decelerating roulette schedule: `hopCount` hops ending on `winner`
 * (`isFinal`), step durations growing on a `(i / n) ** 2.4` curve normalised
 * so the hops span exactly `totalMs` — fast flicker first, slow lock-on last.
 * With no others there is nowhere to hop: a single final hop at 0.
 */
export function buildRouletteSchedule(
  others: readonly RoulettePlace[],
  winner: RoulettePlace,
  opts?: { hopCount?: number; totalMs?: number; rng?: () => number },
): RouletteHop[] {
  const hopCount = Math.max(1, Math.floor(opts?.hopCount ?? DICE_ROULETTE_HOP_COUNT));
  const totalMs = opts?.totalMs ?? DICE_ROULETTE_TOTAL_MS;
  const rng = opts?.rng ?? Math.random;
  if (others.length === 0 || hopCount === 1) {
    return [{ place: winner, atMs: 0, isFinal: true }];
  }
  const lead = buildLeadHops(others, winner, hopCount - 1, rng);
  const steps = hopCount - 1;
  const raw: number[] = [];
  for (let i = 0; i < steps; i += 1) {
    const t = i / Math.max(1, hopCount - 2);
    raw.push(
      DICE_ROULETTE_MIN_STEP_MS +
        (DICE_ROULETTE_MAX_STEP_MS - DICE_ROULETTE_MIN_STEP_MS) * t ** DICE_ROULETTE_EASE_POWER,
    );
  }
  const rawTotal = raw.reduce((sum, step) => sum + step, 0);
  const scale = rawTotal > 0 ? totalMs / rawTotal : 0;
  const hops: RouletteHop[] = [];
  let atMs = 0;
  for (let i = 0; i < lead.length; i += 1) {
    hops.push({ place: lead[i] as RoulettePlace, atMs, isFinal: false });
    atMs += (raw[i] as number) * scale;
  }
  hops.push({ place: winner, atMs: totalMs, isFinal: true });
  return hops;
}
