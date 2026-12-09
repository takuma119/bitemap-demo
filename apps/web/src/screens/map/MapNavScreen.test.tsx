import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routeProgress, stepTextZh, type NavRouteOutput } from '@bitemap/shared';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { resetSessionCacheForTest, setSessionState } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { shouldSendPresence, type GeoFix, type GeoPermission } from '../../map/geolocation';
import { MapContext, type MapEngine, type MapPlace, type MapTown } from '../../map/MapContext';
import { clearNavState, getNavState, setNavState } from '../../map/navState';
import { MapNavScreen } from './MapNavScreen';
import {
  ETA_SEND_MIN_INTERVAL_MS,
  createEtaThrottle,
  formatTaipeiHHMM,
  formatTurnCard,
  roundDistance10M,
} from './nav-helpers';

const FIXTURE_ROUTE: NavRouteOutput = {
  coords: [
    { lat: 24.957, lng: 121.24 },
    { lat: 24.957, lng: 121.242 },
    { lat: 24.959, lng: 121.242 },
  ],
  distanceM: 424,
  durationS: 320,
  steps: [
    {
      maneuver: 'depart',
      modifier: null,
      street: '實踐路',
      distanceM: 202,
      durationS: 152,
      location: { lat: 24.957, lng: 121.24 },
      textZh: '出發',
    },
    {
      maneuver: 'turn',
      modifier: 'left',
      street: '中北路',
      distanceM: 222,
      durationS: 168,
      location: { lat: 24.957, lng: 121.242 },
      textZh: stepTextZh({ maneuver: 'turn', modifier: 'left', street: '中北路' }, '拉麵職人'),
    },
    {
      maneuver: 'arrive',
      modifier: null,
      street: null,
      distanceM: 0,
      durationS: 0,
      location: { lat: 24.959, lng: 121.242 },
      textZh: stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, '拉麵職人'),
    },
  ],
  fallback: false,
};

describe('map-nav turn-card formatting', () => {
  it('formats next step from routeProgress, stepTextZh, 10m rounding, and Taipei HH:MM', () => {
    const fixedServerNow = Date.parse('2026-12-08T12:20:00+08:00');
    const pos = { lat: 24.957, lng: 121.2412 };
    const progress = routeProgress(FIXTURE_ROUTE, pos, fixedServerNow);
    const card = formatTurnCard(FIXTURE_ROUTE, progress, '拉麵職人');

    const expectedStep = FIXTURE_ROUTE.steps[progress.nextStepIndex]!;
    expect(card.title).toBe(stepTextZh(expectedStep, '拉麵職人'));
    expect(card.kind).toBe('left');
    expect(card.distanceToNextM).toBe(roundDistance10M(progress.distanceToNextM));
    expect(card.etaHHMM).toBe(formatTaipeiHHMM(progress.etaAt));
    expect(card.subtitle).toBe(`再走 ${card.distanceToNextM} 公尺 · ${card.etaHHMM} 抵達`);
    expect(card.remainingMin).toBe(Math.ceil(progress.remainingS / 60));
  });

  it('advances to arrive step once past the corner', () => {
    const fixedServerNow = Date.parse('2026-12-08T12:22:00+08:00');
    const pos = { lat: 24.958, lng: 121.242 };
    const progress = routeProgress(FIXTURE_ROUTE, pos, fixedServerNow);
    const card = formatTurnCard(FIXTURE_ROUTE, progress, '拉麵職人');

    expect(card.title).toBe(
      stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, '拉麵職人'),
    );
    expect(card.kind).toBe('arrive');
  });

  it('uses straight-line prompt for fallback routes', () => {
    const fixedServerNow = Date.parse('2026-12-08T12:20:00+08:00');
    const fallback: NavRouteOutput = { ...FIXTURE_ROUTE, fallback: true };
    const progress = routeProgress(fallback, { lat: 24.957, lng: 121.24 }, fixedServerNow);
    const card = formatTurnCard(fallback, progress, '拉麵職人');

    expect(card.title).toBe('往拉麵職人方向走');
    expect(card.kind).toBe('straight');
  });
});

describe('map-nav setEta throttle', () => {
  it('sends on start, throttles within 15 s, sends on minute change after 15 s, and sends null on clear', () => {
    const send = vi.fn<(minutes: number | null) => void>();
    const throttle = createEtaThrottle(send);

    // Start: sends immediately
    expect(throttle.report(6, 1_000)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith(6);

    // Same minute within 15 s: no call
    expect(throttle.report(6, 5_000)).toBe(false);
    // Different minute within 15 s: throttled
    expect(throttle.report(5, 10_000)).toBe(false);
    // Same minute after 15 s: no call
    expect(throttle.report(6, 1_000 + ETA_SEND_MIN_INTERVAL_MS)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);

    // Minute changed after 15 s: sends
    expect(throttle.report(5, 1_000 + ETA_SEND_MIN_INTERVAL_MS)).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(5);

    // 結束: sends null
    throttle.clear();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenLastCalledWith(null);
  });
});

describe('navState and presence cadence', () => {
  afterEach(() => {
    clearNavState();
  });

  it('stores navPlaceId and tightens presence cadence while navigating', () => {
    const placeId = '01900000-0000-7000-8000-000000000001';
    setNavState({
      placeId,
      placeName: '拉麵職人',
      mealId: null,
      route: FIXTURE_ROUTE,
      startedAt: 1_000,
    });

    const state = getNavState();
    expect(state?.placeId).toBe(placeId);

    const fix: GeoFix = {
      lat: 24.957,
      lng: 121.24,
      accuracy: 10,
      heading: 90,
      speed: 0,
      at: 20_000,
    };
    // Still fix at +16 s: blocked when not navigating (30 s), allowed while navigating (15 s).
    expect(shouldSendPresence(1_000, fix, fix, 17_000, { dwellingOrNav: false })).toBe(false);
    expect(shouldSendPresence(1_000, fix, fix, 17_000, { dwellingOrNav: state !== null })).toBe(
      true,
    );

    const payload = {
      lat: fix.lat,
      lng: fix.lng,
      accuracy: fix.accuracy,
      heading: fix.heading,
      speed: fix.speed,
      at: Math.round(fix.at),
      spoofed: false,
      ...(state !== null ? { navPlaceId: state.placeId } : {}),
    };
    expect(payload.navPlaceId).toBe(placeId);

    clearNavState();
    expect(getNavState()).toBeNull();
  });
});

const PLACE_ID = '01900000-0000-7000-8000-000000000001';
const PLACE_ID_2 = '01900000-0000-7000-8000-000000000002';
const USER_ID = '01900000-0000-7000-8000-0000000000aa';

const FIX_A: GeoFix = {
  lat: 24.957,
  lng: 121.24,
  accuracy: 10,
  heading: null,
  speed: null,
  at: 1_700_000_000_000,
};
const FIX_B: GeoFix = { ...FIX_A, lat: 24.958, lng: 121.241 };

interface NavCall {
  input: {
    from: { lat: number; lng: number };
    to: { lat: number; lng: number };
    placeId?: string;
    placeName?: string;
  };
  respond: (data: NavRouteOutput) => void;
}

let navCalls: NavCall[];
let placesById: Record<string, { id: string; name: string; lat: number; lng: number }>;
let queryClient: QueryClient;
let trpcClient: ReturnType<typeof createTRPCClient<AppRouter>>;
let navigateFn: ReturnType<typeof useNavigate> | null = null;

function NavProbe() {
  const navigate = useNavigate();
  useEffect(() => {
    navigateFn = navigate;
  }, [navigate]);
  return null;
}

function makeLink(): TRPCLink<AppRouter> {
  return () => (opts) =>
    observable<{ result: { data: unknown } }>((observer) => {
      if (opts.op.path === 'places.get') {
        const input = opts.op.input as { id?: string };
        observer.next({ result: { data: placesById[input.id ?? ''] } });
        observer.complete();
        return;
      }
      if (opts.op.path === 'nav.route') {
        navCalls.push({
          input: opts.op.input as NavCall['input'],
          respond: (data) => {
            observer.next({ result: { data } });
            observer.complete();
          },
        });
        return;
      }
      observer.next({ result: { data: undefined } });
      observer.complete();
    });
}

function makeEngine(opts: {
  fix: GeoFix | null;
  town?: MapTown | null;
  permission?: GeoPermission;
  locate?: () => void;
  places?: MapPlace[];
}): MapEngine {
  return {
    map: null,
    mapReady: false,
    mode: 'home',
    styleMode: 'light',
    places: opts.places ?? [],
    town: opts.town ?? null,
    inTown: true,
    fix: opts.fix,
    settledFix: opts.fix,
    permission: opts.permission ?? 'granted',
    allPlaces: false,
    openCount: 0,
    locate: opts.locate ?? (() => undefined),
    flyTo: () => undefined,
    selectedPlaceId: null,
    selectPlace: () => undefined,
  };
}

function Harness({ engine, strict = false }: { engine: MapEngine; strict?: boolean }) {
  const tree = (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <MapContext.Provider value={engine}>
          <MemoryRouter initialEntries={[`/map-nav?id=${PLACE_ID}`]}>
            <NavProbe />
            <MapNavScreen />
          </MemoryRouter>
        </MapContext.Provider>
      </TRPCProvider>
    </QueryClientProvider>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

function stubSession(userId: string | null): void {
  resetSessionCacheForTest();
  const data = userId === null ? null : { userId, role: 'user', onboardingDone: true };
  if (data !== null) setSessionState(data);
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ result: { data } }),
      }),
    ),
  );
}

function routeFor(placeName: string): NavRouteOutput {
  return {
    ...FIXTURE_ROUTE,
    steps: [
      FIXTURE_ROUTE.steps[0]!,
      {
        ...FIXTURE_ROUTE.steps[1]!,
        textZh: stepTextZh({ maneuver: 'turn', modifier: 'left', street: '中北路' }, placeName),
      },
      {
        ...FIXTURE_ROUTE.steps[2]!,
        textZh: stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, placeName),
      },
    ],
  };
}

async function resolveNav(index: number, data: NavRouteOutput): Promise<void> {
  await act(async () => {
    navCalls[index]?.respond(data);
    // Flush the tRPC client promise handlers queued by the response.
    await Promise.resolve();
  });
}

function turnTitle(): string | null {
  return screen.getByTestId('nav-turn-title').textContent;
}

async function waitRendered(): Promise<void> {
  await waitFor(() => expect(turnTitle()).not.toBe('規劃路線中…'), { timeout: 5000 });
  expect(screen.getByTestId('nav-sheet-summary').textContent).not.toContain('計算中');
}

describe('MapNavScreen route fetch', () => {
  beforeEach(() => {
    navCalls = [];
    placesById = {
      [PLACE_ID]: { id: PLACE_ID, name: '拉麵職人', lat: 24.959, lng: 121.242 },
    };
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    trpcClient = createTRPCClient<AppRouter>({ links: [makeLink()] });
  });

  afterEach(() => {
    queryClient.clear();
    clearNavState();
    vi.unstubAllGlobals();
    resetSessionCacheForTest();
  });

  it('resolves the route in StrictMode with a delayed nav.route response', async () => {
    stubSession(USER_ID);
    render(<Harness engine={makeEngine({ fix: FIX_A })} strict />);

    await waitFor(() => expect(navCalls.length).toBeGreaterThanOrEqual(1), {
      timeout: 5000,
    });
    expect(turnTitle()).toBe('規劃路線中…');

    for (let i = 0; i < navCalls.length; i += 1) {
      await resolveNav(i, routeFor('拉麵職人'));
    }
    await waitRendered();
  });

  it('still resolves when the fix updates while nav.route is in flight', async () => {
    stubSession(USER_ID);
    const { rerender } = render(<Harness engine={makeEngine({ fix: FIX_A })} />);

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    rerender(<Harness engine={makeEngine({ fix: FIX_B })} />);

    await resolveNav(0, routeFor('拉麵職人'));
    await waitRendered();
  });

  it('still resolves when the target changes while nav.route is in flight', async () => {
    stubSession(USER_ID);
    placesById[PLACE_ID_2] = { id: PLACE_ID_2, name: '第二家', lat: 24.96, lng: 121.243 };
    render(<Harness engine={makeEngine({ fix: FIX_A })} />);

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    expect(navCalls[0]?.input.placeId).toBe(PLACE_ID);

    await act(async () => {
      await navigateFn?.(`/map-nav?id=${PLACE_ID_2}`);
    });
    await waitFor(
      () => expect(navCalls.some((call) => call.input.placeId === PLACE_ID_2)).toBe(true),
      { timeout: 5000 },
    );
    const indexB = navCalls.findIndex((call) => call.input.placeId === PLACE_ID_2);
    await resolveNav(indexB, routeFor('第二家'));
    await waitRendered();

    const settledSummary = screen.getByTestId('nav-sheet-summary').textContent;
    await resolveNav(0, routeFor('拉麵職人'));
    expect(screen.getByTestId('nav-sheet-summary').textContent).toBe(settledSummary);
  });

  it('renders from the town fallback origin with no fix, then re-routes on a real fix', async () => {
    stubSession(USER_ID);
    const locate = vi.fn<() => void>();
    const town: MapTown = {
      id: '01900000-0000-7000-8000-000000000101',
      slug: 'cycu',
      name: '中原大學',
      short: '中原',
      centerLat: 24.9572279,
      centerLng: 121.2404276,
      radiusM: 1500,
    };
    const { rerender } = render(
      <Harness engine={makeEngine({ fix: null, town, locate, permission: 'prompt' })} />,
    );

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    expect(navCalls[0]?.input.from).toEqual({ lat: town.centerLat, lng: town.centerLng });
    expect(locate).toHaveBeenCalledTimes(1);

    // A real fix arrives while the fallback-origin request is still in flight.
    rerender(<Harness engine={makeEngine({ fix: FIX_A, town, locate, permission: 'granted' })} />);
    await waitFor(() => expect(navCalls.length).toBe(2), { timeout: 5000 });
    expect(navCalls[1]?.input.from).toEqual({ lat: FIX_A.lat, lng: FIX_A.lng });

    await resolveNav(0, routeFor('拉麵職人'));
    await resolveNav(1, routeFor('拉麵職人'));
    await waitRendered();
    expect(locate).toHaveBeenCalledTimes(1);
  });

  it('uses DEFAULT_MAP_CENTER when there is no town and no fix', async () => {
    stubSession(USER_ID);
    render(<Harness engine={makeEngine({ fix: null, permission: 'denied' })} />);

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    expect(navCalls[0]?.input.from).toEqual({
      lat: DEFAULT_MAP_CENTER.lat,
      lng: DEFAULT_MAP_CENTER.lng,
    });

    await resolveNav(0, routeFor('拉麵職人'));
    await waitRendered();
  });

  it('renders a fallback route without a fix or a session, without calling nav.route', async () => {
    stubSession(null);
    render(<Harness engine={makeEngine({ fix: null })} />);

    await waitRendered();
    expect(navCalls).toHaveLength(0);
    expect(turnTitle()).toContain('拉麵職人');
  });

  it('truncates place names over 60 chars in the nav.route input', async () => {
    stubSession(USER_ID);
    const longName = '拉麵職人'.repeat(20);
    placesById[PLACE_ID] = { id: PLACE_ID, name: longName, lat: 24.959, lng: 121.242 };
    render(<Harness engine={makeEngine({ fix: FIX_A })} />);

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    expect(navCalls[0]?.input.placeName).toBe(longName.slice(0, 60));
    expect(navCalls[0]?.input.placeName).toHaveLength(60);

    await resolveNav(0, routeFor(longName));
    await waitRendered();
  });
});
