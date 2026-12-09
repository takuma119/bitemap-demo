import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { Bbox, Ghost, PresenceSnapshotOutput } from '@bitemap/shared';

import { TRPCProvider } from '../lib/trpc';
import type { MapViewMode } from './MapContext';
import { usePresenceSnapshot } from './usePresenceSnapshot';

interface FakeBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

type Listener = () => void;

/** Minimal stand-in for a MapLibre map: bounds plus a `moveend` event. */
class FakeMap {
  bounds: FakeBounds = { west: 121.0, south: 24.9, east: 121.1, north: 25.0 };
  listeners = new Map<string, Set<Listener>>();

  getBounds(): {
    getWest: () => number;
    getSouth: () => number;
    getEast: () => number;
    getNorth: () => number;
  } {
    const { west, south, east, north } = this.bounds;
    return {
      getWest: () => west,
      getSouth: () => south,
      getEast: () => east,
      getNorth: () => north,
    };
  }

  on(event: string, listener: Listener): this {
    let set = this.listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off(event: string, listener: Listener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener();
  }

  asMap(): MapLibreMap {
    return this as unknown as MapLibreMap;
  }
}

interface PendingCall {
  input: { bbox: Bbox };
  respond: (data: PresenceSnapshotOutput) => void;
}

function ghost(ghostId: string): Ghost {
  return {
    ghostId,
    lat: 25.0,
    lng: 121.05,
    alias: '阿明',
    species: 'bun',
    colour: 'orig',
    hat: null,
    state: 'idle',
    titleKey: 'newcomer',
    tasteTags: [],
    reliability: null,
    sameSchool: false,
    intent: null,
  };
}

function snapshot(ghostId: string): PresenceSnapshotOutput {
  return {
    nearbyCount: 1,
    ghosts: [ghost(ghostId)],
    friends: [],
    zones: [],
    awayIntent: null,
  };
}

const GHOST_A = 'aaaaaaaaaaaaaaaa';
const GHOST_B = 'bbbbbbbbbbbbbbbb';

let calls: PendingCall[];
let queryClient: QueryClient;

function makeWrapper() {
  const link: TRPCLink<AppRouter> = () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      calls.push({
        input: opts.op.input as { bbox: Bbox },
        respond: (data) => {
          observer.next({ result: { data } });
          observer.complete();
        },
      });
    });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={client} queryClient={queryClient}>
          {children}
        </TRPCProvider>
      </QueryClientProvider>
    );
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Waits out the 400 ms bbox debounce, then lets the new query fire. */
async function settlePan(): Promise<void> {
  await act(async () => {
    await sleep(500);
  });
}

beforeEach(() => {
  calls = [];
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

afterEach(() => {
  queryClient.clear();
});

describe('usePresenceSnapshot', () => {
  it('keeps the previous snapshot visible while a pan fetches the new bbox', async () => {
    const map = new FakeMap();
    const { result } = renderHook(
      () =>
        usePresenceSnapshot({
          map: map.asMap(),
          mapReady: true,
          mode: 'home',
          town: null,
          enabled: true,
        }),
      { wrapper: makeWrapper() },
    );

    expect(result.current).toBeNull();
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]?.respond(snapshot(GHOST_A));
    });
    await waitFor(() => expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_A));

    // Pan outside the fetched bbox: the new request is in flight, but the old
    // snapshot must stay on screen instead of blanking every ghost.
    map.bounds = { west: 121.2, south: 25.1, east: 121.3, north: 25.2 };
    map.emit('moveend');
    await settlePan();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_A);

    act(() => {
      calls[1]?.respond(snapshot(GHOST_B));
    });
    await waitFor(() => expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_B));
  });

  it('does not refetch when zooming in inside the already-fetched bbox', async () => {
    const map = new FakeMap();
    const { result } = renderHook(
      () =>
        usePresenceSnapshot({
          map: map.asMap(),
          mapReady: true,
          mode: 'home',
          town: null,
          enabled: true,
        }),
      { wrapper: makeWrapper() },
    );

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.input.bbox).toEqual({ west: 121.0, south: 24.9, east: 121.1, north: 25.0 });
    act(() => {
      calls[0]?.respond(snapshot(GHOST_A));
    });
    await waitFor(() => expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_A));

    // Zoom in: the new viewport fits inside the fetched bbox, so no new query.
    map.bounds = { west: 121.02, south: 24.92, east: 121.08, north: 24.98 };
    map.emit('moveend');
    await settlePan();
    expect(calls).toHaveLength(1);
    expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_A);
  });

  it('returns null and does not query while disabled or in night mode', async () => {
    const map = new FakeMap();
    const initialProps: { enabled: boolean; mode: MapViewMode } = {
      enabled: false,
      mode: 'home',
    };
    const { result, rerender } = renderHook(
      ({ enabled, mode }: { enabled: boolean; mode: MapViewMode }) =>
        usePresenceSnapshot({
          map: map.asMap(),
          mapReady: true,
          mode,
          town: null,
          enabled,
        }),
      { wrapper: makeWrapper(), initialProps },
    );

    await settlePan();
    expect(result.current).toBeNull();
    expect(calls).toHaveLength(0);

    rerender({ enabled: true, mode: 'home' });
    await waitFor(() => expect(calls).toHaveLength(1));
    act(() => {
      calls[0]?.respond(snapshot(GHOST_A));
    });
    await waitFor(() => expect(result.current?.ghosts[0]?.ghostId).toBe(GHOST_A));

    // Signed out / night: a cached snapshot must never show through.
    rerender({ enabled: false, mode: 'home' });
    expect(result.current).toBeNull();
    rerender({ enabled: true, mode: 'night' });
    expect(result.current).toBeNull();
  });
});
