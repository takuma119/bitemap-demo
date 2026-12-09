/**
 * `map-nav` · 導航 (`screens.md` map-nav, `rules.md` §10, §11.1).
 *
 * Renders on top of the persistent MapLibre map:
 * - walking route polyline (GeoJSON layer, removed on unmount)
 * - dark turn card (`.fl.navcard`) with maneuver icon, next step text, distance
 *   rounded to 10 m, Taipei HH:MM ETA, and 步行 tag
 * - bottom sheet (`.sheet.notab.nav2`) with remaining minutes/metres/ETA,
 *   live meal-member ETA chips (`?meal=`), 結束, and 模擬抵達 (when 示範位置 is on)
 * - pitched navigation camera following GPS + heading, restored on exit
 * - `navState` store for `MapHost` (`navPlaceId` + tighter presence cadence)
 * - throttled `meals.setEta` updates and arrival handoff to `/map-arrive?visit=`
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INITIAL_OFF_ROUTE_STATE,
  bearingDeg,
  etaChip,
  fallbackRoute,
  offRouteStep,
  routeProgress,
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
import {
  CAMERA_PRESETS,
  DEFAULT_MAP_CENTER,
  easeToPreset,
  prefersReducedMotion,
} from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { clearNavState, setNavState } from '../../map/navState';
import { removeRouteLayer, upsertRouteLayer } from '../../map/routeLayer';
import { Creature, Icon } from '../../ui';
import { useMeal } from '../meals/useMeal';
import {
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
    if (hadPrevious) setRoute(null);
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
  useEffect(() => {
    if (map === null || !mapReady) return;
    const prev = {
      center: map.getCenter(),
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      padding: map.getPadding(),
    };
    return () => {
      map.easeTo({
        center: prev.center,
        zoom: prev.zoom,
        pitch: prev.pitch,
        bearing: prev.bearing,
        padding: prev.padding,
        duration: prefersReducedMotion() ? 0 : 450,
      });
    };
  }, [map, mapReady]);

  // Follow my position and heading with the pitched navigation camera. Before
  // the first fix, ease once to the fallback origin facing the target so the
  // route is visible immediately.
  const rawFix = engine?.fix ?? null;
  const fallbackCamKeyRef = useRef<string | null>(null);
  const routeOriginLat = routeOrigin.lat;
  const routeOriginLng = routeOrigin.lng;
  useEffect(() => {
    if (map === null || !mapReady) return;
    if (rawFix !== null) {
      const heading =
        rawFix.heading ??
        (target !== null
          ? bearingDeg({ lat: rawFix.lat, lng: rawFix.lng }, { lat: target.lat, lng: target.lng })
          : 0);
      easeToPreset(
        map,
        CAMERA_PRESETS.nav,
        { lat: rawFix.lat, lng: rawFix.lng },
        { bearing: heading, durationMs: rawFix.spoofed === true ? 0 : 450 },
      );
      return;
    }
    if (target === null) return;
    const key = `${target.id}|${routeOriginLat},${routeOriginLng}`;
    if (fallbackCamKeyRef.current === key) return;
    fallbackCamKeyRef.current = key;
    easeToPreset(
      map,
      CAMERA_PRESETS.nav,
      { lat: routeOriginLat, lng: routeOriginLng },
      {
        bearing: bearingDeg(
          { lat: routeOriginLat, lng: routeOriginLng },
          { lat: target.lat, lng: target.lng },
        ),
        durationMs: 450,
      },
    );
  }, [map, mapReady, rawFix, target, routeOriginLat, routeOriginLng]);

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
    if (mealIdParam === null || remainingMin === null || etaThrottleRef.current === null) return;
    etaThrottleRef.current.report(remainingMin, serverNow());
  }, [mealIdParam, remainingMin]);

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
  const demoOn = engine?.demo?.on === true;

  return (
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
          {demoOn && (
            <button type="button" className="nv-demo" onClick={handleSimulateArrival}>
              <Icon name="pin" className="ic-s" />
              模擬抵達
            </button>
          )}
        </div>
      </div>
    </>
  );
}
