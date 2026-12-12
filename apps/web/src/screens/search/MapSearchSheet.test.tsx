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
import { SHEET_VELOCITY_PX_PER_MS } from '../map/useSheetDrag';
import { TRPCProvider } from '../../lib/trpc';
import {
  DEFAULT_SEARCH_SHEET_HEIGHT_PX,
  MapSearchSheet,
  computeSearchDetents,
  resolveSearchRelease,
  type SearchSheetDetent,
} from './MapSearchSheet';

/** Longer than the drag hook's velocity window, so a move reads as slow. */
const SLOW_MOVE_MS = 160;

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
  return (
    <>
      <output data-testid="path">{location.pathname}</output>
      <output data-testid="loc-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function locState(): unknown {
  const text = screen.getByTestId('loc-state').textContent;
  return text === null || text.length === 0 ? null : JSON.parse(text);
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

describe('computeSearchDetents', () => {
  it('rests half at 42% of the height and dismisses past 55%', () => {
    const metrics = computeSearchDetents(800);
    expect(metrics).toEqual({ height: 800, fullY: 0, halfY: 336, closeY: 440 });
  });

  it('falls back to the default height before the sheet is measured', () => {
    expect(computeSearchDetents(0).height).toBe(DEFAULT_SEARCH_SHEET_HEIGHT_PX);
    expect(computeSearchDetents(120).height).toBe(DEFAULT_SEARCH_SHEET_HEIGHT_PX);
  });
});

describe('resolveSearchRelease', () => {
  const metrics = computeSearchDetents(1000);
  const release = (current: SearchSheetDetent, currentOffsetY: number, velocityY = 0, dx = 0) =>
    resolveSearchRelease({ current, currentOffsetY, velocityY, dx, dy: currentOffsetY, metrics });

  it('snaps a moderate pull from full to half, and a short one back to full', () => {
    expect(release('full', 100)).toBe('full');
    expect(release('full', 0)).toBe('full');
    expect(release('full', metrics.halfY)).toBe('half');
    expect(release('full', metrics.halfY - 1)).toBe('half');
  });

  it('closes only past the dismiss line', () => {
    expect(release('full', metrics.closeY - 1)).toBe('half');
    expect(release('full', metrics.closeY)).toBe('close');
    expect(release('half', metrics.closeY - 1)).toBe('half');
    expect(release('half', metrics.closeY)).toBe('close');
  });

  it('goes back to full from half on a short upward pull', () => {
    expect(release('half', metrics.halfY - 40)).toBe('half');
    expect(release('half', 0)).toBe('full');
  });

  it('decides on a fast flick alone', () => {
    expect(release('full', 20, SHEET_VELOCITY_PX_PER_MS + 0.1)).toBe('close');
    expect(release('half', metrics.halfY, 0.9)).toBe('close');
    expect(release('half', metrics.halfY - 10, -0.9)).toBe('full');
  });

  it('ignores a horizontally dominant release', () => {
    expect(release('full', 20, 0.9, 200)).toBe('full');
  });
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

  it('applies a quick filter, keeps its label as searchText and opens the nearby half sheet', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    mapFilterStore.setAppliedQuery('牛肉麵');
    fireEvent.click(screen.getByRole('button', { name: '宵夜' }));

    await waitFor(() => expect(mapFilterStore.getState().quick).toBe('late'));
    expect(mapFilterStore.getState().searchText).toBe('宵夜');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    expect(screen.getByTestId('path')).toHaveTextContent('/');
    expect(locState()).toEqual({ openNearbyHalf: true });
  });

  it('renders a draggable sheet and its handle toggles full ⇄ half', () => {
    const { link } = createLink({});
    renderSheet({ link });

    const sheet = document.querySelector<HTMLElement>('.sheet.srch');
    expect(sheet).not.toBeNull();
    if (sheet === null) return;
    const metrics = computeSearchDetents(0);
    expect(sheet.className).toContain('bm-sheet-drag');
    expect(sheet.className).not.toContain('bm-srch-half');
    expect(sheet.style.transform).toBe(`translateY(${metrics.fullY}px)`);
    expect(document.querySelector('.bm-srch-sc')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '收合搜尋' }));
    expect(sheet.className).toContain('bm-srch-half');
    expect(sheet.style.transform).toBe(`translateY(${metrics.halfY}px)`);

    fireEvent.click(screen.getByRole('button', { name: '展開完整搜尋' }));
    expect(sheet.className).not.toContain('bm-srch-half');
    expect(sheet.style.transform).toBe(`translateY(${metrics.fullY}px)`);
  });

  it('slid down moderately, snaps to the half detent and stays open', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    const sheet = document.querySelector<HTMLElement>('.sheet.srch');
    const metrics = computeSearchDetents(0);
    const handle = screen.getByRole('button', { name: '收合搜尋' });
    const startY = 300;

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 0, clientY: startY });
    // The first move locks the drag (lock-compensated, so the sheet starts
    // at its rest offset); the pause keeps the release out of flick speed.
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: startY + 20 });
    await new Promise((resolve) => setTimeout(resolve, SLOW_MOVE_MS));
    const halfway = startY + metrics.halfY;
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: halfway });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 0, clientY: halfway });

    expect(sheet?.className).toContain('bm-srch-half');
    expect(sheet?.style.transform).toBe(`translateY(${metrics.halfY}px)`);
    expect(screen.getByTestId('path')).toHaveTextContent('/map-search');
  });

  it('pulled past the dismiss line, slides away and closes the search', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    mapFilterStore.setSearchText('牛肉');
    mapFilterStore.setAppliedQuery('牛肉');

    const sheet = document.querySelector<HTMLElement>('.sheet.srch');
    const metrics = computeSearchDetents(0);
    const handle = screen.getByRole('button', { name: '收合搜尋' });
    const startY = 300;

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 0, clientY: startY });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: startY + 20 });
    await new Promise((resolve) => setTimeout(resolve, SLOW_MOVE_MS));
    const dismissed = startY + metrics.closeY + 24;
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: dismissed });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 0, clientY: dismissed });

    // It glides fully off-screen (the same close target as SearchPanel's ×).
    expect(sheet?.style.transform).toBe(`translateY(${metrics.height}px)`);
    expect(mapFilterStore.getState().searchText).toBe('');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/), {
      timeout: 2000,
    });
  });

  it('clears searchText and appliedQuery and navigates home when the × button is clicked after typing', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '牛肉麵' } });
    expect(mapFilterStore.getState().searchText).toBe('牛肉麵');
    mapFilterStore.setAppliedQuery('牛肉麵');

    fireEvent.click(screen.getByRole('button', { name: '返回' }));

    expect(mapFilterStore.getState().searchText).toBe('');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
  });

  it('keeps searchText, sets cuisines, clears appliedQuery, records the recent search and opens the nearby half sheet when a cuisine is selected', async () => {
    const { link, calls } = createLink({
      searchData: (q) =>
        searchOutput({
          query: q,
          cuisines: [{ category: 'ramen', label: '拉麵', count: 3 }],
        }),
    });
    renderSheet({ link });

    // The recents heading only renders once signed in, which `remember` needs.
    expect(await screen.findByText('最近搜尋')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '拉麵' } });
    expect(mapFilterStore.getState().searchText).toBe('拉麵');
    mapFilterStore.setAppliedQuery('舊查詢');

    fireEvent.click(await screen.findByRole('button', { name: /拉麵/ }));

    expect(mapFilterStore.getState().searchText).toBe('拉麵');
    expect(mapFilterStore.getState().cuisines).toEqual(['ramen']);
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'places.addRecentSearch', input: { q: '拉麵' } }),
    );
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
    expect(locState()).toEqual({ openNearbyHalf: true });
  });

  it('clears searchText and appliedQuery and flies to a location when a location result is selected', async () => {
    const flyTo = vi.fn();
    const { link } = createLink({
      searchData: (q) =>
        searchOutput({
          query: q,
          locations: [
            { kind: 'zone', id: 'loc-1', name: '中原夜市', lat: 24.96, lng: 121.24, openCount: 5 },
          ],
        }),
    });
    renderSheet({ link, engines: { flyTo } });

    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '中原' } });
    expect(mapFilterStore.getState().searchText).toBe('中原');
    mapFilterStore.setAppliedQuery('中原');

    fireEvent.click(await screen.findByRole('button', { name: /中原夜市/ }));

    expect(mapFilterStore.getState().searchText).toBe('');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    expect(flyTo).toHaveBeenCalledWith(24.96, 121.24);
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
    expect(locState()).toBeNull();
  });

  it('sets searchText to the quick-filter label and clears appliedQuery when a quick filter is clicked', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    // A preserved searchText (e.g. after returning from a place detail) with
    // the recents/quick panel showing: clicking a quick filter replaces it
    // with the filter's label.
    mapFilterStore.setSearchText('牛肉');
    mapFilterStore.setAppliedQuery('牛肉');
    expect(mapFilterStore.getState().searchText).toBe('牛肉');

    fireEvent.click(screen.getByRole('button', { name: '宵夜' }));

    expect(mapFilterStore.getState().searchText).toBe('宵夜');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() => expect(mapFilterStore.getState().quick).toBe('late'));
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
    expect(locState()).toEqual({ openNearbyHalf: true });
  });

  it('submitting a free-text query sets appliedQuery, keeps searchText, records the recent search and opens the nearby half sheet', async () => {
    const { link, calls } = createLink({});
    renderSheet({ link });

    // The recents heading only renders once signed in, which `remember` needs.
    expect(await screen.findByText('最近搜尋')).toBeInTheDocument();

    const input = screen.getByLabelText('搜尋');
    fireEvent.change(input, { target: { value: '牛肉麵' } });
    const form = input.closest('form');
    expect(form).not.toBeNull();
    if (form === null) return;
    fireEvent.submit(form);

    expect(mapFilterStore.getState().appliedQuery).toBe('牛肉麵');
    expect(mapFilterStore.getState().searchText).toBe('牛肉麵');
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'places.addRecentSearch', input: { q: '牛肉麵' } }),
    );
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
    expect(locState()).toEqual({ openNearbyHalf: true });
  });

  it('submitting an exact cuisine name sets cuisines, keeps searchText, clears appliedQuery and opens the nearby half sheet', async () => {
    const { link, calls } = createLink({
      searchData: (q) =>
        searchOutput({
          query: q,
          cuisines: [{ category: 'ramen', label: '拉麵', count: 3 }],
        }),
    });
    renderSheet({ link });

    // The recents heading only renders once signed in, which `remember` needs.
    expect(await screen.findByText('最近搜尋')).toBeInTheDocument();

    const input = screen.getByLabelText('搜尋');
    fireEvent.change(input, { target: { value: '拉麵' } });
    mapFilterStore.setAppliedQuery('舊查詢');
    const form = input.closest('form');
    expect(form).not.toBeNull();
    if (form === null) return;
    fireEvent.submit(form);

    expect(mapFilterStore.getState().cuisines).toEqual(['ramen']);
    expect(mapFilterStore.getState().searchText).toBe('拉麵');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'places.addRecentSearch', input: { q: '拉麵' } }),
    );
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/));
    expect(locState()).toEqual({ openNearbyHalf: true });
  });

  it('clears searchText and appliedQuery when dismissed by dragging past the dismiss line', async () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '牛肉' } });
    expect(mapFilterStore.getState().searchText).toBe('牛肉');
    mapFilterStore.setAppliedQuery('牛肉');

    const sheet = document.querySelector<HTMLElement>('.sheet.srch');
    const metrics = computeSearchDetents(0);
    const handle = screen.getByRole('button', { name: '收合搜尋' });
    const startY = 300;

    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 0, clientY: startY });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: startY + 20 });
    await new Promise((resolve) => setTimeout(resolve, SLOW_MOVE_MS));
    const dismissed = startY + metrics.closeY + 24;
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0, clientY: dismissed });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 0, clientY: dismissed });

    expect(sheet?.style.transform).toBe(`translateY(${metrics.height}px)`);
    expect(mapFilterStore.getState().searchText).toBe('');
    expect(mapFilterStore.getState().appliedQuery).toBe('');
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/), {
      timeout: 2000,
    });
  });

  it('keeps v5’s non-draggable handle under ?parity=1', () => {
    document.documentElement.dataset.parity = '1';
    try {
      const { link } = createLink({});
      renderSheet({ link });

      const sheet = document.querySelector<HTMLElement>('.sheet.srch');
      expect(sheet).not.toBeNull();
      expect(sheet?.className).not.toContain('bm-sheet-drag');
      expect(sheet?.className).not.toContain('bm-srch-detents');
      expect(sheet?.querySelector('.handle')?.tagName).toBe('SPAN');
      expect(screen.queryByRole('button', { name: '收合搜尋' })).toBeNull();
    } finally {
      delete document.documentElement.dataset.parity;
    }
  });
});
