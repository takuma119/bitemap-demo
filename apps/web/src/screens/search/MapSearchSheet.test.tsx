import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { PlaceSummary, SearchOutput } from '@bitemap/shared';

import { mapFilterStore } from '../../map/filters';
import { MapContext, type MapEngine } from '../../map/MapContext';
import { TRPCProvider } from '../../lib/trpc';
import { MapSearchSheet } from './MapSearchSheet';

interface Call {
  path: string;
  input: unknown;
}

interface PendingSearch {
  q: string;
  resolve: (data: SearchOutput) => void;
}

interface SearchLink {
  link: TRPCLink<AppRouter>;
  calls: Call[];
  pending: PendingSearch[];
}

function searchOutput(overrides: Partial<SearchOutput> = {}): SearchOutput {
  return {
    query: '',
    bopomofo: false,
    tip: null,
    places: [],
    cuisines: [],
    locations: [],
    recent: [],
    ...overrides,
  };
}

function place(name: string): PlaceSummary & { matchClass: 'substring' } {
  return {
    id: `p-${name}`,
    matchClass: 'substring',
    name,
    category: 'noodles',
    lat: 24.957,
    lng: 121.24,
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
  };
}

function createLink(options: {
  deferred?: boolean;
  recents?: string[];
  searchData?: (q: string) => SearchOutput;
}): SearchLink {
  const calls: Call[] = [];
  const pending: PendingSearch[] = [];

  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    calls.push({ path, input });

    return observable<{ result: { data: unknown } }>((observer) => {
      if (path === 'places.search') {
        const q = (input as { q: string }).q;
        if (options.deferred === true) {
          let closed = false;
          pending.push({
            q,
            resolve: (data) => {
              if (closed) return;
              observer.next({ result: { data } });
              observer.complete();
            },
          });
          return () => {
            closed = true;
          };
        }
        observer.next({ result: { data: options.searchData?.(q) ?? searchOutput({ query: q }) } });
        observer.complete();
        return;
      }
      if (path === 'places.recentSearches') {
        observer.next({ result: { data: options.recents ?? [] } });
        observer.complete();
        return;
      }
      observer.next({ result: { data: { ok: true } } });
      observer.complete();
    });
  };

  return { link, calls, pending };
}

const baseEngine: MapEngine = {
  map: null,
  mapReady: false,
  mode: 'home',
  styleMode: 'light',
  places: [],
  town: {
    id: 't1',
    slug: 'cycu',
    name: '中原',
    short: '中原',
    centerLat: 24.957,
    centerLng: 121.24,
    radiusM: 1500,
  },
  inTown: true,
  fix: { lat: 24.957, lng: 121.24, accuracy: 5, heading: null, speed: null, at: 0 },
  permission: 'granted',
  allPlaces: false,
  openCount: 0,
  locate: () => {},
  flyTo: () => {},
  selectedPlaceId: null,
  selectPlace: () => {},
};

function PathProbe() {
  const location = useLocation();
  return <output data-testid="path">{location.pathname}</output>;
}

function renderSheet(options: { link: TRPCLink<AppRouter>; engines?: Partial<MapEngine> }): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [options.link] });
  const ui: ReactElement = (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MapContext.Provider value={{ ...baseEngine, ...options.engines }}>
          <MemoryRouter initialEntries={['/map-search']}>
            <MapSearchSheet />
            <PathProbe />
          </MemoryRouter>
        </MapContext.Provider>
      </TRPCProvider>
    </QueryClientProvider>
  );
  render(ui);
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
  mapFilterStore.reset();
  signedInFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('<MapSearchSheet />', () => {
  it('debounces fast typing into one search request for the latest query', async () => {
    const { link, calls } = createLink({});
    renderSheet({ link });

    const input = screen.getByLabelText('搜尋');
    fireEvent.change(input, { target: { value: 'ㄋ' } });
    fireEvent.change(input, { target: { value: 'ㄋㄖ' } });
    fireEvent.change(input, { target: { value: 'ㄋㄖㄇ' } });

    await waitFor(() =>
      expect(calls.filter((call) => call.path === 'places.search')).toHaveLength(1),
    );
    // With no applied filters past the default 營業中 chip,
    // `toSearchPlaceFilters` is `{}` and `usePlacesSearch` omits `filters`
    // entirely (its `filterSpread`), so the input is exactly the pre-filter
    // shape. The applied-filters case below asserts the `filters` object.
    expect(calls.find((call) => call.path === 'places.search')?.input).toEqual({
      q: 'ㄋㄖㄇ',
      lat: 24.957,
      lng: 121.24,
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(calls.filter((call) => call.path === 'places.search')).toHaveLength(1);
    // First render in the file pays the cold-start cost; under parallel
    // workers on a shared machine that can exceed the 5 s default.
  }, 30_000);

  it('passes applied map filters, minus openNow, to places.search', async () => {
    mapFilterStore.setCuisines(['ramen']);
    mapFilterStore.setAdvancedFilters({
      openNow: true,
      priceMax: 200,
      walkMaxMin: 10,
      tags: ['socket'],
    });
    const { link, calls } = createLink({});
    renderSheet({ link });

    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '牛肉' } });

    await waitFor(() => expect(calls.some((call) => call.path === 'places.search')).toBe(true));
    expect(calls.find((call) => call.path === 'places.search')?.input).toEqual({
      q: '牛肉',
      lat: 24.957,
      lng: 121.24,
      filters: { cuisines: ['ramen'], priceMax: 200, walkMaxMin: 10, tags: ['socket'] },
    });
  });

  it('never lets a stale earlier response overwrite the latest one', async () => {
    const { link, pending } = createLink({ deferred: true });
    renderSheet({ link });

    const input = screen.getByLabelText('搜尋');
    fireEvent.change(input, { target: { value: '牛' } });
    await waitFor(() => expect(pending).toHaveLength(1));

    fireEvent.change(input, { target: { value: '牛肉' } });
    await waitFor(() => expect(pending).toHaveLength(2));

    const older = pending[0];
    const latest = pending[1];
    expect(older).toBeDefined();
    expect(latest).toBeDefined();
    if (older === undefined || latest === undefined) return;

    latest.resolve(searchOutput({ query: '牛肉', places: [place('牛肉麵小館')] }));
    expect(await screen.findByText('牛肉麵小館')).toBeInTheDocument();

    older.resolve(searchOutput({ query: '牛', places: [place('舊牛肉麵')] }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('牛肉麵小館')).toBeInTheDocument();
    expect(screen.queryByText('舊牛肉麵')).not.toBeInTheDocument();
  });

  it('renders the 注音 tip only when the server sends one', async () => {
    const { link } = createLink({
      searchData: (q) =>
        q === 'ㄋㄖㄇ'
          ? searchOutput({
              query: q,
              bopomofo: true,
              tip: { query: 'ㄋㄖㄇ', match: '牛肉麵' },
              places: [place('牛肉麵小館')],
            })
          : searchOutput({ query: q }),
    });
    renderSheet({ link });

    const input = screen.getByLabelText('搜尋');
    fireEvent.change(input, { target: { value: 'ㄋㄖㄇ' } });
    expect(await screen.findByText('注音也找得到：ㄋㄖㄇ → 牛肉麵')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: '牛肉' } });
    await waitFor(() => expect(screen.queryByText(/注音也找得到/)).not.toBeInTheDocument());
  });

  it('clears one recent search from its chip ×', async () => {
    const { link, calls } = createLink({ recents: ['牛肉麵'] });
    renderSheet({ link });

    expect(await screen.findByRole('button', { name: '牛肉麵' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刪除牛肉麵' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: 'places.clearRecentSearch',
        input: { q: '牛肉麵' },
      }),
    );
  });

  it('applies a quick filter and goes back to the map', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.click(screen.getByRole('button', { name: '宵夜' }));

    await waitFor(() => expect(mapFilterStore.getState().quick).toBe('late'));
    expect(screen.getByTestId('path')).toHaveTextContent('/');
  });
});
