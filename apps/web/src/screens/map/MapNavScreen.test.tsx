import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { haversineM, routeProgress, stepTextZh, type NavRouteOutput } from '@bitemap/shared';
import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { StrictMode, useEffect } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { resetSessionCacheForTest, setSessionState } from '../../app/useSession';
import { TRPCProvider } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER, prefersReducedMotion } from '../../map/cameras';
import { DEMO_WALK_APPROACH_RADIUS_M, DEMO_WALK_ARRIVAL_RADIUS_M } from '../../map/demoLocation';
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
let setLocationCalls: Array<{ on?: boolean; lat?: number; lng?: number }>;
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
      if (opts.op.path === 'demo.setLocation') {
        setLocationCalls.push(opts.op.input as { on?: boolean; lat?: number; lng?: number });
        observer.next({ result: { data: undefined } });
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

interface EaseToCall {
  center?: [number, number] | { lng: number; lat: number };
  zoom?: number;
  pitch?: number;
  bearing?: number;
  padding?: { top: number; bottom: number; left: number; right: number };
  duration?: number;
}

/** Minimal map double: records camera moves; style never loads (no layers). */
class FakeNavMap {
  easeToCalls: EaseToCall[] = [];
  fitBoundsCalls: unknown[][] = [];
  private listeners = new Map<string, Set<() => void>>();

  on(event: string, listener: () => void): this {
    let set = this.listeners.get(event);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off(event: string, listener: () => void): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  isStyleLoaded(): boolean {
    return false;
  }

  getStyle(): undefined {
    return undefined;
  }

  getSource(): undefined {
    return undefined;
  }

  getLayer(): undefined {
    return undefined;
  }

  getCenter(): { lng: number; lat: number } {
    return { lng: 121.24, lat: 24.957 };
  }

  getZoom(): number {
    return 18;
  }

  getPitch(): number {
    return 62;
  }

  getBearing(): number {
    return 0;
  }

  getPadding(): { top: number; bottom: number; left: number; right: number } {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }

  setPadding(): this {
    return this;
  }

  cameraForBounds(): { center: [number, number]; zoom: number } {
    return { center: [121.24, 24.957], zoom: 17 };
  }

  fitBounds(...args: unknown[]): this {
    this.fitBoundsCalls.push(args);
    return this;
  }

  easeTo(opts: EaseToCall): this {
    this.easeToCalls.push(opts);
    return this;
  }

  asMap(): MapLibreMap {
    return this as unknown as MapLibreMap;
  }
}

function makeEngine(opts: {
  fix: GeoFix | null;
  heading?: number | null;
  town?: MapTown | null;
  permission?: GeoPermission;
  locate?: () => void;
  places?: MapPlace[];
  map?: MapLibreMap | null;
  mapReady?: boolean;
  demo?: MapEngine['demo'];
  stepDemoToward?: MapEngine['stepDemoToward'];
  setDemoPoint?: MapEngine['setDemoPoint'];
}): MapEngine {
  return {
    map: opts.map ?? null,
    mapReady: opts.mapReady ?? false,
    mode: 'home',
    styleMode: 'light',
    places: opts.places ?? [],
    town: opts.town ?? null,
    inTown: true,
    fix: opts.fix,
    heading: opts.heading,
    settledFix: opts.fix,
    permission: opts.permission ?? 'granted',
    allPlaces: false,
    openCount: 0,
    locate: opts.locate ?? (() => undefined),
    flyTo: () => undefined,
    selectedPlaceId: null,
    selectPlace: () => undefined,
    demo: opts.demo ?? null,
    stepDemoToward: opts.stepDemoToward,
    setDemoPoint: opts.setDemoPoint,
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
  return screen.queryByTestId('nav-turn-title')?.textContent ?? null;
}

async function waitRendered(): Promise<void> {
  // The screen starts in route preview; the turn card/sheet summary only
  // appear once 開始導航 enters the active phase.
  await waitFor(
    () => expect(screen.getByTestId('nav-preview-duration').textContent).not.toBe('— 分鐘'),
    { timeout: 5000 },
  );
  fireEvent.click(screen.getByTestId('nav-start'));
  await waitFor(() => expect(turnTitle()).not.toBe('規劃路線中…'), { timeout: 5000 });
  expect(screen.getByTestId('nav-sheet-summary').textContent).not.toContain('計算中');
}

describe('MapNavScreen route fetch', () => {
  beforeEach(() => {
    navCalls = [];
    setLocationCalls = [];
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
    expect(screen.getByTestId('nav-preview-duration').textContent).toBe('— 分鐘');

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

  it('rotates the active camera bearing when engine.heading changes while standing still', async () => {
    stubSession(USER_ID);
    const fakeMap = new FakeNavMap();
    const engineWith = (heading: number | null): MapEngine =>
      makeEngine({ fix: FIX_A, heading, map: fakeMap.asMap(), mapReady: true });
    const { rerender } = render(<Harness engine={engineWith(90)} />);

    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    await resolveNav(0, routeFor('拉麵職人'));
    await waitRendered();

    // Entering active nav faced the initial compass heading (90), even
    // though the GPS fix carries no heading.
    expect(fakeMap.easeToCalls.at(-1)?.bearing).toBe(90);
    fakeMap.easeToCalls.length = 0;

    // Same fix position, compass turns: the heading-up camera follows.
    rerender(<Harness engine={engineWith(200)} />);
    await waitFor(() => expect(fakeMap.easeToCalls.length).toBe(1), { timeout: 5000 });
    const turned = fakeMap.easeToCalls[0]!;
    expect(turned.bearing).toBe(200);
    expect(turned.center).toEqual([FIX_A.lng, FIX_A.lat]);
    expect(turned.zoom).toBe(18.8);
    expect(turned.pitch).toBe(62);
    expect(turned.padding).toEqual({ top: 240, bottom: 0, left: 0, right: 0 });
    expect(turned.duration).toBe(prefersReducedMotion() ? 0 : 220);

    // A sub-deadband change (1°) leaves the camera alone.
    fakeMap.easeToCalls.length = 0;
    rerender(<Harness engine={engineWith(201)} />);
    expect(fakeMap.easeToCalls).toHaveLength(0);

    // A change past the 2° deadband rotates again.
    rerender(<Harness engine={engineWith(210)} />);
    await waitFor(() => expect(fakeMap.easeToCalls.length).toBe(1), { timeout: 5000 });
    expect(fakeMap.easeToCalls[0]?.bearing).toBe(210);
  });

  it('offers 模擬走到店門口 only with 示範位置 on, and walks into the geofence', async () => {
    stubSession(USER_ID);
    const door = placesById[PLACE_ID]!;
    const step = vi.fn((target: { lat: number; lng: number }) => ({
      lat: target.lat,
      lng: target.lng,
    }));
    const setDemoPoint = vi.fn<(point: { lat: number; lng: number } | null) => void>();
    const engineWith = (on: boolean): MapEngine =>
      makeEngine({
        fix: { ...FIX_A, spoofed: true },
        demo: {
          available: true,
          on,
          spotName: '校門口',
          lat: FIX_A.lat,
          lng: FIX_A.lng,
        },
        stepDemoToward: step,
        setDemoPoint,
      });

    const { rerender } = render(<Harness engine={engineWith(false)} />);
    await waitFor(() => expect(navCalls.length).toBe(1), { timeout: 5000 });
    await resolveNav(0, routeFor('拉麵職人'));
    await waitRendered();

    // 示範位置 off: no simulator at all.
    expect(screen.queryByTestId('nav-walk-demo')).toBeNull();

    rerender(<Harness engine={engineWith(true)} />);
    const walkButton = await screen.findByTestId('nav-walk-demo');
    expect(walkButton.textContent).toContain('模擬走到店門口');

    fireEvent.click(walkButton);

    // Far away: one `demo.setLocation` hop to the approach ring first (that is
    // what keeps the server from rejecting the jump as `spoof-speed`).
    await waitFor(() => expect(setLocationCalls).toHaveLength(1), { timeout: 5000 });
    const hop = setLocationCalls[0]!;
    expect(hop.on).toBe(true);
    expect(
      haversineM({ lat: hop.lat!, lng: hop.lng! }, { lat: door.lat, lng: door.lng }),
    ).toBeCloseTo(DEMO_WALK_APPROACH_RADIUS_M, 0);

    // Then the walk steps toward a point inside the 50 m geofence.
    await waitFor(() => expect(step).toHaveBeenCalled(), { timeout: 5000 });
    const arrival = step.mock.calls[0]![0];
    expect(haversineM(arrival, { lat: door.lat, lng: door.lng })).toBeCloseTo(
      DEMO_WALK_ARRIVAL_RADIUS_M,
      0,
    );
    expect(setDemoPoint).toHaveBeenCalledWith({ lat: hop.lat, lng: hop.lng });

    // The walk settles and the pill can be tapped again.
    await waitFor(
      () => expect(screen.getByTestId('nav-walk-demo').textContent).toContain('模擬走到店門口'),
      { timeout: 5000 },
    );
  });
});
