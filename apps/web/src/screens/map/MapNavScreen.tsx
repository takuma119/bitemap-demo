/**
 * `map-nav` · 導航 (`screens.md` map-nav, `rules.md` §10, §11.1).
 *
 * Renders on top of the persistent MapLibre map:
 * - walking route polyline (GeoJSON layer, removed on unmount)
 * - dark turn card (`.fl.navcard`) with maneuver icon, next step text, distance
 *   rounded to 10 m, Taipei HH:MM ETA, and 步行 tag
 * - bottom sheet (`.sheet.notab.nav2`) with remaining minutes/metres/ETA,
 *   live meal-member ETA chips (`?meal=`), 結束, and — when 示範位置 is on —
 *   the 模擬走到店門口 walk pill (a smooth ~3.5 s spoofed walk into the
 *   destination's 50 m geofence, `demoLocation.ts`) and 模擬抵達
 * - two-phase flow: route preview (`fitBounds` overview + 開始導航 sheet), then
 *   active heading-up follow camera (pitch 62, GPS heading); manual pan/zoom
 *   respected with a floating re-center button, camera restored on exit
 * - `navState` store for `MapHost` (`navPlaceId` + tighter presence cadence)
 * - throttled `meals.setEta` updates and arrival handoff to `/map-arrive?visit=`
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INITIAL_OFF_ROUTE_STATE,
  etaChip,
  fallbackRoute,
  haversineM,
  offRouteStep,
  routeProgress,
  type LatLng,
  type NavRouteOutput,
  type OffRouteState,
} from '@bitemap/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useSession } from '../../app/useSession';
import { serverNow } from '../../lib/clock-samples';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { onVisitUpdate } from '../../lib/visit-events';
import { DEFAULT_MAP_CENTER, prefersReducedMotion } from '../../map/cameras';
import { shortestAngleDelta } from '../../map/compass';
import {
  DEMO_WALK_DONE_M,
  DEMO_WALK_HOLD_FIX_MS,
  DEMO_WALK_HOLD_MS,
  DEMO_WALK_MAX_FRAME_MS,
  planDemoWalk,
} from '../../map/demoLocation';
import { useMapEngine } from '../../map/MapContext';
import { clearNavState, setNavState } from '../../map/navState';
import { removeRouteLayer, upsertRouteLayer } from '../../map/routeLayer';
import { Creature, Icon } from '../../ui';
import { useMeal } from '../meals/useMeal';
import {
  computeInitialNavBearing,
  computeNavRouteBounds,
  createEtaThrottle,
  formatTurnCard,
  type EtaThrottle,
  type ManeuverKind,
} from './nav-helpers';

function ManeuverIcon({ kind }: { kind: ManeuverKind }) {
  switch (kind) {
    case 'left':
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M16 5v6a4 4 0 0 1-4 4H6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m9 11-4 4 4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'straight':
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M12 19V5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m7 10 5-5 5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'uturn':
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M17 19V9a4 4 0 0 0-8 0v6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m5 11 4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'arrive':
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="11" r="2.2" fill="currentColor" />
        </svg>
      );
    case 'right':
    default:
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M8 5v6a4 4 0 0 0 4 4h6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m15 11 4 4-4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

interface NavTarget {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** `preview` = route overview before 開始導航; `active` = heading-up follow. */
type NavPhase = 'preview' | 'active';

export function MapNavScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const trpc = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const { ready: sessionReady, session } = useSession();

  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const placeIdParam = params.get('id');
  const mealIdParam = params.get('meal');
  const goBack = useBack(
    mealIdParam !== null ? `/meal?id=${encodeURIComponent(mealIdParam)}` : '/',
  );

  const mealQuery = useMeal(mealIdParam);
  const placeQuery = useQuery({
    ...trpc.places.get.queryOptions({ id: placeIdParam ?? '' }),
    enabled: mealIdParam === null && placeIdParam !== null,
    retry: false,
  });

  const cachedPlace =
    mealIdParam === null && placeIdParam !== null && engine !== null
      ? engine.places.find((p) => p.id === placeIdParam)
      : undefined;
  const decidedPlace = mealQuery.data?.place ?? null;
  const fetchedPlace = placeQuery.data ?? null;

  const targetId =
    mealIdParam !== null
      ? (decidedPlace?.id ?? null)
      : (fetchedPlace?.id ?? cachedPlace?.id ?? null);
  const targetName =
    mealIdParam !== null
      ? (decidedPlace?.name ?? null)
      : (fetchedPlace?.name ?? cachedPlace?.name ?? null);
  const targetLat =
    mealIdParam !== null
      ? (decidedPlace?.lat ?? null)
      : (fetchedPlace?.lat ?? cachedPlace?.lat ?? null);
  const targetLng =
    mealIdParam !== null
      ? (decidedPlace?.lng ?? null)
      : (fetchedPlace?.lng ?? cachedPlace?.lng ?? null);

  const target: NavTarget | null = useMemo(() => {
    if (targetId === null || targetName === null || targetLat === null || targetLng === null) {
      return null;
    }
    return { id: targetId, name: targetName, lat: targetLat, lng: targetLng };
  }, [targetId, targetName, targetLat, targetLng]);

  const activeFix = engine?.settledFix ?? engine?.fix ?? null;
  const townCenterLat = engine?.town?.centerLat ?? null;
  const townCenterLng = engine?.town?.centerLng ?? null;
  const fallbackOrigin = useMemo(
    () =>
      townCenterLat !== null && townCenterLng !== null
        ? { lat: townCenterLat, lng: townCenterLng }
        : { lat: DEFAULT_MAP_CENTER.lat, lng: DEFAULT_MAP_CENTER.lng },
    [townCenterLat, townCenterLng],
  );
  const routeOrigin = useMemo(
    () => (activeFix !== null ? { lat: activeFix.lat, lng: activeFix.lng } : fallbackOrigin),
    [activeFix, fallbackOrigin],
  );
  const originKind = activeFix !== null ? 'fix' : 'fallback';

  // Ask once for a real fix when navigation starts without one (never when
  // permission is already denied/unavailable, so no prompt loop).
  const locateRequestedRef = useRef(false);
  useEffect(() => {
    if (locateRequestedRef.current || engine === null) return;
    if (
      engine.fix === null &&
      engine.permission !== 'denied' &&
      engine.permission !== 'unavailable'
    ) {
      locateRequestedRef.current = true;
      engine.locate();
    }
  }, [engine]);

  const [startedAt] = useState(() => Date.now());
  const arrivingRef = useRef(false);
  const offRouteRef = useRef<OffRouteState>(INITIAL_OFF_ROUTE_STATE);

  const [route, setRoute] = useState<NavRouteOutput | null>(null);
  const [rerouteNonce, setRerouteNonce] = useState(0);
  const [phase, setPhase] = useState<NavPhase>('preview');
  const completedKeyRef = useRef<string | null>(null);
  const prevTargetIdRef = useRef<string | null>(null);
  const latestOriginRef = useRef(routeOrigin);
  const latestTargetRef = useRef<NavTarget | null>(target);

  // Keep the refs the fetch effect reads current without re-running it on
  // every fix/target identity change (the request key drives refetches).
  useEffect(() => {
    latestOriginRef.current = routeOrigin;
    latestTargetRef.current = target;
  }, [routeOrigin, target]);

  // A new destination invalidates the previous route and its completed key.
  useEffect(() => {
    if (targetId === null || prevTargetIdRef.current === targetId) return;
    const hadPrevious = prevTargetIdRef.current !== null;
    prevTargetIdRef.current = targetId;
    completedKeyRef.current = null;
    if (hadPrevious) {
      setRoute(null);
      setPhase('preview');
    }
  }, [targetId]);

  // Fetch the route for `targetId|rerouteNonce|originKind`. The key is marked
  // completed only after a route (or its fallback) actually lands, so a
  // cleanup mid-flight (StrictMode remount, dep change) always refetches
  // instead of leaving `route` null forever.
  useEffect(() => {
    if (targetId === null || !sessionReady) return;
    const requestKey = `${targetId}|${rerouteNonce}|${originKind}`;
    if (completedKeyRef.current === requestKey) return;
    const from = { ...latestOriginRef.current };
    const currentTarget = latestTargetRef.current;
    if (currentTarget === null || currentTarget.id !== targetId) return;
    const to = { lat: currentTarget.lat, lng: currentTarget.lng };
    if (session === null) {
      completedKeyRef.current = requestKey;
      setRoute(fallbackRoute(from, to, currentTarget.name));
      return;
    }
    let cancelled = false;
    void client.nav.route
      .query({
        from,
        to,
        placeId: currentTarget.id,
        placeName: currentTarget.name.slice(0, 60),
      })
      .then((next) => {
        if (!cancelled) {
          completedKeyRef.current = requestKey;
          setRoute(next);
        }
      })
      .catch(() => {
        if (!cancelled) {
          completedKeyRef.current = requestKey;
          setRoute(fallbackRoute(from, to, currentTarget.name));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, targetId, rerouteNonce, originKind, session, sessionReady]);

  // Publish active navigation state to MapHost; clear on exit unless arriving.
  useEffect(() => {
    if (target === null) return;
    setNavState({
      placeId: target.id,
      placeName: target.name,
      mealId: mealIdParam,
      route,
      startedAt,
    });
  }, [target, mealIdParam, route, startedAt]);

  useEffect(() => {
    return () => {
      if (!arrivingRef.current) clearNavState();
    };
  }, []);

  // Draw the walking route polyline on the persistent map; remove on unmount.
  const map = engine?.map ?? null;
  const mapReady = engine?.mapReady ?? false;
  useEffect(() => {
    if (map === null || !mapReady || route === null) return;
    const draw = (): void => {
      if (!map.isStyleLoaded()) return;
      upsertRouteLayer(map, route.coords, route.fallback);
    };
    map.on('style.load', draw);
    map.on('load', draw);
    draw();
    return () => {
      map.off('style.load', draw);
      map.off('load', draw);
      removeRouteLayer(map);
    };
  }, [map, mapReady, route]);

  // Save the previous camera on mount and restore it when leaving map-nav.
  // Padding is restored to zero, never to the captured value: the capture
  // happens after `MapPlaceSheet` left its large bottom padding on the
  // shared map, and restoring that would leave the home map shifted.
  useEffect(() => {
    if (map === null || !mapReady) return;
    const prev = {
      center: map.getCenter(),
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    };
    return () => {
      map.easeTo({
        center: prev.center,
        zoom: prev.zoom,
        pitch: prev.pitch,
        bearing: prev.bearing,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: prefersReducedMotion() ? 0 : 450,
      });
    };
  }, [map, mapReady]);

  // Phase 1 (preview) framing: flat 2D `fitBounds` overview of the whole
  // route between the origin card and the preview sheet. Phase 2 (active)
  // uses the heading-up follow camera below. Real user gestures take the
  // camera over in either phase until the floating re-center button is tapped.
  const rawFix = engine?.fix ?? null;
  const liveHeading = engine?.heading ?? rawFix?.heading ?? null;
  const [userControlled, setUserControlled] = useState(false);
  const userControlledRef = useRef(false);
  const framedKeyRef = useRef<string | null>(null);
  const lastFollowRef = useRef<{ lat: number; lng: number; heading: number | null } | null>(null);

  const frameRoute = useCallback(
    (durationMs = 650) => {
      if (map === null || !mapReady || target === null) return;
      const origin = rawFix ?? routeOrigin;
      const bounds = computeNavRouteBounds(origin, target, route?.coords);
      framedKeyRef.current = `${target.id}|${originKind}|${route !== null ? 'routed' : 'initial'}`;
      lastFollowRef.current = { lat: origin.lat, lng: origin.lng, heading: null };
      // `cameraForBounds` adds its padding to the transform's existing
      // padding, and `MapPlaceSheet` may have left a large bottom padding
      // on the shared map — left in place, the route would be squeezed
      // into a tiny strip. Zero the padding for the measurement, restore
      // it synchronously in `finally` (before any animation starts, so no
      // one-frame jump), then animate with explicit zero padding.
      const prevPad = map.getPadding();
      let cam: ReturnType<typeof map.cameraForBounds> | undefined;
      try {
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        cam = map.cameraForBounds(bounds, {
          padding: { top: 190, bottom: 250, left: 56, right: 56 },
          maxZoom: 17.6,
        });
      } finally {
        map.setPadding(prevPad);
      }
      if (cam !== undefined) {
        map.easeTo({
          center: cam.center,
          zoom: cam.zoom,
          pitch: 0,
          bearing: 0,
          padding: { top: 0, bottom: 0, left: 0, right: 0 },
          duration: prefersReducedMotion() ? 0 : durationMs,
        });
      } else {
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        map.fitBounds(bounds, {
          padding: { top: 190, bottom: 250, left: 56, right: 56 },
          pitch: 0,
          bearing: 0,
          maxZoom: 17.6,
          linear: true,
          duration: prefersReducedMotion() ? 0 : durationMs,
        });
      }
    },
    [map, mapReady, target, rawFix, routeOrigin, route, originKind],
  );

  // Phase 2 heading-up camera: centred on the user in the lower third
  // (`padding.top`), tilted pitch 62, facing the live GPS heading when one
  // exists, otherwise down the first route segment (or straight to target).
  const easeToActiveCamera = useCallback(
    (durationMs = 750) => {
      if (map === null || !mapReady || target === null) return;
      const origin = rawFix ?? routeOrigin;
      const bearing = liveHeading ?? computeInitialNavBearing(origin, target, route?.coords);
      lastFollowRef.current = {
        lat: origin.lat,
        lng: origin.lng,
        heading: liveHeading,
      };
      map.easeTo({
        center: [origin.lng, origin.lat],
        zoom: 18.8,
        pitch: 62,
        bearing,
        padding: { top: 240, bottom: 0, left: 0, right: 0 },
        duration: prefersReducedMotion() ? 0 : durationMs,
      });
    },
    [map, mapReady, target, rawFix, routeOrigin, route, liveHeading],
  );

  // Real user gestures (pan / zoom / pitch) hand the camera to the user;
  // programmatic moves carry no `originalEvent` and are ignored.
  useEffect(() => {
    if (map === null || !mapReady) return undefined;
    const onUserGesture = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent === undefined) return;
      userControlledRef.current = true;
      setUserControlled(true);
    };
    map.on('dragstart', onUserGesture);
    map.on('zoomstart', onUserGesture);
    map.on('pitchstart', onUserGesture);
    return () => {
      map.off('dragstart', onUserGesture);
      map.off('zoomstart', onUserGesture);
      map.off('pitchstart', onUserGesture);
    };
  }, [map, mapReady]);

  // Preview framing: once per destination + origin kind + route state, and
  // only while previewing and the user has not taken the camera over.
  useEffect(() => {
    if (map === null || !mapReady || target === null || phase !== 'preview') return;
    if (userControlledRef.current) return;
    const frameKey = `${target.id}|${originKind}|${route !== null ? 'routed' : 'initial'}`;
    if (framedKeyRef.current === frameKey) return;
    framedKeyRef.current = frameKey;
    frameRoute();
  }, [map, mapReady, target, originKind, route, phase, frameRoute]);

  // Active follow: while navigating and the user has not taken the camera
  // over, glide with each fix — centre always, bearing from the live
  // gyro/compass heading (GPS fallback) when one is present, even standing
  // still (otherwise the seeded route bearing is preserved).
  useEffect(() => {
    if (map === null || !mapReady || rawFix === null || phase !== 'active') return;
    if (userControlledRef.current) return;
    const heading = liveHeading;
    const last = lastFollowRef.current;
    const posChanged = last === null || last.lat !== rawFix.lat || last.lng !== rawFix.lng;
    const headingChanged =
      heading !== null &&
      (last === null ||
        last.heading === null ||
        Math.abs(shortestAngleDelta(last.heading, heading)) >= 2);
    if (!posChanged && !headingChanged) return;
    lastFollowRef.current = { lat: rawFix.lat, lng: rawFix.lng, heading };
    map.easeTo({
      center: [rawFix.lng, rawFix.lat],
      zoom: 18.8,
      pitch: 62,
      padding: { top: 240, bottom: 0, left: 0, right: 0 },
      ...(heading !== null ? { bearing: heading } : {}),
      duration: rawFix.spoofed === true || prefersReducedMotion() ? 0 : posChanged ? 450 : 220,
    });
  }, [map, mapReady, rawFix, phase, liveHeading]);

  // Compute progress on every settled fix (or initial fix).
  const [nowMs, setNowMs] = useState(() => serverNow());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(serverNow()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Progress always renders: before a fix it measures from the fallback
  // origin, then follows the live fix once one arrives.
  const progressPos = activeFix ?? routeOrigin;
  const progressLat = progressPos.lat;
  const progressLng = progressPos.lng;
  const progress = useMemo(() => {
    if (route === null) return null;
    return routeProgress(route, { lat: progressLat, lng: progressLng }, nowMs);
  }, [route, progressLat, progressLng, nowMs]);

  const turnCard = useMemo(() => {
    if (route === null || progress === null || target === null) return null;
    return formatTurnCard(route, progress, target.name);
  }, [route, progress, target]);

  // Off-route detector: > 40 m for 15 s → reroute.
  useEffect(() => {
    if (progress === null) return;
    const next = offRouteStep(offRouteRef.current, {
      offRouteM: progress.offRouteM,
      at: serverNow(),
    });
    offRouteRef.current = next.state;
    if (next.reroute) {
      setRerouteNonce((n) => n + 1);
    }
  }, [progress]);

  // Meal ETA sender (`meals.setEta`): throttled to once per 15 s on minute change.
  const setEtaMutation = useMutation(trpc.meals.setEta.mutationOptions());
  const setEtaMutate = setEtaMutation.mutate;
  const etaThrottleRef = useRef<EtaThrottle | null>(null);
  useEffect(() => {
    if (mealIdParam === null) {
      etaThrottleRef.current = null;
      return;
    }
    etaThrottleRef.current = createEtaThrottle((minutes) => {
      setEtaMutate({ id: mealIdParam, minutes });
    });
  }, [mealIdParam, setEtaMutate]);

  const remainingMin = turnCard?.remainingMin ?? null;
  useEffect(() => {
    if (phase !== 'active' || mealIdParam === null || remainingMin === null) return;
    if (etaThrottleRef.current === null) return;
    etaThrottleRef.current.report(remainingMin, serverNow());
  }, [phase, mealIdParam, remainingMin]);

  // Arrival detection: dwelling at the nav place opens `/map-arrive?visit=`.
  useEffect(() => {
    if (target === null) return;
    return onVisitUpdate((visit) => {
      if (visit.status !== 'dwelling' || visit.placeId !== target.id) return;
      arrivingRef.current = true;
      void navigate(`/map-arrive?visit=${encodeURIComponent(visit.visitId)}`, { replace: true });
    });
  }, [target, navigate]);

  const demoSetLocation = useMutation(trpc.demo.setLocation.mutationOptions());
  // The simulator needs 示範位置 on AND the mock world available (else fixes
  // are never spoofed and the walk has nothing to move).
  const demoOn = engine?.demo?.on === true && engine.demo.available !== false;
  const stepDemoToward = engine?.stepDemoToward;
  const setDemoPoint = engine?.setDemoPoint;
  const fixLat = engine?.fix?.spoofed === true ? engine.fix.lat : null;
  const fixLng = engine?.fix?.spoofed === true ? engine.fix.lng : null;
  const demoLat = engine?.demo?.lat ?? null;
  const demoLng = engine?.demo?.lng ?? null;
  const demoPoint = useMemo<LatLng | null>(() => {
    if (fixLat !== null && fixLng !== null) return { lat: fixLat, lng: fixLng };
    if (demoLat !== null && demoLng !== null) return { lat: demoLat, lng: demoLng };
    return null;
  }, [fixLat, fixLng, demoLat, demoLng]);

  // 模擬走到店門口: a smooth ~3.5 s walk into the destination's 50 m geofence.
  // One rAF loop; every frame moves at most `DEMO_WALK_SPEED_MPS` (under the
  // server's `DEMO_MAX_SPEED_MPS`), and any unmount, 示範位置-off or new
  // destination cancels it through the token.
  const [walking, setWalking] = useState(false);
  const walkFrameRef = useRef<number | null>(null);
  const walkTokenRef = useRef(0);
  const walkingRef = useRef(false);
  // The walk's own guards: it stops itself when 示範位置 turns off or the
  // destination changes, without a setState-inside-effect cascade.
  const demoOnRef = useRef(demoOn);
  const targetIdRef = useRef<string | null>(targetId);

  useEffect(() => {
    demoOnRef.current = demoOn;
  }, [demoOn]);

  useEffect(() => {
    targetIdRef.current = targetId;
  }, [targetId]);

  const stopWalk = useCallback(() => {
    walkTokenRef.current += 1;
    walkingRef.current = false;
    if (walkFrameRef.current !== null) {
      window.cancelAnimationFrame(walkFrameRef.current);
      walkFrameRef.current = null;
    }
    setWalking(false);
  }, []);

  useEffect(() => {
    return stopWalk;
  }, [stopWalk]);

  const handleWalkToDoor = useCallback(() => {
    if (target === null || !demoOn || walkingRef.current) return;
    if (stepDemoToward === undefined || demoPoint === null) return;
    const plan = planDemoWalk(demoPoint, { lat: target.lat, lng: target.lng });
    const walkTargetId = target.id;
    const token = walkTokenRef.current + 1;
    walkTokenRef.current = token;
    walkingRef.current = true;
    setWalking(true);

    /** Cancel on 示範位置-off or a new destination (a no-op while the walk runs). */
    const stalled = (): boolean => {
      if (token !== walkTokenRef.current) return true;
      if (demoOnRef.current && targetIdRef.current === walkTargetId) return false;
      stopWalk();
      return true;
    };

    const begin = (): void => {
      if (stalled()) return;
      let last = performance.now();
      // After the arrival the walk turns into a short 1 Hz "standing at the
      // door" hold: the arrival itself only reaches the server on the next
      // throttled `presence.update` (10–15 s), which opens the visit.
      let holdStartedAt: number | null = null;
      let lastHoldFix = 0;
      const frame = (time: number): void => {
        if (stalled()) return;
        if (holdStartedAt === null) {
          const dtMs = Math.min(Math.max(0, time - last), DEMO_WALK_MAX_FRAME_MS);
          last = time;
          const position = stepDemoToward(plan.arrival, dtMs);
          if (position === null || haversineM(position, plan.arrival) < DEMO_WALK_DONE_M) {
            holdStartedAt = time;
            lastHoldFix = time;
            setWalking(false);
            // Taps stay idempotent while the persona is standing at the door.
            walkingRef.current = true;
            stepDemoToward(plan.arrival, 0);
          }
        } else if (time - holdStartedAt >= DEMO_WALK_HOLD_MS) {
          walkFrameRef.current = null;
          stopWalk();
          return;
        } else if (time - lastHoldFix >= DEMO_WALK_HOLD_FIX_MS) {
          lastHoldFix = time;
          stepDemoToward(plan.arrival, 0);
        }
        walkFrameRef.current = window.requestAnimationFrame(frame);
      };
      walkFrameRef.current = window.requestAnimationFrame(frame);
    };

    if (plan.approach === null) {
      // Already close enough: re-emit the current fix (idempotent), then walk.
      stepDemoToward(plan.arrival, 0);
      begin();
      return;
    }

    // Far away: hop to the approach ring with `demo.setLocation`, which resets
    // the server's spoof baseline at that point (no `spoof-speed`), then walk.
    void demoSetLocation
      .mutateAsync({ on: true, lat: plan.approach.lat, lng: plan.approach.lng })
      .then(() => {
        if (stalled()) return;
        setDemoPoint?.(plan.approach);
        begin();
      })
      .catch(() => {
        if (token !== walkTokenRef.current) return;
        // A failed hop means the walk would start outside the geofence from an
        // unknown baseline; stay put rather than risk a rejected fix.
        stopWalk();
      });
  }, [target, demoOn, stepDemoToward, setDemoPoint, demoPoint, demoSetLocation, stopWalk]);

  const startNavigation = useCallback(() => {
    setPhase('active');
    userControlledRef.current = false;
    setUserControlled(false);
    easeToActiveCamera(750);
  }, [easeToActiveCamera]);

  const handleRecenter = useCallback(() => {
    userControlledRef.current = false;
    setUserControlled(false);
    if (phase === 'preview') {
      frameRoute();
    } else {
      easeToActiveCamera(750);
    }
  }, [phase, frameRoute, easeToActiveCamera]);

  const handleEnd = useCallback(() => {
    if (mealIdParam !== null) {
      etaThrottleRef.current?.clear();
    }
    clearNavState();
    goBack();
  }, [mealIdParam, goBack]);

  const handleSimulateArrival = useCallback(() => {
    if (target === null) return;
    void demoSetLocation
      .mutateAsync({ on: true, lat: target.lat, lng: target.lng })
      .then(() => queryClient.invalidateQueries({ queryKey: trpc.demo.get.queryKey() }))
      .catch(() => undefined);
  }, [target, demoSetLocation, queryClient, trpc]);

  // Meal without a decided place yet.
  if (mealIdParam !== null && mealQuery.data !== undefined && mealQuery.data.place === null) {
    return (
      <div className="sheet notab nav2" data-screen="map-nav">
        <div className="handle" />
        <div className="nv-arr">
          <b>還沒決定去哪家</b>
        </div>
        <div className="nv-act">
          <button type="button" className="b line" onClick={handleEnd}>
            返回
          </button>
        </div>
      </div>
    );
  }

  const members = mealQuery.data?.members ?? [];

  return (
    <>
      {userControlled && target !== null ? (
        <button
          type="button"
          className="bm-nav-recenter"
          data-testid="nav-recenter"
          onClick={handleRecenter}
        >
          <Icon name="locate" className="ic-s" />
          置中
        </button>
      ) : null}

      {phase === 'preview' ? (
        <>
          <div className="fl bm-nav-route-card" data-testid="nav-route-card">
            <span className="bm-nav-route-steps" aria-hidden="true">
              <span className="bm-nav-dot origin" />
              <span className="bm-nav-route-link" />
              <span className="bm-nav-dot dest" />
            </span>
            <span className="bm-nav-route-places">
              <span className="bm-nav-route-from">目前位置</span>
              <span className="bm-nav-route-to">{target?.name ?? ''}</span>
            </span>
            <button type="button" className="rb" aria-label="返回" onClick={goBack}>
              <Icon name="x" />
            </button>
          </div>

          <div className="sheet notab bm-nav-preview" data-screen="map-nav">
            <div className="handle" />
            <div className="bm-nav-preview-head">
              <span className="bm-nav-walk">步行</span>
              <b className="bm-nav-preview-duration" data-testid="nav-preview-duration">
                {turnCard !== null ? `${turnCard.remainingMin} 分鐘` : '— 分鐘'}
              </b>
              <span className="bm-nav-preview-distance">
                {turnCard !== null ? `(${turnCard.remainingM} 公尺)` : ''}
              </span>
            </div>
            <div className="bm-nav-preview-eta" data-testid="nav-preview-eta">
              {turnCard !== null ? `預計 ${turnCard.etaHHMM} 抵達` : '規劃路線中…'}
            </div>
            <div className="bm-nav-preview-act">
              <button
                type="button"
                className="b ink bm-nav-start-btn"
                data-testid="nav-start"
                onClick={startNavigation}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M12 2 19 21l-7-3.9L5 21z" fill="currentColor" />
                </svg>
                開始導航
              </button>
              <button type="button" className="b line" onClick={goBack}>
                取消
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="fl navcard" data-testid="nav-turn-card">
            <span className="nv-turn">
              <ManeuverIcon kind={turnCard?.kind ?? 'straight'} />
            </span>
            <span className="nv-main">
              <b data-testid="nav-turn-title">{turnCard?.title ?? '規劃路線中…'}</b>
              <span data-testid="nav-turn-sub">
                {turnCard !== null ? turnCard.subtitle : (target?.name ?? '')}
              </span>
            </span>
            <span className="nv-walk">步行</span>
          </div>

          <div className="sheet notab nav2" data-screen="map-nav">
            <div className="handle" />
            <div className="nv-arr" data-testid="nav-sheet-summary">
              <b>{turnCard !== null ? `${turnCard.remainingMin} 分鐘` : '— 分鐘'}</b>
              <span>
                {turnCard !== null
                  ? `· ${turnCard.remainingM} 公尺 · ${turnCard.etaHHMM} 抵達`
                  : '· 計算中…'}
              </span>
            </div>

            {members.length > 0 && (
              <div className="nv-etas" data-testid="nav-meal-etas">
                {members.map((member) => {
                  const chip = etaChip(member, nowMs);
                  return (
                    <span
                      key={member.ref}
                      className={chip.kind === 'arrived' ? 'nv-eta here' : 'nv-eta'}
                      data-eta-kind={chip.kind}
                    >
                      <Creature
                        species={member.species}
                        colour={member.colour}
                        hat={member.hat}
                        acc={member.acc}
                        size={22}
                      />
                      {member.name}{' '}
                      {chip.kind === 'arrived' ? (
                        <b>已到 ✓</b>
                      ) : chip.kind === 'minutes' ? (
                        <b>{chip.minutes} 分</b>
                      ) : chip.kind === 'onTheWay' ? (
                        <b>路上</b>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            )}

            <div className="nv-act">
              <button type="button" className="b line" onClick={handleEnd}>
                結束
              </button>
            </div>
            {demoOn && target !== null ? (
              <div className="nv-act">
                <button
                  type="button"
                  className="nv-demo"
                  data-testid="nav-walk-demo"
                  aria-busy={walking}
                  disabled={walking}
                  onClick={handleWalkToDoor}
                >
                  <Icon name="locate" className="ic-s" />
                  {walking ? '正在前往店門口…' : '模擬走到店門口'}
                </button>
                <button type="button" className="nv-demo" onClick={handleSimulateArrival}>
                  <Icon name="pin" className="ic-s" />
                  模擬抵達
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}
