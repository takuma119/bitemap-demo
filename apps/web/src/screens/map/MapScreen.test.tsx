/**
 * `/map-place` top chrome: in non-parity mode the place sheet keeps the
 * 2-row home top bar (avatar + search capsule + bell; 地圖篩選 + 附近 N 人 +
 * 我的飯局) instead of the legacy v5 MePill top. Parity (`?parity=1`, the
 * `data-parity` document flag the theme module sets from it) keeps MapTop.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import { CROWD_TAGS, type PlaceDetail } from '@bitemap/shared';

import { ALL_SCREENS, type ScreenMeta } from '../../app/screens';
import { resetSessionCacheForTest } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { MapContext, type MapEngine } from '../../map/MapContext';
import { MapScreen } from './MapScreen';
import type { MapMe } from './useMapMe';

const ORIGIN = { lat: 24.9572, lng: 121.2404 };

const MAP_PLACE_SCREEN: ScreenMeta = (() => {
  const found = ALL_SCREENS.find((screen) => screen.id === 'map-place');
  if (found === undefined) throw new Error('map-place screen meta missing');
  return found;
})();

const ME: MapMe = {
  displayName: '阿明',
  level: 3,
  bitesBalance: 120,
  species: 'pig',
  colour: 'orig',
  visibility: 'anon',
  unread: { notifications: 0 },
};

const SESSION = { userId: 'u1', role: 'user', onboardingDone: true };

function placeDetail(): PlaceDetail {
  return {
    id: 'place-a',
    name: '甲店',
    category: 'noodles',
    lat: ORIGIN.lat + 0.001,
    lng: ORIGIN.lng + 0.001,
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
  };
}

const PLACE_A = placeDetail();

class MockMap {
  easeTo = vi.fn(() => {});
}

function createLink(): TRPCLink<AppRouter> {
  return () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      const data =
        opts.op.path === 'places.get'
          ? PLACE_A
          : opts.op.path === 'meals.listMine'
            ? { items: [], nextCursor: null }
            : opts.op.path === 'meals.joinable'
              ? { tables: [] }
              : opts.op.path === 'places.favorites'
                ? { items: [] }
                : opts.op.path === 'precise.active'
                  ? { mine: null, visible: [] }
                  : opts.op.path === 'conversations.badge'
                    ? { bell: 0 }
                    : { ok: true };
      observer.next({ result: { data } });
      observer.complete();
      return undefined;
    });
}

/** `auth.session` / `me.get` are plain fetches (see useSession / useMapMe). */
function signedInFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown) => {
      const url =
        typeof input === 'string' ? input : ((input as { url?: string }).url ?? String(input));
      const data = url.includes('me.get') ? ME : SESSION;
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ result: { data } }),
      });
    }),
  );
}

function renderMapPlace() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [createLink()] });
  const engine: MapEngine = {
    map: new MockMap() as unknown as MapEngine['map'],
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
    selectedPlaceId: 'place-a',
    selectPlace: () => {},
    presence: { nearbyCount: 3, ghosts: [], friends: [], zones: [], awayIntent: null },
  };
  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MapContext.Provider value={engine}>
          <MemoryRouter initialEntries={['/map-place?id=place-a']}>
            <MapScreen screen={MAP_PLACE_SCREEN} />
          </MemoryRouter>
        </MapContext.Provider>
      </TRPCProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  resetSessionCacheForTest();
  signedInFetch();
  delete document.documentElement.dataset.parity;
  window.history.pushState({}, '', '/map-place?id=place-a');
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.parity;
  window.history.pushState({}, '', '/');
});

describe('<MapScreen /> map-place top chrome', () => {
  it('non-parity renders the 2-row home top bar and no MePill', async () => {
    const { container } = renderMapPlace();

    await waitFor(() => expect(container.querySelector('.bm-home-top-stack')).not.toBeNull());
    const stack = container.querySelector('.bm-home-top-stack');
    expect(stack?.querySelector('button[aria-label="搜尋"]')).not.toBeNull();
    expect(stack?.querySelector('button[aria-label="地圖篩選"]')).not.toBeNull();
    expect(stack?.textContent).toContain('附近 3 人');
    expect(container.querySelector('.bm-place-top')).not.toBeNull();
    expect(container.querySelector('.bm-place-top-hidden')).toBeNull();
    expect(container.querySelector('.me-pill')).toBeNull();
  });

  it('parity (?parity=1) still renders MapTop with the MePill', async () => {
    window.history.pushState({}, '', '/map-place?id=place-a&parity=1');
    expect(new URLSearchParams(window.location.search).get('parity')).toBe('1');
    // `isParity()` reads the flag the theme module sets from ?parity=1.
    document.documentElement.dataset.parity = '1';

    const { container } = renderMapPlace();

    await waitFor(() => expect(container.querySelector('.me-pill')).not.toBeNull());
    expect(container.querySelector('.bm-home-top-stack')).toBeNull();
    expect(container.querySelector('.bm-place-top')).not.toBeNull();
  });
});
