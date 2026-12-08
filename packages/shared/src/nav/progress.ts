import { bearingDeg, destination, EARTH_RADIUS_M, haversineM, type LatLng } from '../geo';
import type { NavRouteOutput } from '../nav-api';

const DEG = Math.PI / 180;

export interface RouteProgress {
  snapped: LatLng;
  offRouteM: number;
  alongM: number;
  remainingM: number;
  remainingS: number;
  etaAt: number;
  nextStepIndex: number;
  distanceToNextM: number;
}

interface SegmentProjection {
  snapped: LatLng;
  distanceM: number;
  alongSegmentM: number;
}

function projectOntoSegment(p: LatLng, a: LatLng, b: LatLng, segLenM: number): SegmentProjection {
  if (segLenM === 0) {
    return { snapped: a, distanceM: haversineM(p, a), alongSegmentM: 0 };
  }
  const delta12 = segLenM / EARTH_RADIUS_M;
  const delta13 = haversineM(a, p) / EARTH_RADIUS_M;
  const bearing12 = bearingDeg(a, b);
  const theta12 = bearing12 * DEG;
  const theta13 = bearingDeg(a, p) * DEG;
  const alongRad = Math.atan2(Math.sin(delta13) * Math.cos(theta13 - theta12), Math.cos(delta13));
  if (alongRad <= 0) {
    return { snapped: a, distanceM: haversineM(p, a), alongSegmentM: 0 };
  }
  if (alongRad >= delta12) {
    return { snapped: b, distanceM: haversineM(p, b), alongSegmentM: segLenM };
  }
  const alongSegmentM = alongRad * EARTH_RADIUS_M;
  const snapped = destination(a, bearing12, alongSegmentM);
  return {
    snapped,
    distanceM: haversineM(p, snapped),
    alongSegmentM,
  };
}

interface PolylineProjection {
  snapped: LatLng;
  distanceM: number;
  alongM: number;
}

function projectOntoPolyline(
  p: LatLng,
  coords: readonly LatLng[],
  segLens: readonly number[],
  cumLens: readonly number[],
): PolylineProjection {
  let bestDist = Infinity;
  let bestSnapped = coords[0]!;
  let bestAlongM = 0;

  for (let i = 0; i < segLens.length; i += 1) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    const proj = projectOntoSegment(p, a, b, segLens[i]!);
    if (proj.distanceM < bestDist) {
      bestDist = proj.distanceM;
      bestSnapped = proj.snapped;
      bestAlongM = cumLens[i]! + proj.alongSegmentM;
    }
  }

  return {
    snapped: bestSnapped,
    distanceM: bestDist,
    alongM: bestAlongM,
  };
}

/**
 * Projects `pos` onto `route.coords`, computing snapped position, off-route
 * distance, remaining distance/duration, ETA, and the next maneuver ahead.
 */
export function routeProgress(route: NavRouteOutput, pos: LatLng, now: number): RouteProgress {
  const { coords, steps } = route;
  const segLens: number[] = [];
  const cumLens: number[] = [0];

  for (let i = 0; i < coords.length - 1; i += 1) {
    const len = haversineM(coords[i]!, coords[i + 1]!);
    segLens.push(len);
    cumLens.push(cumLens[i]! + len);
  }

  const lineLength = cumLens[cumLens.length - 1] ?? 0;
  const posProj = projectOntoPolyline(pos, coords, segLens, cumLens);
  const alongM = posProj.alongM;
  const remainingM = Math.max(0, lineLength - alongM);
  const remainingS = lineLength > 0 ? (route.durationS * remainingM) / lineLength : 0;
  const etaAt = now + remainingS * 1000;

  if (steps.length === 0) {
    return {
      snapped: posProj.snapped,
      offRouteM: posProj.distanceM,
      alongM,
      remainingM,
      remainingS,
      etaAt,
      nextStepIndex: 0,
      distanceToNextM: remainingM,
    };
  }

  const stepAlongs = steps.map(
    (step) => projectOntoPolyline(step.location, coords, segLens, cumLens).alongM,
  );

  let nextStepIndex = steps.length - 1;
  for (let i = 0; i < stepAlongs.length; i += 1) {
    if (stepAlongs[i]! > alongM + 1e-6) {
      nextStepIndex = i;
      break;
    }
  }

  const distanceToNextM = Math.max(0, stepAlongs[nextStepIndex]! - alongM);

  return {
    snapped: posProj.snapped,
    offRouteM: posProj.distanceM,
    alongM,
    remainingM,
    remainingS,
    etaAt,
    nextStepIndex,
    distanceToNextM,
  };
}
