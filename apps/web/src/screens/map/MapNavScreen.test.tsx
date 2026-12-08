import { routeProgress, stepTextZh, type NavRouteOutput } from '@bitemap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shouldSendPresence, type GeoFix } from '../../map/geolocation';
import { clearNavState, getNavState, setNavState } from '../../map/navState';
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
