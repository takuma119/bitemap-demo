import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, render, waitFor } from '@testing-library/react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type {
  AwayIntent,
  FriendPin,
  Ghost,
  PreciseActiveOutput,
  PreciseVisible,
  PresenceSnapshotOutput,
  ZoneCount,
} from '@bitemap/shared';

import { TRPCProvider } from '../lib/trpc';
import type { GeoFix } from './geolocation';
import {
  MapContext,
  type MapEngine,
  type MapPlace,
  type MapTown,
  type MapViewMode,
} from './MapContext';
import { labelLiftPx, MapOverlays } from './overlays';

interface FakeMarker {
  element: HTMLElement;
  anchor: string | undefined;
  offset: [number, number] | undefined;
  lngLat: [number, number] | undefined;
  setLngLatCalls: [number, number][];
  removed: number;
}

const { markerInstances } = vi.hoisted(() => ({ markerInstances: [] as FakeMarker[] }));

vi.mock('maplibre-gl', () => {
  class MockMarker implements FakeMarker {
    element: HTMLElement;
    anchor: string | undefined;
    offset: [number, number] | undefined;
    lngLat: [number, number] | undefined;
    setLngLatCalls: [number, number][] = [];
    removed = 0;

    constructor(opts: { element: HTMLElement; anchor?: string; offset?: [number, number] }) {
      this.element = opts.element;
      this.anchor = opts.anchor;
      this.offset = opts.offset;
      markerInstances.push(this);
    }

    setLngLat(lngLat: [number, number]): this {
      this.lngLat = lngLat;
      this.setLngLatCalls.push(lngLat);
      return this;
    }

    addTo(): this {
      return this;
    }

    remove(): this {
      this.removed += 1;
      return this;
    }

    getElement(): HTMLElement {
      return this.element;
    }
  }
  return { default: { Marker: MockMarker } };
});

const containerEl = document.createElement('div');
vi.spyOn(containerEl, 'getBoundingClientRect').mockReturnValue({
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  top: 0,
  left: 0,
  right: 800,
  bottom: 600,
  toJSON: () => ({}),
});

type Listener = () => void;

class FakeMap {
  listeners = new Map<string, Set<Listener>>();
  zoom = 18;

  getZoom(): number {
    return this.zoom;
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

  project(lngLat: [number, number]): { x: number; y: number } {
    return { x: (lngLat[0] - 121) * 4000 + 400, y: (25 - lngLat[1]) * 4000 + 300 };
  }

  getContainer(): HTMLElement {
    return containerEl;
  }

  asMap(): MapLibreMap {
    return this as unknown as MapLibreMap;
  }
}

const GHOST_ID = 'aaaaaaaaaaaaaaaa';
const FRIEND_ID = '01900000-0000-7000-8000-000000000001';
const ME_ID = '01900000-0000-7000-8000-000000000002';

const FIX_A: GeoFix = {
  lat: 25.0,
  lng: 121.0,
  accuracy: 10,
  heading: null,
  speed: null,
  at: 1_700_000_000_000,
};

const PLACE: MapPlace = {
  id: '01900000-0000-7000-8000-000000000003',
  name: '深夜食堂',
  category: 'noodles',
  lat: 25.0,
  lng: 121.0,
  open: true,
  closesAt: null,
  score: 3,
  walkMin: 5,
};
// One stable array so rerenders in a test only change what the test changes.
const PLACES: MapPlace[] = [PLACE];

// FakeMap.project maps this lat to y = 10 (25.0725 -> (25 - lat) * 4000 + 300),
// so at the default zoom 18 (lift ~38.5) the lifted label bottom y - lift is
// ~-28.5 <= 4: the pill sits completely above the viewport top edge.
const TOP_PLACE: MapPlace = {
  ...PLACE,
  id: '01900000-0000-7000-8000-000000000004',
  lat: 25.0725,
  lng: 121.0,
};

// FakeMap.project maps this lng to x = -10 (120.8975 -> (lng - 121) * 4000 + 400).
// The 深夜食堂 pill is 98 px wide, so its right edge x + width / 2 = 39 > 4
// overlaps the viewport's left edge even though the anchor is off-screen.
const EDGE_PLACE: MapPlace = {
  ...PLACE,
  id: '01900000-0000-7000-8000-000000000005',
  lat: 25.0,
  lng: 120.8975,
};

const TOWN: MapTown = {
  id: 'town-1',
  slug: 'zhongli',
  name: '中壢',
  short: '中壢',
  centerLat: 24.96,
  centerLng: 121.22,
  radiusM: 5000,
};

function ghost(overrides: Partial<Ghost> = {}): Ghost {
  return {
    ghostId: GHOST_ID,
    lat: 25.001,
    lng: 121.002,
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
    ...overrides,
  };
}

function friend(overrides: Partial<FriendPin> = {}): FriendPin {
  return {
    userId: FRIEND_ID,
    displayName: '小美',
    species: 'pig',
    colour: 'orig',
    hat: null,
    acc: null,
    lat: 25.002,
    lng: 121.003,
    place: null,
    intent: null,
    ...overrides,
  };
}

function preciseShare(overrides: Partial<PreciseVisible> = {}): PreciseVisible {
  const now = Date.now();
  return {
    sharerId: FRIEND_ID,
    displayName: '小美',
    species: 'pig',
    colour: 'orig',
    hat: null,
    acc: null,
    endsAt: now + 3_600_000,
    position: { lat: 25.003, lng: 121.004, at: now },
    privacyZone: false,
    ...overrides,
  };
}

function presence(overrides: Partial<PresenceSnapshotOutput> = {}): PresenceSnapshotOutput {
  return { nearbyCount: 0, ghosts: [], friends: [], zones: [], awayIntent: null, ...overrides };
}

let preciseData: PreciseActiveOutput = { mine: null, visible: [] };

const stubLink: TRPCLink<AppRouter> = () => (opts) =>
  observable<{ result: { data: unknown } }>((observer) => {
    const data = opts.op.path === 'precise.active' ? preciseData : { ok: true };
    observer.next({ result: { data } });
    observer.complete();
  });

function makeEngine({
  mode = 'home',
  fix = FIX_A,
  town = null,
  places = PLACES,
  selectedPlaceId = null,
  snapshot,
}: {
  mode?: MapViewMode;
  fix?: GeoFix | null;
  town?: MapTown | null;
  places?: MapPlace[];
  selectedPlaceId?: string | null;
  snapshot: PresenceSnapshotOutput;
}): MapEngine {
  return {
    map: fakeMap.asMap(),
    mapReady: true,
    mode,
    styleMode: 'light',
    places,
    town,
    inTown: true,
    fix,
    permission: 'granted',
    allPlaces: false,
    openCount: 1,
    locate: () => undefined,
    flyTo: () => undefined,
    selectedPlaceId,
    selectPlace: () => undefined,
    presence: snapshot,
  };
}

function renderOverlays(initial: MapEngine) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [stubLink] });

  function Tree({ engine }: { engine: MapEngine }) {
    return (
      <QueryClientProvider client={queryClient}>
        <TRPCProvider trpcClient={client} queryClient={queryClient}>
          <MemoryRouter initialEntries={['/']}>
            <MapContext.Provider value={engine}>
              <MapOverlays />
            </MapContext.Provider>
          </MemoryRouter>
        </TRPCProvider>
      </QueryClientProvider>
    );
  }

  const utils = render(<Tree engine={initial} />);
  return {
    ...utils,
    queryClient,
    rerenderEngine: (engine: MapEngine): void => {
      utils.rerender(<Tree engine={engine} />);
    },
  };
}

function liveMarkers(predicate: (marker: FakeMarker) => boolean): FakeMarker[] {
  return markerInstances.filter((marker) => marker.removed === 0 && predicate(marker));
}

function createdMarkers(predicate: (marker: FakeMarker) => boolean): FakeMarker[] {
  return markerInstances.filter(predicate);
}

const ghostOf = (marker: FakeMarker): boolean => marker.element.dataset.ghostId === GHOST_ID;
const friendOf = (marker: FakeMarker): boolean => marker.element.dataset.friendId === FRIEND_ID;
const preciseOf = (marker: FakeMarker): boolean =>
  marker.element.dataset.preciseSharer === FRIEND_ID;
const meOf = (marker: FakeMarker): boolean => marker.element.classList.contains('me');
const labelOf = (marker: FakeMarker): boolean => marker.element.classList.contains('lbl');
const zoneOf = (marker: FakeMarker): boolean => marker.element.classList.contains('aw-zone');
const awayBubbleOf = (marker: FakeMarker): boolean =>
  marker.element.classList.contains('bm-away-bubble');
const sleepingOf = (marker: FakeMarker): boolean => marker.element.textContent.includes('Zz');

let fakeMap: FakeMap;

beforeEach(() => {
  markerInstances.length = 0;
  preciseData = { mine: null, visible: [] };
  window.localStorage.clear();
  fakeMap = new FakeMap();
  // `useSession`/`useMapMe`/`useMyIntent` read through plain fetch.
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown) => {
      const url = String(input);
      const data = url.includes('auth.session')
        ? { userId: ME_ID, role: 'user', onboardingDone: true }
        : url.includes('me.get')
          ? {
              displayName: '小晴',
              level: 1,
              bitesBalance: 0,
              species: 'bun',
              colour: 'orig',
              visibility: 'friends',
              unread: { notifications: 0 },
            }
          : null;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ result: { data } }) });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('labelLiftPx', () => {
  it('returns the anchored lifts at the key zooms', () => {
    expect(labelLiftPx(15)).toBeCloseTo(20);
    expect(labelLiftPx(18.2)).toBeCloseTo(40);
    expect(labelLiftPx(19.6)).toBeCloseTo(60);
    expect(labelLiftPx(21)).toBe(64);
  });

  it('interpolates linearly between the anchors', () => {
    expect(labelLiftPx(16.85)).toBeCloseTo(30);
    expect(labelLiftPx(18.9)).toBeCloseTo(50);
  });

  it('is monotonic non-decreasing across zooms', () => {
    const lifts = [15, 15.5, 16, 17, 18.2, 19, 19.6, 20, 21].map(labelLiftPx);
    for (const [index, lift] of lifts.entries()) {
      if (index === 0) continue;
      expect(lift).toBeGreaterThanOrEqual(lifts[index - 1] ?? 0);
    }
  });
});

describe('MapOverlays people markers', () => {
  it('keeps people markers across moveend/resize while labels re-render', async () => {
    renderOverlays(makeEngine({ snapshot: presence({ ghosts: [ghost()], friends: [friend()] }) }));
    await waitFor(() => expect(liveMarkers(ghostOf)).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    const ghostMarker = liveMarkers(ghostOf)[0];
    const friendMarker = liveMarkers(friendOf)[0];
    const meMarker = liveMarkers(meOf)[0];
    const labelMarker = liveMarkers(labelOf)[0];
    expect(friendMarker).toBeDefined();
    expect(meMarker).toBeDefined();
    expect(labelMarker).toBeDefined();

    act(() => {
      fakeMap.emit('moveend');
      fakeMap.emit('resize');
    });

    // People: the very same marker instances, never removed, never recreated.
    expect(liveMarkers(ghostOf)).toEqual([ghostMarker]);
    expect(liveMarkers(friendOf)).toEqual([friendMarker]);
    expect(liveMarkers(meOf)).toEqual([meMarker]);
    expect(ghostMarker?.removed).toBe(0);
    expect(createdMarkers(ghostOf)).toHaveLength(1);
    expect(createdMarkers(friendOf)).toHaveLength(1);
    expect(createdMarkers(meOf)).toHaveLength(1);
    // Labels: decluttered again, so the old label marker was replaced.
    expect(labelMarker?.removed).toBe(1);
    expect(liveMarkers(labelOf)).toHaveLength(1);
    expect(liveMarkers(labelOf)[0]).not.toBe(labelMarker);
  });

  it('only moves (setLngLat) a people marker when just its position changed', async () => {
    const ghostA = ghost();
    const friendA = friend();
    const { rerenderEngine } = renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ghostA], friends: [friendA] }) }),
    );
    await waitFor(() => expect(liveMarkers(ghostOf)).toHaveLength(1));

    const ghostMarker = liveMarkers(ghostOf)[0];
    const meMarker = liveMarkers(meOf)[0];
    const callsBefore = ghostMarker?.setLngLatCalls.length ?? 0;

    // Same people, same looks: the ghost drifted and my fix moved.
    const movedGhost = ghost({ lat: 25.005, lng: 121.006 });
    rerenderEngine(
      makeEngine({
        fix: { ...FIX_A, lat: 25.01, lng: 121.01 },
        snapshot: presence({ ghosts: [movedGhost], friends: [friendA] }),
      }),
    );

    expect(createdMarkers(ghostOf)).toEqual([ghostMarker]);
    expect(ghostMarker?.removed).toBe(0);
    expect(ghostMarker?.setLngLatCalls.length).toBeGreaterThan(callsBefore);
    expect(ghostMarker?.setLngLatCalls.at(-1)).toEqual([121.006, 25.005]);
    // The me marker follows the fix in place, dataset ground truth included.
    expect(createdMarkers(meOf)).toEqual([meMarker]);
    expect(meMarker?.removed).toBe(0);
    expect(meMarker?.lngLat).toEqual([121.01, 25.01]);
    expect(meMarker?.element.dataset.lat).toBe('25.01');
    expect(meMarker?.element.dataset.lng).toBe('121.01');
  });

  it('recreates only the friend marker when the friend look changed', async () => {
    const ghostA = ghost();
    const { rerenderEngine } = renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ghostA], friends: [friend()] }) }),
    );
    await waitFor(() => expect(liveMarkers(friendOf)).toHaveLength(1));

    const ghostMarker = liveMarkers(ghostOf)[0];
    const friendMarker = liveMarkers(friendOf)[0];

    rerenderEngine(
      makeEngine({
        snapshot: presence({
          ghosts: [ghostA],
          friends: [friend({ place: { id: PLACE.id, name: '巷口咖哩' } })],
        }),
      }),
    );

    expect(friendMarker?.removed).toBe(1);
    expect(createdMarkers(friendOf)).toHaveLength(2);
    expect(liveMarkers(friendOf)[0]).not.toBe(friendMarker);
    expect(liveMarkers(friendOf)[0]?.element.textContent).toContain('巷口咖哩');
    // The untouched ghost kept its marker and DOM node.
    expect(createdMarkers(ghostOf)).toEqual([ghostMarker]);
    expect(ghostMarker?.removed).toBe(0);
  });

  it('removes only the ghost that left the snapshot', async () => {
    const friendA = friend();
    const { rerenderEngine } = renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ghost()], friends: [friendA] }) }),
    );
    await waitFor(() => expect(liveMarkers(ghostOf)).toHaveLength(1));

    const ghostMarker = liveMarkers(ghostOf)[0];
    const meMarker = liveMarkers(meOf)[0];

    rerenderEngine(makeEngine({ snapshot: presence({ friends: [friendA] }) }));

    expect(ghostMarker?.removed).toBe(1);
    expect(liveMarkers(ghostOf)).toHaveLength(0);
    expect(createdMarkers(meOf)).toEqual([meMarker]);
    expect(meMarker?.removed).toBe(0);
    expect(liveMarkers(friendOf)).toHaveLength(1);
  });

  it('replaces the coarse friend pin with a precise share and reuses it on moves', async () => {
    preciseData = { mine: null, visible: [preciseShare()] };
    const { queryClient } = renderOverlays(
      makeEngine({ snapshot: presence({ friends: [friend()] }) }),
    );

    await waitFor(() => expect(liveMarkers(preciseOf)).toHaveLength(1));
    // The precise share replaces its sharer's coarse pin.
    expect(liveMarkers(friendOf)).toHaveLength(0);

    const preciseMarker = liveMarkers(preciseOf)[0];
    const moved = preciseShare({ position: { lat: 25.006, lng: 121.007, at: Date.now() } });
    preciseData = { mine: null, visible: [moved] };
    await act(async () => {
      await queryClient.invalidateQueries();
    });
    await waitFor(() => expect(liveMarkers(preciseOf)[0]?.element.dataset.lng).toBe('121.007'));

    expect(createdMarkers(preciseOf)).toEqual([preciseMarker]);
    expect(preciseMarker?.removed).toBe(0);
    expect(preciseMarker?.lngLat).toEqual([121.007, 25.006]);
    expect(preciseMarker?.element.dataset.lat).toBe('25.006');
  });

  it('keeps away zones and the away bubble across moveend, recreating on count change', async () => {
    const zone: ZoneCount = { zoneId: 'z1', name: '中原', lat: 24.97, lng: 121.23, count: 5 };
    const awayIntent: AwayIntent = {
      foodKey: 'any',
      untilAt: Date.now() + 3_600_000,
      seats: 2,
    };
    const { rerenderEngine } = renderOverlays(
      makeEngine({
        mode: 'away',
        town: TOWN,
        snapshot: presence({ zones: [zone], awayIntent }),
      }),
    );
    await waitFor(() => expect(liveMarkers(zoneOf)).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(awayBubbleOf)).toHaveLength(1));

    const zoneMarker = liveMarkers(zoneOf)[0];
    const bubbleMarker = liveMarkers(awayBubbleOf)[0];

    act(() => {
      fakeMap.emit('moveend');
    });
    expect(liveMarkers(zoneOf)).toEqual([zoneMarker]);
    expect(liveMarkers(awayBubbleOf)).toEqual([bubbleMarker]);

    rerenderEngine(
      makeEngine({
        mode: 'away',
        town: TOWN,
        snapshot: presence({ zones: [{ ...zone, count: 6 }], awayIntent }),
      }),
    );

    expect(zoneMarker?.removed).toBe(1);
    expect(createdMarkers(zoneOf)).toHaveLength(2);
    expect(liveMarkers(zoneOf)[0]?.element.textContent).toContain('6 人');
    expect(createdMarkers(awayBubbleOf)).toEqual([bubbleMarker]);
    expect(bubbleMarker?.removed).toBe(0);
  });

  it('shows only the sleeping marker at night and keeps it across moveend', async () => {
    renderOverlays(makeEngine({ mode: 'night', snapshot: presence({ ghosts: [ghost()] }) }));
    await waitFor(() => expect(liveMarkers(sleepingOf)).toHaveLength(1));

    const sleepMarker = liveMarkers(sleepingOf)[0];
    act(() => {
      fakeMap.emit('moveend');
    });

    expect(liveMarkers(sleepingOf)).toEqual([sleepMarker]);
    expect(sleepMarker?.removed).toBe(0);
    expect(liveMarkers(ghostOf)).toHaveLength(0);
    expect(liveMarkers(meOf)).toHaveLength(0);
  });

  it('gives place labels the bm-map-lbl pill and a negative-Y lift offset', async () => {
    fakeMap.zoom = 21;
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    const labelMarker = liveMarkers(labelOf)[0];
    expect(labelMarker).toBeDefined();
    expect(labelMarker?.element.classList.contains('bm-map-lbl')).toBe(true);
    expect(labelMarker?.element.classList.contains('lbl')).toBe(true);
    expect(labelMarker?.offset).toEqual([0, -64]);
    expect(labelMarker?.offset?.[1]).toBeLessThan(0);
  });

  it('excludes a place label lifted completely above the viewport top', async () => {
    renderOverlays(makeEngine({ places: [TOP_PLACE, PLACE], snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    // The centred place keeps its label; the top-edge place (anchor y = 10,
    // lifted label bottom y - lift ~-28.5 <= 4) never gets one.
    expect(liveMarkers(labelOf)[0]?.element.dataset.placeId).toBe(PLACE.id);
    expect(
      createdMarkers(
        (marker) => labelOf(marker) && marker.element.dataset.placeId === TOP_PLACE.id,
      ),
    ).toHaveLength(0);
  });

  it('keeps a label whose pill overlaps the viewport edge', async () => {
    renderOverlays(makeEngine({ places: [EDGE_PLACE], snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    // Anchor x = -10 is off-screen, but the 98 px pill's right edge
    // x + width / 2 = 39 > 4 overlaps the viewport, so the label is kept.
    expect(liveMarkers(labelOf)[0]?.element.dataset.placeId).toBe(EDGE_PLACE.id);
  });

  it('keeps the selected place label even above the viewport top', async () => {
    renderOverlays(
      makeEngine({
        places: [TOP_PLACE],
        selectedPlaceId: TOP_PLACE.id,
        snapshot: presence(),
      }),
    );
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    expect(liveMarkers(labelOf)[0]?.element.dataset.placeId).toBe(TOP_PLACE.id);
  });

  it('removes every people marker on unmount', async () => {
    const { unmount } = renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ghost()], friends: [friend()] }) }),
    );
    await waitFor(() => expect(liveMarkers(ghostOf)).toHaveLength(1));

    const people = [liveMarkers(ghostOf)[0], liveMarkers(friendOf)[0], liveMarkers(meOf)[0]];
    unmount();

    for (const marker of people) {
      expect(marker).toBeDefined();
      expect(marker?.removed).toBeGreaterThanOrEqual(1);
    }
  });
});
