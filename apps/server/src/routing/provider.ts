import type { LatLng } from '@bitemap/shared';

export interface RouteRequest {
  from: LatLng;
  to: LatLng;
}

export interface ProviderRoute {
  coords: LatLng[];
  distanceM: number;
  durationS: number;
  steps: Array<{
    maneuver: string;
    modifier: string | null;
    street: string | null;
    distanceM: number;
    durationS: number;
    location: LatLng;
  }>;
}

export interface RoutingProvider {
  readonly name: string;
  route(req: RouteRequest): Promise<ProviderRoute>;
}
