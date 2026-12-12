import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { NearbyOutput, PicksOutput, PlaceSummary, SearchOutput } from '@bitemap/shared';

import { mapFilterStore } from '../../map/filters';
import { MapContext, type MapEngine } from '../../map/MapContext';
import { TRPCProvider } from '../../lib/trpc';
import {
  MapHalfSheet,
  computeNearbyDetents,
  resolveNearbySnap,
  type NearbyDetentMetrics,
} from './MapHalfSheet';

interface Call {
  path: string;
  input: unknown;
}

function place(name: string, overrides: Partial<PlaceSummary> = {}): PlaceSummary {
  return {
    id: `p-${name}`,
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
    ...overrides,
  };
}

function picksOutput(items: PicksOutput['items']): PicksOutput {
  return { slot: 'lunch', slotZh: '午餐', header: '依再訪率', items };
}

function nearbyPage(all: PlaceSummary[], input: unknown): NearbyOutput {
  const record = (input ?? {}) as { cursor?: string; limit?: number };
  const limit = record.limit ?? all.length;
  const start = record.cursor === undefined ? 0 : Number(record.cursor);
  const items = all.slice(start, start + limit);
  return {
    items,
    nextCursor: start + limit < all.length ? String(start + limit) : null,
    total: all.length,
  };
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

function createLink(options: {
  picksItems?: PicksOutput['items'];
  nearbyItems?: PlaceSummary[];
  searchItems?: SearchOutput['places'];
}): {
  link: TRPCLink<AppRouter>;
  calls: Call[];
} {
  const calls: Call[] = [];
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    calls.push({ path, input });
    return observable<{ result: { data: unknown } }>((observer) => {
      if (path === 'places.picks') {
        observer.next({ result: { data: picksOutput(options.picksItems ?? []) } });
      } else if (path === 'places.nearby') {
        observer.next({ result: { data: nearbyPage(options.nearbyItems ?? [], input) } });
      } else if (path === 'places.search') {
        const q = (input as { q?: string }).q ?? '';
        observer.next({
          result: { data: searchOutput({ query: q, places: options.searchItems ?? [] }) },
        });
      } else if (path === 'places.recentSearches') {
        observer.next({ result: { data: [] } });
      } else if (path === 'places.favorites') {
        observer.next({ result: { data: { items: [] } } });
      } else {
        observer.next({ result: { data: { ok: true } } });
      }
      observer.complete();
    });
  };
  return { link, calls };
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

function renderSheet(options: {
  link: TRPCLink<AppRouter>;
  entry?: string;
  embedded?: boolean;
}): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [options.link] });
  const ui: ReactElement = (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MapContext.Provider value={baseEngine}>
          <MemoryRouter initialEntries={[options.entry ?? '/map-half']}>
            <MapHalfSheet embedded={options.embedded} />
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

function nearbyCalls(calls: Call[]): Array<Record<string, unknown>> {
  return calls
    .filter((call) => call.path === 'places.nearby')
    .map((call) => call.input as Record<string, unknown>);
}

function searchCalls(calls: Call[]): Array<Record<string, unknown>> {
  return calls
    .filter((call) => call.path === 'places.search')
    .map((call) => call.input as Record<string, unknown>);
}

beforeEach(() => {
  mapFilterStore.reset();
  signedInFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('computeNearbyDetents', () => {
  it('places full at 0, half at 44% and peek 128 px from the bottom (floored at halfY + 80)', () => {
    expect(computeNearbyDetents(760)).toEqual({ fullY: 0, halfY: 334, peekY: 632 });
    expect(computeNearbyDetents(810)).toEqual({ fullY: 0, halfY: 356, peekY: 682 });
    expect(computeNearbyDetents(1000)).toEqual({ fullY: 0, halfY: 440, peekY: 872 });
    expect(computeNearbyDetents(300)).toEqual({ fullY: 0, halfY: 132, peekY: 212 });
  });

  it('falls back to the 760 px default at or below 200 px', () => {
    const fallback = computeNearbyDetents(760);
    expect(computeNearbyDetents(0)).toEqual(fallback);
    expect(computeNearbyDetents(200)).toEqual(fallback);
    expect(computeNearbyDetents(-50)).toEqual(fallback);
    expect(computeNearbyDetents(201)).toEqual({ fullY: 0, halfY: 88, peekY: 168 });
  });
});

describe('resolveNearbySnap', () => {
  const metrics: NearbyDetentMetrics = { fullY: 0, halfY: 440, peekY: 670 };
  const snap = (
    current: 'full' | 'half' | 'peek',
    currentOffsetY: number,
    velocityY = 0,
    dx = 0,
    dy = 0,
  ) => resolveNearbySnap({ current, currentOffsetY, velocityY, dx, dy, metrics });

  it('settles a slow drag on the nearest stop', () => {
    expect(snap('peek', 660)).toBe('peek');
    expect(snap('peek', 430)).toBe('half');
    expect(snap('half', 100)).toBe('full');
    expect(snap('full', 600)).toBe('peek');
    expect(snap('full', 0)).toBe('full');
    // Exactly at the velocity line is still a slow drag.
    expect(snap('full', 0, 0.35)).toBe('full');
    expect(snap('peek', 670, -0.35)).toBe('peek');
  });

  it('snaps back on a horizontally dominant release', () => {
    expect(snap('half', 600, 0, 100, 50)).toBe('half');
    expect(snap('half', 600, -1, 100, 50)).toBe('half');
    expect(snap('peek', 0, -1, -80, 40)).toBe('peek');
  });

  it('flicks up at least one stop and never below current', () => {
    expect(snap('peek', 670, -1)).toBe('half');
    expect(snap('half', 440, -0.36)).toBe('full');
    expect(snap('full', 0, -1)).toBe('full');
    expect(snap('half', 500, -2)).toBe('full');
    // Projection lands nearest peek, but an up flick never settles lower.
    expect(snap('half', 650, -0.4)).toBe('half');
  });

  it('flicks down at least one stop and never above current', () => {
    expect(snap('full', 0, 1)).toBe('half');
    expect(snap('half', 440, 0.36)).toBe('peek');
    expect(snap('peek', 670, 1)).toBe('peek');
    expect(snap('full', 100, 2)).toBe('half');
    // Projection lands nearest full, but a down flick never settles higher.
    expect(snap('half', 100, 0.5)).toBe('half');
  });
});

describe('<MapHalfSheet />', () => {
  it('renders nearby head, sort chips, advanced button and picks without duplicate search or filter chips', async () => {
    const { link } = createLink({
      picksItems: [{ place: place('精選小館'), hint: '附近好評' }],
      nearbyItems: [place('巷口咖哩', { category: 'curry' })],
    });
    renderSheet({ link });

    expect(screen.queryByLabelText('搜尋')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '今天吃什麼' })).not.toBeInTheDocument();
    expect(screen.queryByText('隨機')).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: '營業中' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '全部' })).not.toBeInTheDocument();
    for (const zh of ['早餐', '便當', '麵食', '小吃', '甜點', '拉麵', '咖哩', '咖啡', '飲料']) {
      expect(screen.queryByRole('button', { name: zh }), zh).not.toBeInTheDocument();
    }

    expect(screen.getByRole('heading', { name: '附近餐廳' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /返回地圖/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '推薦' })).toHaveAttribute('aria-pressed', 'true');
    for (const zh of ['距離最近', '再訪率最高', '價格最低']) {
      expect(screen.getByRole('button', { name: zh }), zh).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: /進階篩選/ })).toBeInTheDocument();

    const picksToggle = screen.getByRole('button', { name: /今日精選/ });
    expect(picksToggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('精選小館')).toBeInTheDocument();
    expect(screen.getByText(/附近好評/)).toBeInTheDocument();

    expect(await screen.findByText('巷口咖哩')).toBeInTheDocument();
    expect(screen.getByText('共 1 家符合條件')).toBeInTheDocument();
    // First render in the file pays the cold-start cost; under parallel
    // workers on a shared machine that can exceed the 5 s default.
  }, 30_000);

  it('toggles cuisine chips as multi-select, and 全部 clears cuisines without changing openNow', () => {
    const { link } = createLink({});
    renderSheet({ link, entry: '/map-half?focus=search' });

    // Turn the open-now chip off first, so 全部 is proven not to touch it.
    fireEvent.click(screen.getByRole('button', { name: '營業中' }));
    expect(mapFilterStore.getState().openNow).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '拉麵' }));
    expect(mapFilterStore.getState().cuisines).toEqual(['ramen']);
    expect(screen.getByRole('button', { name: '拉麵' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: '咖哩' }));
    expect(mapFilterStore.getState().cuisines).toEqual(['ramen', 'curry']);
    expect(screen.getByRole('button', { name: '咖哩' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '拉麵' }));
    expect(mapFilterStore.getState().cuisines).toEqual(['curry']);
    expect(screen.getByRole('button', { name: '拉麵' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    expect(mapFilterStore.getState().cuisines).toEqual([]);
    expect(mapFilterStore.getState().openNow).toBe(false);
    expect(screen.getByRole('button', { name: '全部' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('collapses and expands the 今日精選 picks row', async () => {
    const { link } = createLink({
      picksItems: [{ place: place('精選小館'), hint: '附近好評' }],
    });
    renderSheet({ link });

    expect(await screen.findByText('精選小館')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /今日精選/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('精選小館')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('精選小館')).toBeInTheDocument();
  });

  it('updates the store sort and sends it to places.nearby when a sort chip is clicked', async () => {
    const { link, calls } = createLink({ nearbyItems: [place('巷口咖哩')] });
    renderSheet({ link });

    await waitFor(() =>
      expect(nearbyCalls(calls).some((input) => input.sort === 'recommended')).toBe(true),
    );
    expect(nearbyCalls(calls)[0]).toMatchObject({
      lat: 24.957,
      lng: 121.24,
      openNow: true,
      sort: 'recommended',
    });

    fireEvent.click(screen.getByRole('button', { name: '距離最近' }));
    expect(mapFilterStore.getState().sort).toBe('distance');
    expect(screen.getByRole('button', { name: '距離最近' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await waitFor(() =>
      expect(nearbyCalls(calls).some((input) => input.sort === 'distance')).toBe(true),
    );
    expect(nearbyCalls(calls).at(-1)).toMatchObject({
      lat: 24.957,
      lng: 121.24,
      openNow: true,
      sort: 'distance',
    });

    fireEvent.click(screen.getByRole('button', { name: '再訪率最高' }));
    expect(mapFilterStore.getState().sort).toBe('revisit');
    await waitFor(() =>
      expect(nearbyCalls(calls).some((input) => input.sort === 'revisit')).toBe(true),
    );
  });

  it('shows every advanced-filter section and option in the dialog', () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.click(screen.getByRole('button', { name: /進階篩選/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const dlg = within(dialog);

    expect(dlg.getByRole('heading', { name: '進階篩選' })).toBeInTheDocument();
    for (const title of ['每人預算', '步行距離', '營業狀態', '店家特色']) {
      expect(dlg.getByRole('heading', { name: title }), title).toBeInTheDocument();
    }
    for (const label of ['$100 內', '$200 內', '$300 內']) {
      expect(dlg.getByRole('button', { name: label }), label).toBeInTheDocument();
    }
    expect(dlg.getAllByRole('button', { name: '不限' })).toHaveLength(2);
    for (const label of ['5 分內', '10 分內', '15 分內']) {
      expect(dlg.getByRole('button', { name: label }), label).toBeInTheDocument();
    }
    expect(dlg.getByRole('switch', { name: '只看營業中' })).toHaveAttribute('aria-checked', 'true');
    for (const zh of ['一個人吃 OK', '不用排隊', '可以久坐', '有插座', '適合聚餐', '學生價']) {
      expect(dlg.getByRole('button', { name: zh }), zh).toBeInTheDocument();
    }
  });

  it('discards draft changes on Escape without touching the applied filters', () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.click(screen.getByRole('button', { name: /進階篩選/ }));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.click(dlg.getByRole('button', { name: '$200 內' }));
    fireEvent.click(dlg.getByRole('button', { name: '10 分內' }));
    fireEvent.click(dlg.getByRole('button', { name: '有插座' }));
    fireEvent.click(dlg.getByRole('switch', { name: '只看營業中' }));
    // Draft only: nothing has committed yet.
    expect(dlg.getByRole('button', { name: '$200 內' })).toHaveAttribute('aria-pressed', 'true');
    expect(mapFilterStore.getState()).toMatchObject({
      openNow: true,
      advanced: { priceMax: null, walkMaxMin: null, tags: [] },
    });

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mapFilterStore.getState()).toMatchObject({
      openNow: true,
      advanced: { priceMax: null, walkMaxMin: null, tags: [] },
    });

    // Reopening starts again from the applied filters, proving the draft
    // edits above were discarded rather than merely hidden.
    fireEvent.click(screen.getByRole('button', { name: /進階篩選/ }));
    const reopened = within(screen.getByRole('dialog'));
    expect(reopened.getByRole('button', { name: '$200 內' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(reopened.getByRole('button', { name: '有插座' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(reopened.getByRole('switch', { name: '只看營業中' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('commits the draft to the store on 套用篩選', async () => {
    const { link, calls } = createLink({});
    renderSheet({ link });

    fireEvent.click(screen.getByRole('button', { name: /進階篩選/ }));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.click(dlg.getByRole('button', { name: '$200 內' }));
    fireEvent.click(dlg.getByRole('button', { name: '15 分內' }));
    // Click tags in reverse catalog order; the store keeps catalog order.
    fireEvent.click(dlg.getByRole('button', { name: '學生價' }));
    fireEvent.click(dlg.getByRole('button', { name: '有插座' }));
    fireEvent.click(dlg.getByRole('switch', { name: '只看營業中' }));
    expect(mapFilterStore.getState().advanced.priceMax).toBeNull();

    fireEvent.click(dlg.getByRole('button', { name: '套用篩選' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mapFilterStore.getState()).toMatchObject({
      openNow: false,
      advanced: { priceMax: 200, walkMaxMin: 15, tags: ['socket', 'student_price'] },
    });
    await waitFor(() =>
      expect(
        nearbyCalls(calls).some(
          (input) =>
            input.priceMax === 200 &&
            input.walkMaxMin === 15 &&
            JSON.stringify(input.tags) === JSON.stringify(['socket', 'student_price']),
        ),
      ).toBe(true),
    );
    const applied = nearbyCalls(calls).find((input) => input.priceMax === 200);
    expect(applied).not.toHaveProperty('openNow');
  });

  it('clears draft budget, walk and tags on 重設 without committing them', () => {
    const { link } = createLink({});
    renderSheet({ link });

    fireEvent.click(screen.getByRole('button', { name: /進階篩選/ }));
    const dlg = within(screen.getByRole('dialog'));
    fireEvent.click(dlg.getByRole('button', { name: '$300 內' }));
    fireEvent.click(dlg.getByRole('button', { name: '15 分內' }));
    fireEvent.click(dlg.getByRole('button', { name: '可以久坐' }));
    fireEvent.click(dlg.getByRole('switch', { name: '只看營業中' }));

    fireEvent.click(dlg.getByRole('button', { name: '重設' }));

    expect(dlg.getByRole('button', { name: '$300 內' })).toHaveAttribute('aria-pressed', 'false');
    expect(dlg.getByRole('button', { name: '15 分內' })).toHaveAttribute('aria-pressed', 'false');
    expect(dlg.getByRole('button', { name: '可以久坐' })).toHaveAttribute('aria-pressed', 'false');
    const unlimited = dlg.getAllByRole('button', { name: '不限' });
    expect(unlimited).toHaveLength(2);
    for (const button of unlimited) {
      expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    // 重設 only edits the draft: applied filters are still the defaults, and
    // the draft openNow toggle is not part of what 重設 clears.
    expect(dlg.getByRole('switch', { name: '只看營業中' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(mapFilterStore.getState()).toMatchObject({
      openNow: true,
      advanced: { priceMax: null, walkMaxMin: null, tags: [] },
    });

    // Applying after 重設 therefore commits cleared caps and tags.
    fireEvent.click(dlg.getByRole('button', { name: '套用篩選' }));
    expect(mapFilterStore.getState()).toMatchObject({
      openNow: false,
      advanced: { priceMax: null, walkMaxMin: null, tags: [] },
    });
  });

  it('renders five-tier rows and the social line only when social is non-null', async () => {
    const { link } = createLink({
      nearbyItems: [
        place('巷口咖哩', {
          category: 'curry',
          closesAt: '21:00',
          walkMin: 6,
          priceMin: 120,
          priceMax: 200,
          revisit: { rate: 0.78, visitors: 64 },
          social: '小美想約飯',
        }),
        place('無訪麵店', {
          category: 'noodles',
          closesAt: '20:00',
          walkMin: 3,
          priceMin: 100,
          priceMax: 150,
          revisit: null,
          social: null,
        }),
      ],
    });
    renderSheet({ link });

    expect(await screen.findByText('巷口咖哩')).toBeInTheDocument();
    expect(await screen.findByText('無訪麵店')).toBeInTheDocument();
    const rowA = screen.getByRole('button', { name: /巷口咖哩/ });
    const rowB = screen.getByRole('button', { name: /無訪麵店/ });

    // Tier 1: the name. Tiers 2-4: status, cuisine/price/walk, revisit.
    // Tier 5: the social pill, present only on row A.
    expect(rowA.textContent).toContain('巷口咖哩');
    expect(rowA.textContent).toContain('營業中');
    expect(rowA.textContent).toContain('至 21:00');
    expect(rowA.textContent).toContain('咖哩 · $120–200 · 步行 6 分');
    expect(rowA.textContent).toContain('再訪 78%（64 人）');
    expect(rowA.querySelectorAll('small')).toHaveLength(4);
    expect(rowA.querySelector('.bm-revisit-line')?.textContent).toContain('再訪');
    const socialA = rowA.querySelector('.bm-social-pill');
    expect(socialA).not.toBeNull();
    expect(socialA?.textContent).toContain('小美想約飯');

    expect(rowB.textContent).toContain('無訪麵店');
    expect(rowB.textContent).toContain('麵食 · $100–150 · 步行 3 分');
    expect(rowB.textContent).not.toContain('再訪');
    expect(rowB.querySelectorAll('small')).toHaveLength(2);
    expect(rowB.querySelector('.bm-revisit-line')).toBeNull();
    expect(rowB.querySelector('.bm-social-pill')).toBeNull();
    expect(rowB.querySelector('.social')).toBeNull();
  });

  it('renders the search bar in focus=search mode and keeps 返回地圖 visible while typing', () => {
    const { link } = createLink({});
    renderSheet({ link, entry: '/map-half?focus=search' });

    const input = screen.getByLabelText('搜尋');
    expect(input).toHaveAttribute('placeholder', '想吃什麼？搜尋店名、料理、地點');
    expect(screen.getByRole('button', { name: '今天吃什麼' })).toHaveTextContent('隨機');

    expect(screen.getByRole('button', { name: /返回地圖/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('搜尋'), { target: { value: '牛麵' } });

    expect(mapFilterStore.getState().searchText).toBe('牛麵');
    expect(screen.getByRole('button', { name: /返回地圖/ })).toBeInTheDocument();
    // Typing swaps the nearby controls for search results.
    expect(screen.queryByRole('button', { name: '距離最近' })).not.toBeInTheDocument();
  });

  it('paginates the nearby list with 上一頁 and 下一頁', async () => {
    const nearbyItems = Array.from({ length: 12 }, (_, index) => place(`店家${index + 1}`));
    const { link, calls } = createLink({ nearbyItems });
    renderSheet({ link });

    expect(await screen.findByText('第 1 / 2 頁')).toBeInTheDocument();
    expect(screen.getByText('店家1')).toBeInTheDocument();
    expect(screen.queryByText('店家11')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '上一頁' })).toBeDisabled();
    expect(
      nearbyCalls(calls).some((input) => input.limit === 10 && input.cursor === undefined),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '下一頁' }));

    expect(await screen.findByText('第 2 / 2 頁')).toBeInTheDocument();
    expect(screen.getByText('店家11')).toBeInTheDocument();
    expect(screen.queryByText('店家1')).not.toBeInTheDocument();
    expect(nearbyCalls(calls).some((input) => input.limit === 10 && input.cursor === '10')).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: '上一頁' }));

    expect(await screen.findByText('第 1 / 2 頁')).toBeInTheDocument();
    expect(screen.getByText('店家1')).toBeInTheDocument();
    expect(screen.queryByText('店家11')).not.toBeInTheDocument();
  });

  it('starts at peek by default and cycles handle taps peek -> half -> peek -> half', () => {
    const { link } = createLink({});
    renderSheet({ link });

    const sheet = screen.getByRole('heading', { name: '附近餐廳' }).closest('.sheet');
    expect(sheet).not.toBeNull();
    expect(sheet?.className).toContain('bm-sheet-detents');
    expect(sheet?.className).not.toContain('bm-half-full');
    // jsdom has no measured height, so the 760 px fallback gives peek at 632 px.
    expect((sheet as HTMLElement).style.transform).toBe('translateY(632px)');
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展開一半' }));
    expect(screen.getByRole('button', { name: '收合為預覽' })).toBeInTheDocument();
    expect((sheet as HTMLElement).style.transform).toBe('translateY(334px)');

    fireEvent.click(screen.getByRole('button', { name: '收合為預覽' }));
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();
    expect((sheet as HTMLElement).style.transform).toBe('translateY(632px)');

    fireEvent.click(screen.getByRole('button', { name: '展開一半' }));
    expect(screen.getByRole('button', { name: '收合為預覽' })).toBeInTheDocument();
  });

  it('starts at full from focus=search, and a handle tap collapses to half', () => {
    const { link } = createLink({});
    renderSheet({ link, entry: '/map-half?focus=search' });

    const sheet = screen.getByRole('heading', { name: '附近餐廳' }).closest('.sheet');
    expect(sheet?.className).toContain('bm-half-full');
    expect((sheet as HTMLElement).style.transform).toBe('translateY(0px)');
    expect(screen.getByRole('button', { name: '收合一半' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '收合一半' }));
    expect(screen.getByRole('button', { name: '收合為預覽' })).toBeInTheDocument();
    expect((sheet as HTMLElement).style.transform).toBe('translateY(334px)');
  });

  it('starts at full from the favorites view', () => {
    const { link } = createLink({});
    renderSheet({ link, entry: '/map-half?view=favorites' });
    expect(screen.getByRole('button', { name: '收合一半' })).toBeInTheDocument();
  });

  it('embedded at peek hides 返回地圖, and its 收合 button returns to peek', () => {
    const { link } = createLink({});
    renderSheet({ link, entry: '/', embedded: true });

    expect(screen.getByRole('heading', { name: '附近餐廳' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /返回地圖/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^收合$/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展開一半' }));
    expect(screen.getByRole('button', { name: /^收合$/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^收合$/ }));
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^收合$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /返回地圖/ })).not.toBeInTheDocument();
  });

  it('standalone at peek still shows 返回地圖', () => {
    const { link } = createLink({});
    renderSheet({ link });
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /返回地圖/ })).toBeInTheDocument();
  });

  it('embedded with cuisines and search text opens at half with the nearby list, no search panel, no picks', async () => {
    mapFilterStore.setCuisines(['ramen']);
    mapFilterStore.setSearchText('拉麵');
    const { link, calls } = createLink({
      picksItems: [{ place: place('精選小館'), hint: '附近好評' }],
      nearbyItems: [place('巷口拉麵')],
    });
    renderSheet({ link, entry: '/', embedded: true });

    const sheet = screen.getByRole('heading', { name: '附近餐廳' }).closest('.sheet');
    expect(sheet).not.toBeNull();
    expect(sheet?.className).not.toContain('bm-half-full');
    expect((sheet as HTMLElement).style.transform).toBe('translateY(334px)');
    expect(screen.getByRole('button', { name: '收合為預覽' })).toBeInTheDocument();

    expect(await screen.findByText('巷口拉麵')).toBeInTheDocument();
    expect(screen.getByText('共 1 家符合條件')).toBeInTheDocument();
    expect(screen.queryByLabelText('搜尋')).not.toBeInTheDocument();
    expect(searchCalls(calls)).toEqual([]);
    expect(screen.queryByRole('button', { name: /今日精選/ })).not.toBeInTheDocument();
    expect(screen.queryByText('精選小館')).not.toBeInTheDocument();
  });

  it('embedded collapses to peek and restores 今日精選 when the search is cleared', async () => {
    mapFilterStore.setCuisines(['ramen']);
    mapFilterStore.setSearchText('拉麵');
    const { link } = createLink({
      picksItems: [{ place: place('精選小館'), hint: '附近好評' }],
      nearbyItems: [place('巷口拉麵')],
    });
    renderSheet({ link, entry: '/', embedded: true });

    expect(await screen.findByText('巷口拉麵')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /今日精選/ })).not.toBeInTheDocument();

    act(() => {
      mapFilterStore.clearSearch();
    });

    const sheet = screen.getByRole('heading', { name: '附近餐廳' }).closest('.sheet');
    await waitFor(() => expect((sheet as HTMLElement).style.transform).toBe('translateY(632px)'));
    expect(screen.getByRole('button', { name: '展開一半' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /今日精選/ })).toBeInTheDocument();
    expect(await screen.findByText('精選小館')).toBeInTheDocument();
  });

  it('embedded with an applied query searches places.search and lists the hits at half', async () => {
    mapFilterStore.setAppliedQuery('牛肉麵');
    const { link, calls } = createLink({
      nearbyItems: [place('不應出現的附近店')],
      searchItems: [
        { ...place('巷口牛肉麵'), matchClass: 'exact' },
        { ...place('牛肉麵館'), matchClass: 'exact' },
      ],
    });
    renderSheet({ link, entry: '/', embedded: true });

    const sheet = screen.getByRole('heading', { name: '附近餐廳' }).closest('.sheet');
    expect(sheet).not.toBeNull();
    expect(sheet?.className).not.toContain('bm-half-full');
    expect((sheet as HTMLElement).style.transform).toBe('translateY(334px)');
    expect(screen.getByRole('button', { name: '收合為預覽' })).toBeInTheDocument();

    expect(await screen.findByText('巷口牛肉麵')).toBeInTheDocument();
    expect(screen.getByText('牛肉麵館')).toBeInTheDocument();
    expect(screen.getByText('共 2 家符合條件')).toBeInTheDocument();
    expect(screen.queryByText('不應出現的附近店')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /今日精選/ })).not.toBeInTheDocument();
    expect(nearbyCalls(calls)).toEqual([]);
    expect(searchCalls(calls).some((input) => input.q === '牛肉麵')).toBe(true);
    expect(searchCalls(calls)[0]).toMatchObject({ q: '牛肉麵', lat: 24.957, lng: 121.24 });
  });
});
