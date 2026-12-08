import type { LatLng } from '@bitemap/shared';

import type { ProviderRoute, RouteRequest, RoutingProvider } from './provider';

export interface OsrmFootProviderOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface OsrmStep {
  name?: string;
  distance: number;
  duration: number;
  maneuver: {
    type: string;
    modifier?: string;
    location: [number, number];
  };
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: {
    type: string;
    coordinates: Array<[number, number]>;
  };
  legs: Array<{
    steps: OsrmStep[];
  }>;
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

const DEFAULT_BASE_URL = 'https://routing.openstreetmap.de/routed-foot';
const DEFAULT_TIMEOUT_MS = 4_000;
const USER_AGENT = 'BiteMap-dev';

/**
 * FOSSGIS OSRM foot routing provider (`architecture.md`, `rules.md` §10).
 */
export class OsrmFootProvider implements RoutingProvider {
  readonly name = 'osrm-foot';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: OsrmFootProviderOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async route(req: RouteRequest): Promise<ProviderRoute> {
    const { from, to } = req;
    const url =
      `${this.baseUrl}/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}` +
      '?overview=full&geometries=geojson&steps=true';

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new Error(`OSRM HTTP ${response.status}`);
    }

    const data = (await response.json()) as OsrmResponse;
    if (data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
      throw new Error(`OSRM error: ${data.code ?? 'no routes'}`);
    }

    const route = data.routes[0]!;
    const rawCoords = route.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
      throw new Error('OSRM route missing geometry coordinates');
    }

    const coords: LatLng[] = rawCoords.map(([lng, lat]) => ({ lat, lng }));
    const rawSteps = route.legs?.[0]?.steps ?? [];
    const steps = rawSteps.map((step) => ({
      maneuver: step.maneuver.type,
      modifier: step.maneuver.modifier ?? null,
      street: step.name ? step.name : null,
      distanceM: step.distance,
      durationS: step.duration,
      location: {
        lat: step.maneuver.location[1],
        lng: step.maneuver.location[0],
      },
    }));

    return {
      coords,
      distanceM: route.distance,
      durationS: route.duration,
      steps,
    };
  }
}
