/**
 * `MapDiceSheet` roll behaviour: one frozen `places.dice` call per roll
 * (GPS/places refreshes mid-roll must not re-ask), the flatten-at-current-
 * zoom -> viewport-scoped decelerating roulette -> 2D lock-on flow, the
 * widened nearby fallback for empty viewports, reroll exclusion, camera
 * restore on close, store-row navigation, and the reduced-motion path.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';
import type { DiceOutput, PlaceSummary } from '@bitemap/shared';

import { playSfx } from '../../lib/audio';
import { TRPCProvider } from '../../lib/trpc';
import { mapFilterStore } from '../../map/filters';
import { MapContext, type MapEngine, type MapPlace } from '../../map/MapContext';
import { MapDiceSheet } from './MapDiceSheet';

vi.mock('../../lib/audio', () => ({ playSfx: vi.fn() }));

const ORIGIN = { lat: 24.9572, lng: 121.2404 };

interface EaseOptionsLike {
  center?: [number, number];
  zoom?: number;
  pitch?: number;
  bearing?: number;
  padding?: { top: number; bottom: number; left: number; right: number };
  duration?: number;
}

/** Minimal MapLibre stand-in: applies ease/jump targets instantly and
 *  fires `move`, projects linearly around the current centre. */
class MockMap {
  center: [number, number] = [ORIGIN.lng, ORIGIN.lat];
  zoom = 18.2;
  pitch = 50;
  bearing = 0;
  handlers = new Map<string, Set<() => void>>();

  easeTo = vi.fn((opts: EaseOptionsLike) => {
    this.apply(opts);
    this.fireMove();
  });

  jumpTo = vi.fn((opts: EaseOptionsLike) => {
    this.apply(opts);
    this.fireMove();
  });

  getZoom = vi.fn(() => this.zoom);
  getPitch = vi.fn(() => this.pitch);
  getBearing = vi.fn(() => this.bearing);
  getCenter = vi.fn(() => ({ lng: this.center[0], lat: this.center[1] }));

  /** A fixed ±0.005° box on the origin: 甲乙丙丁 inside, 遠店 outside. */
  getBounds = vi.fn(() => ({
    getSouthWest: () => ({ lat: ORIGIN.lat - 0.005, lng: ORIGIN.lng - 0.005 }),
    getNorthEast: () => ({ lat: ORIGIN.lat + 0.005, lng: ORIGIN.lng + 0.005 }),
  }));

  project = vi.fn(([lng, lat]: [number, number]) => {
    const pxPerDeg = (256 * 2 ** this.zoom) / 360;
    return {
      x: 197 + (lng - this.center[0]) * pxPerDeg,
      y: 426 - (lat - this.center[1]) * pxPerDeg,
    };
  });

  getContainer = vi.fn(
    () =>
      ({
        getBoundingClientRect: () => ({
          x: 0,
          y: 0,
          width: 394,
          height: 852,
          top: 0,
          left: 0,
          right: 394,
          bottom: 852,
          toJSON: () => ({}),
        }),
      }) as unknown as HTMLElement,
  );

  on = vi.fn((type: string, handler: () => void) => {
    const set = this.handlers.get(type) ?? new Set<() => void>();
    set.add(handler);
    this.handlers.set(type, set);
  });

  off = vi.fn((type: string, handler: () => void) => {
    this.handlers.get(type)?.delete(handler);
  });

  private apply(opts: EaseOptionsLike): void {
    if (opts.center !== undefined) this.center = opts.center;
    if (opts.zoom !== undefined) this.zoom = opts.zoom;
    if (opts.pitch !== undefined) this.pitch = opts.pitch;
    if (opts.bearing !== undefined) this.bearing = opts.bearing;
  }

  private fireMove(): void {
    for (const handler of this.handlers.get('move') ?? []) handler();
  }
}

function mapPlace(id: string, name: string, dLat: number, dLng: number): MapPlace {
  return {
    id,
    name,
    category: 'noodles',
    lat: ORIGIN.lat + dLat,
    lng: ORIGIN.lng + dLng,
    open: true,
    closesAt: null,
    score: 3,
    walkMin: 5,
  };
}

const PLACE_A = mapPlace('p-a', '甲店', 0.0012, 0.0008);
const PLACE_B = mapPlace('p-b', '乙店', -0.0015, 0.0012);
const PLACE_C = mapPlace('p-c', '丙店', 0.0025, -0.0018);
const PLACE_D = mapPlace('p-d', '丁店', -0.003, -0.002);
const PLACE_FAR = mapPlace('p-far', '遠店', 0.02, 0.02);
const ALL_PLACES = [PLACE_A, PLACE_B, PLACE_C, PLACE_D, PLACE_FAR];
/** The rect `MockMap.getBounds` reports (see its definition). */
const MOCK_BOUNDS = {
  minLat: ORIGIN.lat - 0.005,
  maxLat: ORIGIN.lat + 0.005,
  minLng: ORIGIN.lng - 0.005,
  maxLng: ORIGIN.lng + 0.005,
};

function summaryOf(place: MapPlace): PlaceSummary {
  return {
    id: place.id,
    name: place.name,
    category: 'noodles',
    lat: place.lat,
    lng: place.lng,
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

function diceOutput(place: MapPlace | null): DiceOutput {
  return { place: place === null ? null : summaryOf(place), poolSize: 9, widened: false };
}

interface DiceCall {
  input: Record<string, unknown>;
}

function createDiceLink(outputs: DiceOutput[]): {
  link: TRPCLink<AppRouter>;
  calls: DiceCall[];
} {
  const calls: DiceCall[] = [];
  let index = 0;
  const link: TRPCLink<AppRouter> = () => (opts) => {
    const path = opts.op.path;
    const input = opts.op.input;
    return observable<{ result: { data: unknown } }>((observer) => {
      if (path === 'places.dice') {
        calls.push({ input: (input ?? {}) as Record<string, unknown> });
        const output = outputs[Math.min(index, outputs.length - 1)] as DiceOutput;
        index += 1;
        observer.next({ result: { data: output } });
      } else {
        observer.next({ result: { data: { ok: true } } });
      }
      observer.complete();
    });
  };
  return { link, calls };
}

interface Harness {
  map: MockMap;
  selectPlace: ReturnType<typeof vi.fn<(id: string | null) => void>>;
  engine: (overrides?: Partial<MapEngine>) => MapEngine;
  ui: (engine: MapEngine) => ReactElement;
}

function createHarness(link: TRPCLink<AppRouter>): Harness {
  const map = new MockMap();
  const selectPlace = vi.fn<(id: string | null) => void>();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const client = createTRPCClient<AppRouter>({ links: [link] });
  const engine = (overrides: Partial<MapEngine> = {}): MapEngine => ({
    map: map as unknown as MapEngine['map'],
    mapReady: true,
    mode: 'home',
    styleMode: 'light',
    places: ALL_PLACES,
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
    openCount: ALL_PLACES.length,
    locate: () => {},
    flyTo: () => {},
    selectedPlaceId: null,
    selectPlace,
    ...overrides,
  });
  const ui = (current: MapEngine): ReactElement => (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={client} queryClient={queryClient}>
        <MapContext.Provider value={current}>
          <MemoryRouter initialEntries={['/map-dice']}>
            <Routes>
              <Route path="/map-dice" element={<MapDiceSheet />} />
              <Route path="/map-place" element={<div>店家詳情頁</div>} />
              <Route path="*" element={<div>其他頁面</div>} />
            </Routes>
          </MemoryRouter>
        </MapContext.Provider>
      </TRPCProvider>
    </QueryClientProvider>
  );
  return { map, selectPlace, engine, ui };
}

function stubReducedMotion(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function flushRoll(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

/** Drive a normal-motion roll from mount to revealed. */
async function revealFirstRoll(): Promise<void> {
  await flushRoll();
  await advance(600);
  await advance(2400);
  await advance(400);
}

beforeEach(() => {
  mapFilterStore.reset();
  window.sessionStorage.clear();
  vi.mocked(playSfx).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('<MapDiceSheet />', () => {
  it('asks places.dice once per roll: GPS drift and places refreshes do not change the pick', async () => {
    stubReducedMotion();
    const { link, calls } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    const { rerender } = render(harness.ui(harness.engine()));

    expect(await screen.findByText('甲店')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toMatchObject({ lat: ORIGIN.lat, lng: ORIGIN.lng, exclude: [] });

    // GPS jitter lands and `places.forMap` refreshes with new rows: the
    // reported bug re-rolled here and swapped the store under the user.
    const drifted = harness.engine({
      fix: {
        lat: ORIGIN.lat + 0.004,
        lng: ORIGIN.lng - 0.003,
        accuracy: 12,
        heading: null,
        speed: null,
        at: 60_000,
      },
      places: [PLACE_B, PLACE_C, PLACE_D],
    });
    rerender(harness.ui(drifted));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });

    expect(calls).toHaveLength(1);
    expect(screen.getByText('甲店')).toBeInTheDocument();
  });

  it('flattens at the current zoom and centre, draws inside the viewport, and hops only in-bounds pins', async () => {
    vi.useFakeTimers();
    const { link, calls } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine()));

    await flushRoll();
    // Still flattening: the draw waits for the flat viewport rectangle.
    expect(calls).toHaveLength(0);
    expect(harness.map.easeTo).toHaveBeenCalled();
    const flatten = harness.map.easeTo.mock.calls[0]?.[0] as EaseOptionsLike;
    expect(flatten).toMatchObject({
      center: [ORIGIN.lng, ORIGIN.lat],
      zoom: 18.2,
      pitch: 0,
      bearing: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    expect(screen.getByText('正在準備抽選…')).toBeInTheDocument();
    expect(screen.queryByText('甲店')).not.toBeInTheDocument();

    await advance(600);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.bounds).toEqual(MOCK_BOUNDS);
    expect(calls[0]?.input.widen).toBeUndefined();
    expect(screen.getByText('隨機抽選中…')).toBeInTheDocument();

    await advance(2400);
    await advance(400);

    // Fake timers are frozen here, so no findBy polling: the card must
    // already be in the DOM after the advances above.
    expect(screen.getByText('甲店')).toBeInTheDocument();
    const hopIds = harness.selectPlace.mock.calls
      .map((call) => call[0])
      .filter((id): id is string => id !== null);
    expect(hopIds.length).toBeGreaterThanOrEqual(10);
    expect(new Set(hopIds).size).toBeGreaterThan(1);
    expect(hopIds).not.toContain('p-far');
    expect(hopIds.at(-1)).toBe('p-a');
    for (let i = 1; i < hopIds.length; i += 1) {
      expect(hopIds[i]).not.toBe(hopIds[i - 1]);
    }

    // The viewpoint never zoomed out to an overview band: flatten and
    // lock-on both keep a zoom at or above the winner floor.
    for (const call of harness.map.easeTo.mock.calls) {
      const opts = call[0];
      expect(opts.pitch).toBe(0);
      expect(opts.zoom).toBeGreaterThanOrEqual(17.2);
    }
    const lastEase = harness.map.easeTo.mock.calls.at(-1)?.[0] as EaseOptionsLike;
    expect(lastEase.center).toEqual([PLACE_A.lng, PLACE_A.lat]);
    expect(lastEase.zoom).toBeLessThanOrEqual(18.5);
    expect(lastEase.padding?.bottom).toBe(290);

    const spot = document.querySelector('.spot');
    expect(spot).not.toBeNull();
    expect(spot?.classList.contains('win')).toBe(true);
    expect(spot?.hasAttribute('hidden')).toBe(false);
  });

  it('再抽一次 excludes the previous pick and repeats the viewport-scoped 2D flow', async () => {
    vi.useFakeTimers();
    const { link, calls } = createDiceLink([diceOutput(PLACE_A), diceOutput(PLACE_B)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine()));
    await revealFirstRoll();
    expect(screen.getByText('甲店')).toBeInTheDocument();
    const easesBefore = harness.map.easeTo.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: '再抽一次' }));
    await flushRoll();

    // The reroll flattens again at the user's camera before drawing, so
    // the second call lands only after the flatten wait.
    const rerollFlatten = harness.map.easeTo.mock.calls.at(-1)?.[0] as EaseOptionsLike;
    expect(harness.map.easeTo.mock.calls.length).toBeGreaterThan(easesBefore);
    expect(rerollFlatten).toMatchObject({
      center: [ORIGIN.lng, ORIGIN.lat],
      zoom: 18.2,
      pitch: 0,
      bearing: 0,
    });
    expect(calls).toHaveLength(1);

    await advance(600);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.input.exclude).toContain('p-a');
    expect(calls[1]?.input.bounds).toEqual(MOCK_BOUNDS);
    expect(calls[1]?.input.widen).toBeUndefined();

    await advance(2400);
    await advance(400);
    expect(screen.getByText('乙店')).toBeInTheDocument();
    expect(screen.queryByText('甲店')).not.toBeInTheDocument();
  });

  it('closing via the scrim clears the selection and restores the pre-dice camera', async () => {
    stubReducedMotion();
    const { link } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine()));
    expect(await screen.findByText('甲店')).toBeInTheDocument();
    harness.map.easeTo.mockClear();
    harness.selectPlace.mockClear();

    fireEvent.click(screen.getByRole('button', { name: '關閉' }));

    expect(harness.selectPlace).toHaveBeenCalledWith(null);
    const restore = harness.map.easeTo.mock.calls.at(-1)?.[0] as EaseOptionsLike;
    expect(restore).toMatchObject({
      center: [ORIGIN.lng, ORIGIN.lat],
      zoom: 18.2,
      pitch: 50,
      bearing: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
    });
  });

  it('reduced motion jumps straight to the winner and shows the card with one .spot.win', async () => {
    stubReducedMotion();
    const { link } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    const { container } = render(harness.ui(harness.engine()));

    expect(await screen.findByText('甲店')).toBeInTheDocument();

    // Reduced motion still flattens synchronously, then jumps to the
    // winner — never zooming out past the user's 18.2.
    expect(harness.map.jumpTo).toHaveBeenCalledTimes(2);
    const flattenJump = harness.map.jumpTo.mock.calls[0]?.[0] as EaseOptionsLike;
    expect(flattenJump).toMatchObject({
      center: [ORIGIN.lng, ORIGIN.lat],
      zoom: 18.2,
      pitch: 0,
      bearing: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    const jump = harness.map.jumpTo.mock.calls[1]?.[0] as EaseOptionsLike;
    expect(jump).toMatchObject({
      center: [PLACE_A.lng, PLACE_A.lat],
      zoom: 18.2,
      pitch: 0,
      bearing: 0,
    });
    expect(jump.padding?.bottom).toBe(290);
    expect(harness.selectPlace).toHaveBeenCalledWith('p-a');
    expect(playSfx).toHaveBeenCalledWith('celebrate');

    const spots = container.querySelectorAll('.spot');
    expect(spots).toHaveLength(1);
    const spot = spots[0] as HTMLElement;
    expect(spot.classList.contains('win')).toBe(true);
    expect(spot.hasAttribute('hidden')).toBe(false);
    expect(spot.style.left).toBe('197px');
    expect(spot.style.top).toBe('426px');
    await waitFor(() => expect(screen.getByText('甲店')).toBeInTheDocument());
  });

  it('empty viewport offers 改抽附近的店, which redraws widened without bounds', async () => {
    vi.useFakeTimers();
    const { link, calls } = createDiceLink([diceOutput(null), diceOutput(PLACE_B)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine()));

    await flushRoll();
    await advance(600);

    expect(screen.getByText('目前畫面內沒有開著的店')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.bounds).toEqual(MOCK_BOUNDS);

    fireEvent.click(screen.getByRole('button', { name: '改抽附近的店' }));
    await flushRoll();

    expect(calls).toHaveLength(2);
    expect(calls[1]?.input.widen).toBe(true);
    expect(calls[1]?.input.bounds).toBeUndefined();
    expect(screen.getByText('擴大附近範圍抽選中…')).toBeInTheDocument();

    await advance(600);
    await advance(2400);
    await advance(400);
    expect(screen.getByText('乙店')).toBeInTheDocument();
  });

  it('widened empty draw shows the nearby heading and a 好 button', async () => {
    vi.useFakeTimers();
    const { link, calls } = createDiceLink([diceOutput(null), diceOutput(null)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine()));

    await flushRoll();
    await advance(600);
    expect(screen.getByText('目前畫面內沒有開著的店')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '改抽附近的店' }));
    await flushRoll();
    await advance(600);

    expect(calls).toHaveLength(2);
    expect(calls[1]?.input.widen).toBe(true);
    expect(calls[1]?.input.bounds).toBeUndefined();
    expect(screen.getByText('附近現在沒有開著的店')).toBeInTheDocument();
    const ok = screen.getByRole('button', { name: '好' });
    expect(ok.className).toContain('b line full');
  });

  it('without a readable viewport the empty draw offers 放寬到 20 分鐘', async () => {
    const { link, calls } = createDiceLink([diceOutput(null)]);
    const harness = createHarness(link);
    render(harness.ui(harness.engine({ mapReady: false })));

    expect(await screen.findByText('附近現在沒有開著的店')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放寬到 20 分鐘' })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.bounds).toBeUndefined();
    expect(calls[0]?.input.widen).toBeUndefined();
  });

  it('clicking the store row navigates to its detail page and skips camera restore', async () => {
    stubReducedMotion();
    const { link } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    const { container } = render(harness.ui(harness.engine()));

    expect(await screen.findByText('甲店')).toBeInTheDocument();
    const row = screen.getByRole('button', { name: '查看 甲店 詳細資訊' });
    expect(row.classList.contains('bm-dice-place-link')).toBe(true);
    expect(container.querySelector('.bm-dice-place-chev')).not.toBeNull();
    // The `.card b` name selector other flows rely on stays intact.
    expect(row.querySelector('b')?.textContent).toBe('甲店');

    harness.map.easeTo.mockClear();
    harness.selectPlace.mockClear();
    fireEvent.click(row);

    expect(screen.getByText('店家詳情頁')).toBeInTheDocument();
    // Unmount cleanup runs in a microtask; with restore skipped it must
    // neither ease back nor clear the selection.
    await act(async () => {
      await Promise.resolve();
    });
    expect(harness.map.easeTo).not.toHaveBeenCalled();
    expect(harness.selectPlace).not.toHaveBeenCalledWith(null);
  });

  it('normal-motion rolling shows the slot ticker cycling in-bounds names, then removes it on reveal', async () => {
    vi.useFakeTimers();
    const { link } = createDiceLink([diceOutput(PLACE_A)]);
    const harness = createHarness(link);
    const { container } = render(harness.ui(harness.engine()));

    await flushRoll();

    // Preparing phase: ticker visible above the scrim with its status
    // and the placeholder awaiting the first hop.
    expect(container.querySelector('.bm-dice-ticker')).not.toBeNull();
    expect(screen.getByText('正在準備抽選…')).toBeInTheDocument();
    expect(screen.getByText('尋找畫面中的店家…')).toBeInTheDocument();
    expect(container.querySelector('.bm-dice-card')).toBeNull();

    await advance(600);

    // Rolling phase: status flips and store names start cycling.
    expect(container.querySelector('.bm-dice-ticker')).not.toBeNull();
    expect(screen.getByText('隨機抽選中…')).toBeInTheDocument();

    const seen = new Set<string>();
    const readName = (): string | null =>
      container.querySelector('.bm-dice-ticker-name')?.textContent ?? null;
    const first = readName();
    if (first !== null && first !== '尋找畫面中的店家…') seen.add(first);
    expect(
      container
        .querySelector('.bm-dice-ticker-name')
        ?.classList.contains('bm-dice-ticker-name-roll'),
    ).toBe(true);

    for (let step = 0; step < 30; step += 1) {
      await advance(150);
      if (container.querySelector('.bm-dice-card') !== null) break;
      const name = readName();
      if (name !== null && name !== '尋找畫面中的店家…') seen.add(name);
    }

    expect(seen.size).toBeGreaterThanOrEqual(2);
    for (const name of seen) {
      expect(['甲店', '乙店', '丙店', '丁店']).toContain(name);
    }
    expect(seen.has('遠店')).toBe(false);

    // Drive any remaining result delay so the card is revealed.
    await advance(400);

    expect(container.querySelector('.bm-dice-card')).not.toBeNull();
    expect(screen.getByText('甲店')).toBeInTheDocument();
    expect(container.querySelector('.bm-dice-ticker')).toBeNull();
  });
});
