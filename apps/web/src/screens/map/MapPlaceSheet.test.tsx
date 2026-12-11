/**
 * Place-to-place switching on `/map-place?id=`: while the next place loads,
 * the real sheet (and its action dock) must stay mounted on the previous
 * place with the switching treatment — no skeleton teardown, no
 * `selectPlace(null)`, no camera padding flash to zero. Resolving eases to
 * the new place; unmounting clears the selection and the padding.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, render, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import { CROWD_TAGS, type PlaceDetail } from '@bitemap/shared';

import { resetSessionCacheForTest } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { MapContext, type MapEngine } from '../../map/MapContext';
import { MapPlaceSheet } from './MapPlaceSheet';

const ORIGIN = { lat: 24.9572, lng: 121.2404 };

interface EaseOptionsLike {
  center?: [number, number];
  padding?: { top: number; bottom: number; left: number; right: number };
  duration?: number;
}

class MockMap {
  easeTo = vi.fn((_opts: EaseOptionsLike) => {
    void _opts;
  });
}

function placeDetail(
  id: string,
  name: string,
  lat: number,
  lng: number,
  overrides: Partial<PlaceDetail> = {},
): PlaceDetail {
  return {
    id,
    name,
    category: 'noodles',
    lat,
    lng,
    open: true,
    closesAt: '21:00',
    opensNext: null,
    walkMin: 4,
    distanceM: 300,
    priceMin: 120,
    priceMax: 200,
    revisit: { rate: 0.78, visitors: 64 },
    rating: 4.2,
    ratingCount: 19,
    topTag: null,
    social: null,
    score: 3,
    address: '中原大學旁',
    source: 'mock',
    hoursCheckedDaysAgo: 0,
    favourite: false,
    friendsVisited: 0,
    latestFriendStamp: null,
    photos: [],
    createdByName: null,
    hours: null,
    why: null,
    status: 'active',
    isCreator: false,
    canEdit: false,
    canRemove: false,
    canAddPhoto: false,
    tags: CROWD_TAGS.map((tag) => ({ key: tag.key, votes: 0, mine: false, shown: false })),
    comments: [],
    commentCount: 0,
    ...overrides,
  };
}

const PLACE_A = placeDetail('place-a', '甲店', ORIGIN.lat + 0.001, ORIGIN.lng + 0.001);
const PLACE_B = placeDetail('place-b', '乙店', ORIGIN.lat - 0.0015, ORIGIN.lng + 0.002);

/** `places.get` for place-b stays pending until `resolvePlaceB` runs. */
function createLink(): {
  link: TRPCLink<AppRouter>;
  resolvePlaceB: () => void;
} {
  let resolveB: (() => void) | null = null;
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    return observable<{ result: { data: unknown } }>((observer) => {
      if (path === 'places.get') {
        const id = (input as { id?: string }).id;
        if (id === 'place-b') {
          resolveB = () => {
            observer.next({ result: { data: PLACE_B } });
            observer.complete();
          };
          return () => {
            resolveB = null;
          };
        }
        observer.next({ result: { data: PLACE_A } });
      } else if (path === 'meals.listMine') {
        observer.next({ result: { data: { items: [] } } });
      } else if (path === 'meals.joinable') {
        observer.next({ result: { data: { tables: [] } } });
      } else if (path === 'places.favorites') {
        observer.next({ result: { data: { items: [] } } });
      } else {
        observer.next({ result: { data: { ok: true } } });
      }
      observer.complete();
      return undefined;
    });
  };
  return {
    link,
    resolvePlaceB: () => {
      resolveB?.();
    },
  };
}

let navigate: ReturnType<typeof useNavigate> | undefined;

function NavigateCapture(): null {
  const nav = useNavigate();
  useEffect(() => {
    navigate = nav;
  });
  return null;
}

interface Harness {
  map: MockMap;
  selectPlace: ReturnType<typeof vi.fn<(id: string | null) => void>>;
  ui: (entry: string) => ReactElement;
}

function createHarness(link: TRPCLink<AppRouter>): Harness {
  navigate = undefined;
  const map = new MockMap();
  const selectPlace = vi.fn<(id: string | null) => void>();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  const engine: MapEngine = {
    map: map as unknown as MapEngine['map'],
    mapReady: true,
    mode: 'home',
    styleMode: 'light',
    places: [],
    town: {
      id: 't1',
      slug: 'cycu',
      name: '中原',
      short: '中原',
      centerLat: ORIGIN.lat,
      centerLng: ORIGIN.lng,
      radiusM: 1500,
    },
    inTown: true,
    fix: { lat: ORIGIN.lat, lng: ORIGIN.lng, accuracy: 5, heading: null, speed: null, at: 0 },
    permission: 'granted',
    allPlaces: false,
    openCount: 0,
    locate: () => {},
    flyTo: () => {},
    selectedPlaceId: null,
    selectPlace,
  };
  const ui = (entry: string): ReactElement => (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MapContext.Provider value={engine}>
          <MemoryRouter initialEntries={[entry]}>
            <NavigateCapture />
            <Routes>
              <Route path="/map-place" element={<MapPlaceSheet />} />
              <Route path="*" element={<div>其他頁面</div>} />
            </Routes>
          </MemoryRouter>
        </MapContext.Provider>
      </TRPCProvider>
    </QueryClientProvider>
  );
  return { map, selectPlace, ui };
}

function signedInFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            result: { data: { userId: 'u1', role: 'user', onboardingDone: true } },
          }),
      }),
    ),
  );
}

beforeEach(() => {
  resetSessionCacheForTest();
  signedInFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('<MapPlaceSheet /> place switching', () => {
  it('keeps the previous place mounted (switching) while the next place loads, then eases to it', async () => {
    const { link, resolvePlaceB } = createLink();
    const harness = createHarness(link);
    const { container } = render(harness.ui('/map-place?id=place-a'));

    expect(await screen.findByText('甲店')).toBeInTheDocument();
    await waitFor(() => expect(harness.map.easeTo).toHaveBeenCalled());
    const sheet = container.querySelector<HTMLElement>('.sheet.place.bm-sheet-detents');
    const dock = container.querySelector<HTMLElement>('.bm-place-act-dock');
    expect(sheet).not.toBeNull();
    expect(dock).not.toBeNull();
    expect(sheet?.hasAttribute('aria-busy')).toBe(false);

    harness.map.easeTo.mockClear();
    harness.selectPlace.mockClear();

    act(() => {
      void navigate?.('/map-place?id=place-b');
    });

    // Place B is still pending: the same sheet/dock DOM nodes stay mounted
    // on place A, marked switching, with no skeleton and no camera reset.
    await waitFor(() =>
      expect(
        container
          .querySelector<HTMLElement>('.bm-place-sc')
          ?.classList.contains('bm-place-switching'),
      ).toBe(true),
    );
    expect(container.querySelector('.sheet.place.bm-sheet-detents')).toBe(sheet);
    expect(container.querySelector('.bm-place-act-dock')).toBe(dock);
    expect(screen.getByText('甲店')).toBeInTheDocument();
    expect(screen.queryByText('載入中…')).not.toBeInTheDocument();
    expect(container.querySelector('.bm-skel-wrap')).toBeNull();
    expect(sheet?.getAttribute('aria-busy')).toBe('true');

    expect(harness.selectPlace).not.toHaveBeenCalledWith(null);
    const zeroBottomEases = harness.map.easeTo.mock.calls.filter(
      (call) => call[0]?.padding?.bottom === 0,
    );
    expect(zeroBottomEases).toHaveLength(0);

    act(() => {
      resolvePlaceB();
    });

    expect(await screen.findByText('乙店')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        container
          .querySelector<HTMLElement>('.bm-place-sc')
          ?.classList.contains('bm-place-switching'),
      ).toBe(false),
    );
    expect(sheet?.hasAttribute('aria-busy')).toBe(false);
    await waitFor(() => {
      const last = harness.map.easeTo.mock.calls.at(-1)?.[0];
      expect(last?.center).toEqual([PLACE_B.lng, PLACE_B.lat]);
      expect(last?.padding?.bottom).toBeGreaterThan(0);
    });
  });

  it('unmounting clears the selection and resets the map padding to zero', async () => {
    const { link } = createLink();
    const harness = createHarness(link);
    const { unmount } = render(harness.ui('/map-place?id=place-a'));

    expect(await screen.findByText('甲店')).toBeInTheDocument();
    await waitFor(() => expect(harness.map.easeTo).toHaveBeenCalled());
    harness.map.easeTo.mockClear();
    harness.selectPlace.mockClear();

    unmount();

    expect(harness.selectPlace).toHaveBeenCalledWith(null);
    const last = harness.map.easeTo.mock.calls.at(-1)?.[0];
    expect(last?.padding).toEqual({ top: 0, left: 0, right: 0, bottom: 0 });
  });
});
