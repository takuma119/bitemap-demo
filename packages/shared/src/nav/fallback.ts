import { haversineM, walkMinutes, type LatLng } from '../geo';
import type { NavRouteOutput } from '../nav-api';
import { stepTextZh } from './text';

/**
 * Straight-line fallback route when the routing provider fails (`rules.md` §10).
 */
export function fallbackRoute(from: LatLng, to: LatLng, placeName: string | null): NavRouteOutput {
  const distanceM = haversineM(from, to);
  const durationS = walkMinutes(distanceM) * 60;
  const name = placeName?.trim() || null;
  const departText = name === null ? '往目的地方向走' : `往${name}方向走`;
  const arriveText = stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, name);

  return {
    coords: [from, to],
    distanceM,
    durationS,
    steps: [
      {
        maneuver: 'depart',
        modifier: null,
        street: null,
        distanceM,
        durationS,
        location: from,
        textZh: departText,
      },
      {
        maneuver: 'arrive',
        modifier: null,
        street: null,
        distanceM: 0,
        durationS: 0,
        location: to,
        textZh: arriveText,
      },
    ],
    fallback: true,
  };
}
