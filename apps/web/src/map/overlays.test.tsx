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
  FoodKey,
  FriendIntent,
  FriendPin,
  Ghost,
  PreciseActiveOutput,
  PreciseVisible,
  PresenceSnapshotOutput,
  ZoneCount,
} from '@bitemap/shared';

import { TRPCProvider } from '../lib/trpc';
import { mapFilterStore } from './filters';
import type { GeoFix } from './geolocation';
import {
  MapContext,
  type MapEngine,
  type MapPlace,
  type MapTown,
  type MapViewMode,
} from './MapContext';
import {
  friendIntentMatchesCuisines,
  ghostMatchesCuisines,
  is2DMapView,
  is2DMapZoom,
  labelLiftPx,
  make2DPin,
  MapOverlays,
  ME_MARKER_2D_OFFSET,
  ME_MARKER_2D_SIZE,
  ME_MARKER_3D_OFFSET,
  ME_MARKER_SIZE,
  PITCH_2D_THRESHOLD,
  pinColorForCategory,
  resolveCharacterFacing,
} from './overlays';

interface FakeMarker {
  element: HTMLElement;
  anchor: string | undefined;
  offset: [number, number] | undefined;
  rotationAlignment: string | undefined;
  pitchAlignment: string | undefined;
  rotation: number | undefined;
  addToCalls: unknown[];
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
    rotationAlignment: string | undefined;
    pitchAlignment: string | undefined;
    rotation: number | undefined;
    addToCalls: unknown[] = [];
    lngLat: [number, number] | undefined;
    setLngLatCalls: [number, number][] = [];
    removed = 0;

    constructor(opts: {
      element: HTMLElement;
      anchor?: string;
      offset?: [number, number];
      rotationAlignment?: string;
      pitchAlignment?: string;
    }) {
      this.element = opts.element;
      this.anchor = opts.anchor;
      this.offset = opts.offset;
      this.rotationAlignment = opts.rotationAlignment;
      this.pitchAlignment = opts.pitchAlignment;
      markerInstances.push(this);
    }

    setLngLat(lngLat: [number, number]): this {
      this.lngLat = lngLat;
      this.setLngLatCalls.push(lngLat);
      return this;
    }

    setRotation(rotation: number): this {
      this.rotation = rotation;
      return this;
    }

    setOffset(offset: [number, number]): this {
      this.offset = offset;
      return this;
    }

    addTo(map?: unknown): this {
      this.addToCalls.push(map);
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
  pitch = 50;

  getZoom(): number {
    return this.zoom;
  }

  getPitch(): number {
    return this.pitch;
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
  heading,
  town = null,
  places = PLACES,
  selectedPlaceId = null,
  snapshot,
}: {
  mode?: MapViewMode;
  fix?: GeoFix | null;
  heading?: number | null;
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
    heading,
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
const stallBubbleOf = (marker: FakeMarker): boolean =>
  marker.element.classList.contains('bubble') &&
  !marker.element.classList.contains('bm-meal-bubble');
const gpinOf = (marker: FakeMarker): boolean => marker.element.classList.contains('bm-gpin');
const pinOnlyOf = (marker: FakeMarker): boolean =>
  gpinOf(marker) && marker.element.classList.contains('pin-only');
const namedPinOf = (marker: FakeMarker): boolean =>
  gpinOf(marker) && !marker.element.classList.contains('pin-only');
const zoneOf = (marker: FakeMarker): boolean => marker.element.classList.contains('aw-zone');
const awayBubbleOf = (marker: FakeMarker): boolean =>
  marker.element.classList.contains('bm-away-bubble');
const sleepingOf = (marker: FakeMarker): boolean => marker.element.textContent.includes('Zz');
const headingArrowOf = (marker: FakeMarker): boolean =>
  marker.element.classList.contains('bm-heading-arrow');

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

describe('is2DMapZoom', () => {
  it('is true below 16.6 and false at or above it', () => {
    expect(is2DMapZoom(15.5)).toBe(true);
    expect(is2DMapZoom(16.59)).toBe(true);
    expect(is2DMapZoom(16.6)).toBe(false);
    expect(is2DMapZoom(18.2)).toBe(false);
  });
});

describe('is2DMapView', () => {
  it('is driven by pitch only, below the threshold at any zoom', () => {
    expect(PITCH_2D_THRESHOLD).toBe(15);
    for (const zoom of [12, 14.5, 15.2, 15.8, 16.59, 16.6, 16.75, 17.0, 18.2, 21]) {
      expect(is2DMapView(zoom, 0)).toBe(true);
      expect(is2DMapView(zoom, PITCH_2D_THRESHOLD - 0.1)).toBe(true);
    }
  });

  it('is 3D at or above the pitch threshold at any zoom', () => {
    for (const zoom of [12, 14.5, 15.2, 15.8, 16.59, 16.6, 16.75, 17.0, 18.2, 21]) {
      expect(is2DMapView(zoom, PITCH_2D_THRESHOLD)).toBe(false);
      expect(is2DMapView(zoom, 50)).toBe(false);
      expect(is2DMapView(zoom, 72)).toBe(false);
    }
  });
});

describe('pinColorForCategory', () => {
  it('matches the 3D stall awning accents per category group', () => {
    for (const category of ['noodles', 'ramen', 'hotpot', 'snack']) {
      expect(pinColorForCategory(category)).toBe('#E5583B');
    }
    for (const category of ['drink', 'coffee', 'dessert']) {
      expect(pinColorForCategory(category)).toBe('#2D9A82');
    }
    for (const category of ['bento', 'breakfast', 'latenight']) {
      expect(pinColorForCategory(category)).toBe('#E8A838');
    }
    for (const category of ['japanese', 'korean', 'curry', 'unknown']) {
      expect(pinColorForCategory(category)).toBe('#3A8D5C');
    }
  });
});

describe('resolveCharacterFacing', () => {
  it('always faces back while navigating, whatever the heading and bearing', () => {
    expect(resolveCharacterFacing(0, 0, true)).toBe('back');
    expect(resolveCharacterFacing(180, 0, true)).toBe('back');
    expect(resolveCharacterFacing(270, 180, true, 'front')).toBe('back');
    expect(resolveCharacterFacing(null, 90, true)).toBe('back');
  });

  it('faces front without a usable heading', () => {
    expect(resolveCharacterFacing(null, 0, false)).toBe('front');
    expect(resolveCharacterFacing(null, 0, false, 'back')).toBe('front');
    expect(resolveCharacterFacing(Number.NaN, 0, false)).toBe('front');
  });

  it('faces away up-screen and toward the camera down-screen on a north-up map', () => {
    expect(resolveCharacterFacing(0, 0, false)).toBe('back');
    expect(resolveCharacterFacing(180, 0, false)).toBe('front');
  });

  it('measures the heading against a rotated map bearing', () => {
    expect(resolveCharacterFacing(90, 90, false)).toBe('back');
    expect(resolveCharacterFacing(270, 90, false)).toBe('front');
  });

  it('holds the previous facing inside the 85°..95° hysteresis band', () => {
    // From front: stays front at 87° (and at the 85° edge), flips at 84°.
    expect(resolveCharacterFacing(87, 0, false, 'front')).toBe('front');
    expect(resolveCharacterFacing(85, 0, false, 'front')).toBe('front');
    expect(resolveCharacterFacing(84, 0, false, 'front')).toBe('back');
    // From back: stays back at 93° (and at the 95° edge), flips at 96°.
    expect(resolveCharacterFacing(93, 0, false, 'back')).toBe('back');
    expect(resolveCharacterFacing(95, 0, false, 'back')).toBe('back');
    expect(resolveCharacterFacing(96, 0, false, 'back')).toBe('front');
  });
});

describe('make2DPin', () => {
  it('renders a pin-only dot with the place name for a nameless closed pin', () => {
    const onSelect = vi.fn();
    const element = make2DPin(
      { ...PLACE, open: false },
      { selected: false, showName: false, onSelect },
    );
    expect(element.classList.contains('bm-gpin')).toBe(true);
    expect(element.classList.contains('pin-only')).toBe(true);
    expect(element.classList.contains('closed')).toBe(true);
    expect(element.dataset.placeId).toBe(PLACE.id);
    expect(element.style.getPropertyValue('--pin-c')).toBe('#E5583B');
    const mini = element.querySelector('.bm-gpin-mini');
    expect(mini?.getAttribute('title')).toBe(PLACE.name);
    expect(mini?.getAttribute('aria-label')).toBe(PLACE.name);
    expect(element.querySelector('.bm-gpin-name')).toBeNull();
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledWith(PLACE.id);
  });

  it('renders the named badge for the selected place even without showName', () => {
    const element = make2DPin(PLACE, {
      selected: true,
      showName: false,
      onSelect: () => undefined,
    });
    expect(element.classList.contains('sel')).toBe(true);
    expect(element.classList.contains('pin-only')).toBe(false);
    expect(element.querySelector('.bm-gpin-dot .fi')).not.toBeNull();
    expect(element.querySelector('.bm-gpin-name')?.textContent).toBe(PLACE.name);
  });

  it('renders the name inside .bm-gpin-label alongside the dot when showName is true', () => {
    const onSelect = vi.fn();
    const element = make2DPin(PLACE, { selected: false, showName: true, onSelect });
    // The dot stays in the layout box centred on [lng, lat]; the name is
    // out of flow inside the label wrapper next to it.
    const inner = element.querySelector('.bm-gpin-in');
    expect(inner?.querySelector(':scope > .bm-gpin-dot')).not.toBeNull();
    const label = inner?.querySelector(':scope > .bm-gpin-label');
    expect(label).not.toBeNull();
    expect(label?.querySelector('.bm-gpin-name')?.textContent).toBe(PLACE.name);
    expect(element.querySelector('.bm-gpin-dot .bm-gpin-name')).toBeNull();

    // Clicking the (absolutely positioned) name still selects the place.
    label
      ?.querySelector('.bm-gpin-name')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledWith(PLACE.id);
  });

  it('renders the name inside .bm-gpin-label for a selected place', () => {
    const onSelect = vi.fn();
    const element = make2DPin(PLACE, { selected: true, showName: false, onSelect });
    const label = element.querySelector('.bm-gpin-in > .bm-gpin-label');
    expect(label).not.toBeNull();
    expect(label?.querySelector('.bm-gpin-name')?.textContent).toBe(PLACE.name);
    expect(element.querySelector('.bm-gpin-in > .bm-gpin-dot')).not.toBeNull();

    element
      .querySelector('.bm-gpin-name')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledWith(PLACE.id);
  });

  it('renders the meal tag inside .bm-gpin-label when inMeal is true', () => {
    const onSelect = vi.fn();
    const element = make2DPin(PLACE, {
      selected: false,
      showName: true,
      inMeal: true,
      onSelect,
    });
    const label = element.querySelector('.bm-gpin-in > .bm-gpin-label');
    expect(label).not.toBeNull();
    expect(label?.querySelector('.bm-gpin-name')?.textContent).toBe(PLACE.name);
    expect(label?.querySelector('.bm-map-meal-tag')?.textContent).toBe('約飯中');
    expect(element.querySelector('.bm-gpin-in > .bm-gpin-dot')).not.toBeNull();

    element
      .querySelector('.bm-gpin-name')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onSelect).toHaveBeenCalledWith(PLACE.id);
  });

  it('renders no .bm-gpin-label for a pin-only dot', () => {
    const element = make2DPin(PLACE, {
      selected: false,
      showName: false,
      onSelect: () => undefined,
    });
    expect(element.querySelector('.bm-gpin-label')).toBeNull();
    expect(element.querySelector('.bm-gpin-in > .bm-gpin-mini')).not.toBeNull();
  });
});

describe('MapOverlays people markers', () => {
  it('keeps people and place markers across moveend/resize', async () => {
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
    // Labels: decluttered again, but the same place still wins its slot, so
    // the marker and its DOM node are reused untouched (no flicker/reload).
    expect(labelMarker?.removed).toBe(0);
    expect(liveMarkers(labelOf)).toEqual([labelMarker]);
    expect(createdMarkers(labelOf)).toEqual([labelMarker]);
  });

  it('reuses the 3D stall label on pan, adjusts lift on zoom, removes on leave', async () => {
    fakeMap.zoom = 18.2;
    const { rerenderEngine } = renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    const labelMarker = liveMarkers(labelOf)[0];
    const element = labelMarker?.element;
    const liftBefore = labelMarker?.offset?.[1] ?? 0;

    // Pan/resize with the same visible place: same marker, same DOM node.
    act(() => {
      fakeMap.emit('moveend');
      fakeMap.emit('resize');
    });
    expect(createdMarkers(labelOf)).toEqual([labelMarker]);
    expect(labelMarker?.removed).toBe(0);
    expect(liveMarkers(labelOf)[0]?.element).toBe(element);

    // Zoom changes only the lift: still the same marker, offset updated.
    fakeMap.zoom = 19.6;
    act(() => {
      fakeMap.emit('moveend');
    });
    expect(createdMarkers(labelOf)).toEqual([labelMarker]);
    expect(labelMarker?.removed).toBe(0);
    expect(labelMarker?.offset?.[0]).toBe(0);
    expect(labelMarker?.offset?.[1]).toBeCloseTo(-60);
    expect(labelMarker?.offset?.[1]).not.toBe(liftBefore);

    // The place leaves the desired set: only its marker is removed.
    rerenderEngine(makeEngine({ places: [], snapshot: presence() }));
    expect(labelMarker?.removed).toBe(1);
    expect(liveMarkers(labelOf)).toHaveLength(0);
  });

  it('reuses 2D pins on pan without recreating DOM', async () => {
    fakeMap.zoom = 15.8;
    fakeMap.pitch = 0;
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(gpinOf)).toHaveLength(1));

    const pin = liveMarkers(gpinOf)[0];
    act(() => {
      fakeMap.emit('moveend');
      fakeMap.emit('resize');
      fakeMap.emit('pitchend');
    });

    expect(createdMarkers(gpinOf)).toEqual([pin]);
    expect(pin?.removed).toBe(0);
    expect(liveMarkers(gpinOf)).toEqual([pin]);
    expect(liveMarkers(labelOf)).toHaveLength(0);
  });

  it('renders 2D pins at zoom 16.75 while pitch is 0 and switches on pitchend', async () => {
    fakeMap.zoom = 16.75;
    fakeMap.pitch = 0;
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(gpinOf)).toHaveLength(1));

    // Inside the hysteresis band with a flat map: pins, not 3D clouds.
    expect(liveMarkers(labelOf)).toHaveLength(0);
    const pin = liveMarkers(gpinOf)[0];

    // The pitch animation settles tilted: pitchend switches to 3D labels.
    fakeMap.pitch = 50;
    act(() => {
      fakeMap.emit('pitchend');
    });
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));
    expect(liveMarkers(gpinOf)).toHaveLength(0);
    expect(pin?.removed).toBe(1);
  });

  it('only moves (setLngLat) a ghost marker when just its position changed', async () => {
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
    // The me marker follows the fix too; the jump also flips it into the
    // walk animation, so its signature changes and it is recreated once at
    // the new position, dataset ground truth included.
    expect(meMarker?.removed).toBe(1);
    expect(createdMarkers(meOf)).toHaveLength(2);
    const movedMe = liveMarkers(meOf)[0];
    expect(movedMe).not.toBe(meMarker);
    expect(movedMe?.lngLat).toEqual([121.01, 25.01]);
    expect(movedMe?.element.dataset.lat).toBe('25.01');
    expect(movedMe?.element.dataset.lng).toBe('121.01');
    expect(movedMe?.element.dataset.state).toBe('walk');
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

  it('renders 2D pins at zoom 15.8: named winners plus pin-only dots, no 3D clouds', async () => {
    fakeMap.zoom = 15.8;
    fakeMap.pitch = 0;
    // FakeMap.project: PLACE is (400, 300), LEFT_PLACE is (200, 300) and
    // NEAR_PLACE is (430, 300). NEAR's 98 px name box overlaps PLACE's, so
    // decluttering drops it to a pin-only dot (30 px away, past the spacing).
    const strongPlace: MapPlace = { ...PLACE, score: 5 };
    const leftPlace: MapPlace = {
      ...PLACE,
      id: '01900000-0000-7000-8000-000000000006',
      name: '豆腐店',
      score: 4,
      lng: 120.95,
    };
    const nearPlace: MapPlace = {
      ...PLACE,
      id: '01900000-0000-7000-8000-000000000007',
      name: '巷口咖哩',
      score: 3,
      lng: 121.0075,
    };
    renderOverlays(
      makeEngine({ places: [strongPlace, leftPlace, nearPlace], snapshot: presence() }),
    );
    await waitFor(() => expect(liveMarkers(gpinOf)).toHaveLength(3));

    expect(liveMarkers(labelOf)).toHaveLength(0);
    expect(liveMarkers(namedPinOf)).toHaveLength(2);
    expect(liveMarkers(pinOnlyOf)).toHaveLength(1);
    expect(liveMarkers(pinOnlyOf)[0]?.element.dataset.placeId).toBe(nearPlace.id);
    expect(
      liveMarkers(pinOnlyOf)[0]?.element.querySelector('.bm-gpin-mini')?.getAttribute('title'),
    ).toBe(nearPlace.name);
    const strongPin = liveMarkers(namedPinOf).find(
      (marker) => marker.element.dataset.placeId === strongPlace.id,
    );
    expect(strongPin?.element.querySelector('.bm-gpin-name')?.textContent).toBe(strongPlace.name);
    for (const marker of liveMarkers(gpinOf)) {
      expect(marker.anchor).toBe('center');
      expect(marker.offset).toEqual([0, 0]);
    }
  });

  it('keeps only four names at zoom 14.5, the selected place included', async () => {
    fakeMap.zoom = 14.5;
    fakeMap.pitch = 0;
    // Six places 100 px apart on the centre row (x = 100..600, y = 300).
    const farPlaces: MapPlace[] = Array.from({ length: 6 }, (_, index) => ({
      ...PLACE,
      id: `01900000-0000-7000-8000-${String(index + 10).padStart(12, '0')}`,
      name: `麵店${index}`,
      score: index + 1,
      lng: 121 + (100 + index * 100 - 400) / 4000,
    }));
    const selected = farPlaces[0];
    renderOverlays(
      makeEngine({
        places: farPlaces,
        selectedPlaceId: selected?.id ?? null,
        snapshot: presence(),
      }),
    );
    await waitFor(() => expect(liveMarkers(gpinOf)).toHaveLength(6));

    expect(liveMarkers(labelOf)).toHaveLength(0);
    expect(liveMarkers(namedPinOf)).toHaveLength(4);
    expect(liveMarkers(pinOnlyOf)).toHaveLength(2);
    const selectedPin = liveMarkers(namedPinOf).find(
      (marker) => marker.element.dataset.placeId === selected?.id,
    );
    expect(selectedPin).toBeDefined();
    expect(selectedPin?.element.classList.contains('sel')).toBe(true);
    expect(selectedPin?.element.querySelector('.bm-gpin-name')?.textContent).toBe(selected?.name);
  });

  it('renders the lifted .lbl.bm-map-lbl clouds at zoom 18.2 as before', async () => {
    fakeMap.zoom = 18.2;
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    expect(liveMarkers(labelOf)[0]?.element.classList.contains('bm-map-lbl')).toBe(true);
    expect(liveMarkers(gpinOf)).toHaveLength(0);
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

  it('labels an open-table stall bubble honestly, with no invented head-count or time', async () => {
    renderOverlays(
      makeEngine({ places: [{ ...PLACE, hasOpenTable: true }], snapshot: presence() }),
    );
    await waitFor(() => expect(liveMarkers(stallBubbleOf)).toHaveLength(1));

    const bubble = liveMarkers(stallBubbleOf)[0]?.element;
    expect(bubble?.dataset.placeId).toBe(PLACE.id);
    expect(bubble?.querySelector('small')?.textContent).toBe('有空桌');
    // Real counts and 約飯 times come only from meal groups (`makeMealBubble`).
    expect(bubble?.textContent).not.toContain('人想約飯');
    expect(bubble?.textContent).not.toContain('12:30');
  });

  it('renders no stall bubble for a place without an open table', async () => {
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(labelOf)).toHaveLength(1));

    expect(liveMarkers(stallBubbleOf)).toHaveLength(0);
  });

  it('removes every people marker on unmount', async () => {
    const { unmount } = renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ghost()], friends: [friend()] }) }),
    );
    await waitFor(() => expect(liveMarkers(ghostOf)).toHaveLength(1));

    const people = [liveMarkers(ghostOf)[0], liveMarkers(friendOf)[0], liveMarkers(meOf)[0]];
    const labelMarker = liveMarkers(labelOf)[0];
    unmount();

    for (const marker of people) {
      expect(marker).toBeDefined();
      expect(marker?.removed).toBeGreaterThanOrEqual(1);
    }
    expect(labelMarker).toBeDefined();
    expect(labelMarker?.removed).toBeGreaterThanOrEqual(1);
  });
});

describe('MapOverlays me marker', () => {
  it('renders the me creature at the enlarged 72px marker size', async () => {
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)).toHaveLength(1));

    const me = liveMarkers(meOf)[0]?.element;
    expect(ME_MARKER_SIZE).toBe(72);
    expect(me?.style.width).toBe('72px');
    expect(me?.querySelector('svg')?.getAttribute('width')).toBe('72');
    expect(me?.dataset.state).toBe('idle');
  });

  it('shows the back view (no front-face eye) when heading north on a north-up map', async () => {
    renderOverlays(makeEngine({ heading: 0, snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.facing).toBe('back'));

    const me = liveMarkers(meOf)[0]?.element;
    // The front-face markup's eye circle is stripped for the back view.
    expect(me?.querySelector('circle[cx="25.8"]')).toBeNull();
  });

  it('shows the front view when heading south on a north-up map', async () => {
    renderOverlays(makeEngine({ heading: 180, snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.facing).toBe('front'));

    const me = liveMarkers(meOf)[0]?.element;
    expect(me?.querySelector('circle[cx="25.8"]')).not.toBeNull();
  });

  it('plays the walk animation at GPS walking speed', async () => {
    renderOverlays(makeEngine({ fix: { ...FIX_A, speed: 1.2 }, snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.state).toBe('walk'));

    const me = liveMarkers(meOf)[0]?.element;
    expect(me?.querySelector('svg')?.getAttribute('class')).toContain('cr-a-walk');
  });

  it('uses center anchor for me in both 3D and 2D, matching the heading arrow', async () => {
    fakeMap.pitch = 50;
    renderOverlays(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)).toHaveLength(1));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('3d'));

    const arrow = createdMarkers(headingArrowOf)[0];
    expect(liveMarkers(meOf)[0]?.anchor).toBe('center');
    expect(liveMarkers(meOf)[0]?.offset).toEqual([...ME_MARKER_3D_OFFSET]);
    expect(arrow?.anchor).toBe('center');
    expect(liveMarkers(meOf)[0]?.anchor).toBe(arrow?.anchor);

    fakeMap.pitch = 0;
    act(() => {
      fakeMap.emit('pitch');
    });
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('2d'));

    expect(liveMarkers(meOf)[0]?.anchor).toBe('center');
    expect(liveMarkers(meOf)[0]?.offset).toEqual([...ME_MARKER_2D_OFFSET]);
    expect(liveMarkers(meOf)[0]?.anchor).toBe(arrow?.anchor);
  });

  it('switches me from 3D 72px to the direct 2D 72px creature on pitch drop and back on pitch rise', async () => {
    fakeMap.pitch = 50;
    renderOverlays(makeEngine({ snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('3d'));

    const me3dMarker = liveMarkers(meOf)[0];
    const me3d = me3dMarker?.element;
    expect(ME_MARKER_SIZE).toBe(72);
    expect(ME_MARKER_2D_SIZE).toBe(72);
    expect(ME_MARKER_3D_OFFSET).toEqual([0, -12]);
    expect(ME_MARKER_2D_OFFSET).toEqual([0, -12]);
    expect(me3dMarker?.anchor).toBe('center');
    expect(me3dMarker?.offset).toEqual([0, -12]);
    expect(me3dMarker?.offset).toEqual([...ME_MARKER_3D_OFFSET]);
    expect(me3d?.classList.contains('bm-me-2d')).toBe(false);
    expect(me3d?.dataset.view).toBe('3d');
    expect(me3d?.style.width).toBe('72px');
    expect(me3d?.style.height).toBe('72px');
    expect(me3d?.querySelector('.bm-me-2d-badge')).toBeNull();
    expect(me3d?.querySelector('svg')?.getAttribute('width')).toBe('72');

    fakeMap.pitch = 0;
    act(() => {
      fakeMap.emit('pitch');
    });
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('2d'));

    const me2dMarker = liveMarkers(meOf)[0];
    const me2d = me2dMarker?.element;
    expect(me2dMarker).not.toBe(me3dMarker);
    expect(me3dMarker?.removed).toBe(1);
    expect(me2dMarker?.anchor).toBe('center');
    expect(me2dMarker?.offset).toEqual([0, -12]);
    expect(me2dMarker?.offset).toEqual([...ME_MARKER_2D_OFFSET]);
    expect(me2d?.classList.contains('pal')).toBe(true);
    expect(me2d?.classList.contains('me')).toBe(true);
    expect(me2d?.classList.contains('bm-me-2d')).toBe(true);
    expect(me2d?.className).toBe('pal me bm-me-2d');
    expect(me2d?.style.width).toBe('72px');
    expect(me2d?.style.height).toBe('72px');
    expect(me2d?.style.zIndex).toBe('1');
    expect(me2d?.dataset.view).toBe('2d');
    expect(me2d?.dataset.facing).toBe('front');
    expect(me2d?.dataset.state).toBe('idle');
    expect(me2d?.querySelector('.bm-me-2d-badge')).toBeNull();
    expect(me2d?.querySelector('svg')?.getAttribute('width')).toBe('72');
    // Front-facing art carries the front-face eye that the back view strips.
    expect(me2d?.querySelector('svg circle[cx="25.8"]')).not.toBeNull();

    fakeMap.pitch = 50;
    act(() => {
      fakeMap.emit('pitchend');
    });
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('3d'));

    const meBackMarker = liveMarkers(meOf)[0];
    const meBack = meBackMarker?.element;
    expect(meBackMarker).not.toBe(me2dMarker);
    expect(me2dMarker?.removed).toBe(1);
    expect(meBackMarker?.anchor).toBe('center');
    expect(meBackMarker?.offset).toEqual([0, -12]);
    expect(meBackMarker?.offset).toEqual([...ME_MARKER_3D_OFFSET]);
    expect(meBack?.classList.contains('bm-me-2d')).toBe(false);
    expect(meBack?.dataset.view).toBe('3d');
    expect(meBack?.style.width).toBe('72px');
    expect(meBack?.style.height).toBe('72px');
    expect(meBack?.querySelector('.bm-me-2d-badge')).toBeNull();
    expect(meBack?.querySelector('svg')?.getAttribute('width')).toBe('72');
  });

  it('does not recreate the me marker on heading changes in 2D, even crossing 90 degrees', async () => {
    fakeMap.pitch = 0;
    const { rerenderEngine } = renderOverlays(makeEngine({ heading: 0, snapshot: presence() }));
    await waitFor(() => expect(liveMarkers(meOf)[0]?.element.dataset.view).toBe('2d'));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    const arrow = createdMarkers(headingArrowOf)[0];
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );

    const meMarker = liveMarkers(meOf)[0];
    const createdBefore = createdMarkers(meOf).length;
    expect(meMarker?.element.dataset.facing).toBe('front');

    // Heading 0 (back in 3D) to 180 (front in 3D) crosses the facing flip.
    rerenderEngine(makeEngine({ heading: 180, snapshot: presence() }));
    await waitFor(() => expect(arrow?.rotation).toBe(180));

    expect(createdMarkers(meOf)).toHaveLength(createdBefore);
    expect(liveMarkers(meOf)).toEqual([meMarker]);
    expect(meMarker?.removed).toBe(0);
    expect(meMarker?.element.dataset.facing).toBe('front');
    expect(meMarker?.element.dataset.view).toBe('2d');

    rerenderEngine(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() => expect(arrow?.rotation).toBe(90));
    expect(createdMarkers(meOf)).toHaveLength(createdBefore);
    expect(liveMarkers(meOf)).toEqual([meMarker]);
    expect(meMarker?.removed).toBe(0);
  });
});

describe('MapOverlays heading arrow', () => {
  it('mounts and rotates from engine.heading in home mode without recreating people markers', async () => {
    const { rerenderEngine } = renderOverlays(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    const arrow = createdMarkers(headingArrowOf)[0];
    expect(arrow).toBeDefined();
    expect(arrow?.anchor).toBe('center');
    expect(arrow?.rotationAlignment).toBe('map');
    expect(arrow?.pitchAlignment).toBe('map');
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );
    expect(arrow?.rotation).toBe(90);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.element.dataset.heading).toBe('90');
    expect(arrow?.lngLat).toEqual([FIX_A.lng, FIX_A.lat]);
    expect(arrow?.addToCalls).toHaveLength(1);
    expect(arrow?.removed).toBe(0);

    await waitFor(() => expect(liveMarkers(meOf)).toHaveLength(1));
    const meMarker = liveMarkers(meOf)[0];
    // The user's creature sits above the ground arrow.
    expect(meMarker?.element.style.zIndex).toBe('1');

    // Heading-only change: same arrow marker re-rotates in place, and the
    // people markers are not reconciled/recreated.
    rerenderEngine(makeEngine({ heading: 180, snapshot: presence() }));
    await waitFor(() => expect(arrow?.rotation).toBe(180));
    expect(createdMarkers(headingArrowOf)).toEqual([arrow]);
    expect(arrow?.addToCalls).toHaveLength(1);
    expect(arrow?.removed).toBe(0);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.element.dataset.heading).toBe('180');
    expect(createdMarkers(meOf)).toEqual([meMarker]);
    expect(meMarker?.removed).toBe(0);

    // The arrow follows the fix position as well as the heading.
    const moved = { ...FIX_A, lat: 25.01, lng: 121.01 };
    rerenderEngine(makeEngine({ fix: moved, heading: 270, snapshot: presence() }));
    await waitFor(() => expect(arrow?.lngLat).toEqual([121.01, 25.01]));
    expect(arrow?.rotation).toBe(270);
    expect(arrow?.element.dataset.heading).toBe('270');
  });

  it('falls back to fix.heading and keeps the ground ring when no heading is available', async () => {
    const gpsFix: GeoFix = { ...FIX_A, heading: 135 };
    const { rerenderEngine } = renderOverlays(makeEngine({ fix: gpsFix, snapshot: presence() }));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    const arrow = createdMarkers(headingArrowOf)[0];
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );
    expect(arrow?.rotation).toBe(135);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.element.dataset.heading).toBe('135');

    // No heading: the ground ring stays mounted under `me`, pointer hidden.
    rerenderEngine(
      makeEngine({ fix: { ...FIX_A, heading: null }, heading: null, snapshot: presence() }),
    );
    expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(arrow?.element.dataset.heading).toBeUndefined();
    expect(arrow?.element.dataset.view).toBe('3d');
    expect(arrow?.removed).toBe(0);
    expect(arrow?.addToCalls).toHaveLength(1);

    // A fresh heading shows the pointer again in place, without remounting.
    rerenderEngine(makeEngine({ heading: 45, snapshot: presence() }));
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true),
    );
    expect(createdMarkers(headingArrowOf)).toEqual([arrow]);
    expect(arrow?.addToCalls).toHaveLength(1);
    expect(arrow?.removed).toBe(0);
    expect(arrow?.rotation).toBe(45);
    expect(arrow?.element.dataset.heading).toBe('45');
  });

  it('hides the heading arrow in night and away modes even with a heading', async () => {
    const { rerenderEngine } = renderOverlays(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    const arrow = createdMarkers(headingArrowOf)[0];
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.addToCalls).toHaveLength(1);

    rerenderEngine(makeEngine({ mode: 'night', heading: 90, snapshot: presence() }));
    expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(arrow?.element.dataset.heading).toBeUndefined();
    expect(arrow?.element.dataset.view).toBeUndefined();
    expect(arrow?.removed).toBe(1);

    rerenderEngine(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.addToCalls).toHaveLength(2);

    rerenderEngine(makeEngine({ mode: 'away', town: TOWN, heading: 90, snapshot: presence() }));
    expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(false);
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(false);
    expect(arrow?.element.dataset.heading).toBeUndefined();
    expect(arrow?.element.dataset.view).toBeUndefined();
    expect(arrow?.removed).toBe(2);
  });

  it('marks the heading arrow 2D in flat view and clears it back in 3D', async () => {
    fakeMap.pitch = 50;
    renderOverlays(makeEngine({ heading: 90, snapshot: presence() }));
    await waitFor(() => expect(createdMarkers(headingArrowOf)).toHaveLength(1));
    const arrow = createdMarkers(headingArrowOf)[0];
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--visible')).toBe(true),
    );
    expect(arrow?.anchor).toBe('center');
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(arrow?.element.dataset.view).toBe('3d');

    fakeMap.pitch = 0;
    act(() => {
      fakeMap.emit('pitch');
    });
    await waitFor(() =>
      expect(arrow?.element.classList.contains('bm-heading-arrow--2d')).toBe(true),
    );
    expect(arrow?.element.dataset.view).toBe('2d');
    expect(arrow?.element.classList.contains('bm-heading-arrow--has-heading')).toBe(true);
    expect(arrow?.element.dataset.heading).toBe('90');
    expect(createdMarkers(headingArrowOf)).toEqual([arrow]);

    fakeMap.pitch = 50;
    act(() => {
      fakeMap.emit('pitchend');
    });
    await waitFor(() => expect(arrow?.element.dataset.view).toBe('3d'));
    expect(arrow?.element.classList.contains('bm-heading-arrow--2d')).toBe(false);
    expect(createdMarkers(headingArrowOf)).toEqual([arrow]);
  });
});

describe('ghostMatchesCuisines', () => {
  const untilAt = 1_700_003_600_000;
  const ramenGhost = ghost({ intent: { foodKey: 'ramen', untilAt, seats: 2 } });
  const dessertGhost = ghost({ intent: { foodKey: 'dessert', untilAt, seats: 2 } });
  const anyGhost = ghost({ intent: { foodKey: 'any', untilAt, seats: 2 } });
  const noIntentGhost = ghost();

  it('matches every ghost when no cuisine is selected', () => {
    for (const candidate of [ramenGhost, dessertGhost, anyGhost, noIntentGhost]) {
      expect(ghostMatchesCuisines(candidate, [])).toBe(true);
    }
  });

  it('keeps only ghosts wanting a selected cuisine while filtering', () => {
    expect(ghostMatchesCuisines(ramenGhost, ['ramen'])).toBe(true);
    expect(ghostMatchesCuisines(dessertGhost, ['ramen'])).toBe(false);
    expect(ghostMatchesCuisines(anyGhost, ['ramen'])).toBe(false);
    expect(ghostMatchesCuisines(noIntentGhost, ['ramen'])).toBe(false);
  });

  it('matches any selected cuisine from several', () => {
    expect(ghostMatchesCuisines(dessertGhost, ['ramen', 'dessert'])).toBe(true);
    expect(ghostMatchesCuisines(anyGhost, ['ramen', 'dessert'])).toBe(false);
    expect(ghostMatchesCuisines(noIntentGhost, ['ramen', 'dessert'])).toBe(false);
  });
});

describe('friendIntentMatchesCuisines', () => {
  const untilAt = 1_700_003_600_000;
  const ramenIntent: AwayIntent = { foodKey: 'ramen', untilAt, seats: 2 };
  const dessertIntent: AwayIntent = { foodKey: 'dessert', untilAt, seats: 2 };
  const anyIntent: AwayIntent = { foodKey: 'any', untilAt, seats: 2 };

  it('is false without an intent, filtered or not', () => {
    expect(friendIntentMatchesCuisines(null, [])).toBe(false);
    expect(friendIntentMatchesCuisines(null, ['ramen'])).toBe(false);
  });

  it('matches every intent when no cuisine is selected', () => {
    expect(friendIntentMatchesCuisines(ramenIntent, [])).toBe(true);
    expect(friendIntentMatchesCuisines(dessertIntent, [])).toBe(true);
    expect(friendIntentMatchesCuisines(anyIntent, [])).toBe(true);
  });

  it('matches the selected cuisine and any, but not another cuisine', () => {
    expect(friendIntentMatchesCuisines(ramenIntent, ['ramen'])).toBe(true);
    expect(friendIntentMatchesCuisines(anyIntent, ['ramen'])).toBe(true);
    expect(friendIntentMatchesCuisines(dessertIntent, ['ramen'])).toBe(false);
    expect(friendIntentMatchesCuisines(dessertIntent, ['ramen', 'dessert'])).toBe(true);
  });
});

describe('MapOverlays cuisine filters', () => {
  const untilAt = 1_700_003_600_000;
  const RAMEN_GHOST_ID = 'b'.repeat(16);
  const DESSERT_GHOST_ID = 'c'.repeat(16);
  const NO_INTENT_GHOST_ID = 'd'.repeat(16);
  const RAMEN_FRIEND_ID = '01900000-0000-7000-8000-000000000021';
  const ANY_FRIEND_ID = '01900000-0000-7000-8000-000000000022';
  const DESSERT_FRIEND_ID = '01900000-0000-7000-8000-000000000023';

  const ghostIntent = (foodKey: FoodKey): AwayIntent => ({ foodKey, untilAt, seats: 2 });
  const friendIntentFor = (foodKey: FoodKey): FriendIntent => ({
    foodKey,
    untilAt,
    seats: 2,
    audience: 'friends',
  });

  const ghostById =
    (ghostId: string) =>
    (marker: FakeMarker): boolean =>
      marker.element.dataset.ghostId === ghostId;
  const friendById =
    (userId: string) =>
    (marker: FakeMarker): boolean =>
      marker.element.dataset.friendId === userId;
  const friendSay = (userId: string): Element | null =>
    liveMarkers(friendById(userId))[0]?.element.querySelector('.bm-say') ?? null;

  beforeEach(() => {
    mapFilterStore.reset();
  });

  afterEach(() => {
    mapFilterStore.reset();
  });

  it('shows only ghosts wanting the selected cuisine while filtering', async () => {
    const ramenGhost = ghost({ ghostId: RAMEN_GHOST_ID, intent: ghostIntent('ramen') });
    const dessertGhost = ghost({ ghostId: DESSERT_GHOST_ID, intent: ghostIntent('dessert') });
    const noIntentGhost = ghost({ ghostId: NO_INTENT_GHOST_ID });
    renderOverlays(
      makeEngine({ snapshot: presence({ ghosts: [ramenGhost, dessertGhost, noIntentGhost] }) }),
    );
    await waitFor(() => expect(liveMarkers(ghostById(RAMEN_GHOST_ID))).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(ghostById(DESSERT_GHOST_ID))).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(ghostById(NO_INTENT_GHOST_ID))).toHaveLength(1));

    act(() => {
      mapFilterStore.setCuisines(['ramen']);
    });
    await waitFor(() => expect(liveMarkers(ghostById(DESSERT_GHOST_ID))).toHaveLength(0));
    await waitFor(() => expect(liveMarkers(ghostById(NO_INTENT_GHOST_ID))).toHaveLength(0));
    expect(liveMarkers(ghostById(RAMEN_GHOST_ID))).toHaveLength(1);

    act(() => {
      mapFilterStore.setCuisines([]);
    });
    await waitFor(() => expect(liveMarkers(ghostById(DESSERT_GHOST_ID))).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(ghostById(NO_INTENT_GHOST_ID))).toHaveLength(1));
    expect(liveMarkers(ghostById(RAMEN_GHOST_ID))).toHaveLength(1);
  });

  it('keeps friend pins while filtering, hiding only conflicting say bubbles', async () => {
    const ramenFriend = friend({ userId: RAMEN_FRIEND_ID, intent: friendIntentFor('ramen') });
    const anyFriend = friend({ userId: ANY_FRIEND_ID, intent: friendIntentFor('any') });
    const dessertFriend = friend({
      userId: DESSERT_FRIEND_ID,
      intent: friendIntentFor('dessert'),
    });
    renderOverlays(
      makeEngine({ snapshot: presence({ friends: [ramenFriend, anyFriend, dessertFriend] }) }),
    );
    await waitFor(() => expect(liveMarkers(friendById(RAMEN_FRIEND_ID))).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(friendById(ANY_FRIEND_ID))).toHaveLength(1));
    await waitFor(() => expect(liveMarkers(friendById(DESSERT_FRIEND_ID))).toHaveLength(1));
    expect(friendSay(RAMEN_FRIEND_ID)).not.toBeNull();
    expect(friendSay(ANY_FRIEND_ID)).not.toBeNull();
    expect(friendSay(DESSERT_FRIEND_ID)).not.toBeNull();

    act(() => {
      mapFilterStore.setCuisines(['ramen']);
    });
    // Every friend pin stays; only the conflicting bubble goes.
    await waitFor(() => expect(friendSay(DESSERT_FRIEND_ID)).toBeNull());
    expect(liveMarkers(friendById(RAMEN_FRIEND_ID))).toHaveLength(1);
    expect(liveMarkers(friendById(ANY_FRIEND_ID))).toHaveLength(1);
    expect(liveMarkers(friendById(DESSERT_FRIEND_ID))).toHaveLength(1);
    expect(friendSay(RAMEN_FRIEND_ID)).not.toBeNull();
    expect(friendSay(ANY_FRIEND_ID)).not.toBeNull();

    act(() => {
      mapFilterStore.setCuisines([]);
    });
    await waitFor(() => expect(friendSay(DESSERT_FRIEND_ID)).not.toBeNull());
    expect(friendSay(RAMEN_FRIEND_ID)).not.toBeNull();
    expect(friendSay(ANY_FRIEND_ID)).not.toBeNull();
  });
});
