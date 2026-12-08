import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { OsrmFootProvider } from './osrm';

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__/osrm-foot.json');
const fixtureRaw = readFileSync(fixturePath, 'utf8');
const fixtureJson = JSON.parse(fixtureRaw) as {
  routes: Array<{
    distance: number;
    duration: number;
    geometry: { coordinates: Array<[number, number]> };
    legs: Array<{ steps: Array<{ maneuver: { type: string; location: [number, number] } }> }>;
  }>;
};

describe('OsrmFootProvider', () => {
  it('parses the recorded OSRM fixture, swaps [lng,lat] to {lat,lng}, and sends User-Agent', async () => {
    let seenUrl = '';
    let seenUserAgent = '';

    const fetchImpl: typeof fetch = (input, init) => {
      seenUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      seenUserAgent = headers.get('user-agent') ?? '';
      return Promise.resolve(
        new Response(fixtureRaw, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };

    const provider = new OsrmFootProvider({ fetchImpl });
    const result = await provider.route({
      from: { lat: 24.9575, lng: 121.241 },
      to: { lat: 24.9554, lng: 121.2427 },
    });

    expect(seenUrl).toContain('/route/v1/foot/121.241,24.9575;121.2427,24.9554');
    expect(seenUserAgent).toBe('BiteMap-dev');

    const firstRaw = fixtureJson.routes[0]!.geometry.coordinates[0]!;
    expect(result.coords[0]).toEqual({ lat: firstRaw[1], lng: firstRaw[0] });
    expect(result.coords.length).toBe(fixtureJson.routes[0]!.geometry.coordinates.length);
    expect(result.distanceM).toBe(fixtureJson.routes[0]!.distance);
    expect(result.durationS).toBe(fixtureJson.routes[0]!.duration);
    expect(result.steps.length).toBe(fixtureJson.routes[0]!.legs[0]!.steps.length);
    const firstStepLoc = fixtureJson.routes[0]!.legs[0]!.steps[0]!.maneuver.location;
    expect(result.steps[0]?.location).toEqual({ lat: firstStepLoc[1], lng: firstStepLoc[0] });
  });

  it('throws on timeout', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });

    const provider = new OsrmFootProvider({ fetchImpl, timeoutMs: 25 });
    await expect(
      provider.route({
        from: { lat: 24.9575, lng: 121.241 },
        to: { lat: 24.9554, lng: 121.2427 },
      }),
    ).rejects.toThrow();
  });

  it('throws on HTTP error or non-Ok OSRM code', async () => {
    const httpErrProvider = new OsrmFootProvider({
      fetchImpl: () => Promise.resolve(new Response('boom', { status: 502 })),
    });
    await expect(
      httpErrProvider.route({
        from: { lat: 24.9575, lng: 121.241 },
        to: { lat: 24.9554, lng: 121.2427 },
      }),
    ).rejects.toThrow(/502/);

    const nonOkProvider = new OsrmFootProvider({
      fetchImpl: () =>
        Promise.resolve(
          new Response(JSON.stringify({ code: 'NoRoute', routes: [] }), { status: 200 }),
        ),
    });
    await expect(
      nonOkProvider.route({
        from: { lat: 24.9575, lng: 121.241 },
        to: { lat: 24.9554, lng: 121.2427 },
      }),
    ).rejects.toThrow(/NoRoute/);
  });
});
