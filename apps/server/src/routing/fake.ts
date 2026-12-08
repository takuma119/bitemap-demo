import { bearingDeg, haversineM, type LatLng } from '@bitemap/shared';

import type { ProviderRoute, RouteRequest, RoutingProvider } from './provider';

const WALK_SPEED_M_PER_S = 1.4;

/**
 * Deterministic offline routing provider for tests and e2e:
 * produces an L-shaped route `from → {lat: from.lat, lng: to.lng} → to`
 * (or a 2-point straight segment for degenerate N-S / E-W / identical inputs).
 */
export class FakeRoutingProvider implements RoutingProvider {
  readonly name = 'fake';

  route(req: RouteRequest): Promise<ProviderRoute> {
    const { from, to } = req;
    const corner: LatLng = { lat: from.lat, lng: to.lng };
    const leg1 = haversineM(from, corner);
    const leg2 = haversineM(corner, to);

    if (leg1 < 1 || leg2 < 1) {
      const distanceM = haversineM(from, to);
      const durationS = distanceM / WALK_SPEED_M_PER_S;
      return Promise.resolve({
        coords: [from, to],
        distanceM,
        durationS,
        steps: [
          {
            maneuver: 'depart',
            modifier: null,
            street: '中北路',
            distanceM,
            durationS,
            location: from,
          },
          {
            maneuver: 'arrive',
            modifier: null,
            street: null,
            distanceM: 0,
            durationS: 0,
            location: to,
          },
        ],
      });
    }

    const distanceM = leg1 + leg2;
    const durationS = distanceM / WALK_SPEED_M_PER_S;
    const b1 = bearingDeg(from, corner);
    const b2 = bearingDeg(corner, to);
    const turnAngle = ((b2 - b1 + 540) % 360) - 180;
    const modifier = turnAngle >= 0 ? 'right' : 'left';

    return Promise.resolve({
      coords: [from, corner, to],
      distanceM,
      durationS,
      steps: [
        {
          maneuver: 'depart',
          modifier: null,
          street: '中北路',
          distanceM: leg1,
          durationS: leg1 / WALK_SPEED_M_PER_S,
          location: from,
        },
        {
          maneuver: 'turn',
          modifier,
          street: '實踐路',
          distanceM: leg2,
          durationS: leg2 / WALK_SPEED_M_PER_S,
          location: corner,
        },
        {
          maneuver: 'arrive',
          modifier: null,
          street: null,
          distanceM: 0,
          durationS: 0,
          location: to,
        },
      ],
    });
  }
}
