import 'maplibre-gl/dist/maplibre-gl.css';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MAP_PLACES_FIX_DEBOUNCE_MS,
  haversineM,
  isNight,
  type JoystickKnob,
  type LatLng,
  type PlaceSummary,
} from '@bitemap/shared';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { useForceDark, useTheme } from '../app/theme';
import { emitVisitUpdate } from '../lib/visit-events';
import { useTRPC } from '../lib/trpc';
import { activeVisit, useVisitStore } from '../screens/stamps/visitStore';
import {
  CAMERA_PRESETS,
  DEFAULT_MAP_CENTER,
  cubicOut,
  easeToPreset,
  pitchForBrowseZoom,
  prefersReducedMotion,
  snapPitchToFlat,
} from './cameras';
import { CompassService, requestCompassPermission } from './compass';
import {
  MapContext,
  type MapEngine,
  type MapPlace,
  type MapTown,
  type MapViewMode,
} from './MapContext';
import { toPlaceFilters, toSearchPlaceFilters, useMapFilters } from './filters';
import { DemoLocationSource, type DemoLocationState } from './demoLocation';
import { shouldSendPresence, type GeoFix, type GeoPermission } from './geolocation';
import { useNavState } from './navState';
import { Joystick } from './MapJoystick';
import { attachDesktopPitchGesture } from './pitchGesture';
import { useToyTown } from './scene3d/useToyTown';
import { MapOverlays } from './overlays';
import { usePresenceSnapshot } from './usePresenceSnapshot';
import { MAP_LOCAL_IDEOGRAPH_FONT, buildMapStyle, type MapStyleMode } from './styles';

export interface MapHostProps {
  /** True when the current route draws a map. */
  visible: boolean;
  /** A route-level override (`map-night`, `map-away`). */
  screenId?: string;
  children?: ReactNode;
}

interface WindowWithMap {
  __bmMapFirstRenderMs?: number;
  __bmMapStartMs?: number;
  __bmMap?: maplibregl.Map;
  __bmMapCreateCount?: number;
}

const EMPTY_PLACES: MapPlace[] = [];
const MAP_WINDOW = typeof window === 'undefined' ? undefined : (window as WindowWithMap);

/** Minimum move from the settled places fix before `places.forMap` refetches. */
export const MAP_PLACES_FIX_MIN_MOVE_M = 50;

/**
 * Whether a debounced fix should replace the settled places fix. GPS jitter
 * (a few metres every few seconds) must not change the `places.forMap` query
 * key; only the first fix, a real/demo source switch, or a move of at least
 * {@link MAP_PLACES_FIX_MIN_MOVE_M} from the settled fix does.
 */
export function shouldUpdatePlacesFix(prev: GeoFix | null, next: GeoFix): boolean {
  if (prev === null) return true;
  if ((prev.spoofed === true) !== (next.spoofed === true)) return true;
  return (
    haversineM({ lat: prev.lat, lng: prev.lng }, { lat: next.lat, lng: next.lng }) >=
    MAP_PLACES_FIX_MIN_MOVE_M
  );
}

/** Detects WebGL without creating a map; any failure means "no WebGL". */
export function webglSupported(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return canvas.getContext('webgl2') !== null || canvas.getContext('webgl') !== null;
  } catch {
    return false;
  }
}

function readAllPlaces(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('allPlaces') === '1';
}

function readFixedNowMs(): number | null {
  const raw = (import.meta.env as Record<string, string | undefined>).VITE_FIXED_NOW_MS;
  if (raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function mapCenter(fix: GeoFix | null, town: MapTown | null, mode: MapViewMode) {
  if (mode === 'away' && town !== null) {
    return { lat: town.centerLat, lng: town.centerLng };
  }
  return fix === null ? { ...DEFAULT_MAP_CENTER } : { lat: fix.lat, lng: fix.lng };
}

function parseClosesAtMinute(hhmm: string | null): number | null {
  if (hhmm === null) return null;
  const parts = hhmm.split(':');
  const h = Number.parseInt(parts[0] ?? '', 10);
  const m = Number.parseInt(parts[1] ?? '', 10);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function placeSummaryToMapPlace(summary: PlaceSummary): MapPlace {
  return {
    id: summary.id,
    name: summary.name,
    category: summary.category,
    lat: summary.lat,
    lng: summary.lng,
    open: summary.open === true,
    closesAt: parseClosesAtMinute(summary.closesAt),
    score: summary.score,
    walkMin: summary.walkMin,
  };
}

export function MapHost({ visible, screenId, children }: MapHostProps) {
  const trpc = useTRPC();
  const theme = useTheme();
  const location = useLocation();
  const { openNow, cuisines, quick, advanced, appliedQuery } = useMapFilters();
  const webgl = useMemo(() => webglSupported(), []);
  const allPlaces = useMemo(() => readAllPlaces(), []);
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const compassRef = useRef<CompassService | null>(null);
  const demoSourceRef = useRef<DemoLocationSource | null>(null);
  const latestDemoRef = useRef<DemoLocationState | null>(null);
  // Camera ownership: following the user until they drag/zoom/pitch the map
  // themselves, and the first real fix centres the map only once.
  const followingUserRef = useRef(true);
  const hasCenteredRef = useRef(false);
  const lastModeRef = useRef<MapViewMode | null>(null);

  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [compassHeading, setCompassHeading] = useState<number | null>(null);
  const heading = compassHeading ?? fix?.heading ?? null;
  const [permission, setPermission] = useState<GeoPermission>('prompt');
  const [now, setNow] = useState(() => readFixedNowMs() ?? Date.now());

  // Profile-scoped work waits for a real session: `me.whoami` also answers for
  // synthetic dev-session users that have no `users` row, and every profile
  // query for them would 404.
  const session = useQuery({
    ...trpc.auth.session.queryOptions(),
    enabled: visible,
    retry: false,
  });
  const userId = session.data?.userId ?? null;
  const onboarded = session.data?.onboardingDone === true;

  // 示範位置 is server state; the map opts into it while this screen is visible.
  const demoQuery = useQuery({
    ...trpc.demo.get.queryOptions(),
    enabled: visible && userId !== null && onboarded,
    retry: false,
  });
  const demoState = demoQuery.data ?? null;
  useEffect(() => {
    latestDemoRef.current = demoState;
  }, [demoState]);

  // The joystick emits a fix every animation frame; a places request per frame
  // would saturate the server, so the query follows a settled fix instead.
  const [placesFix, setPlacesFix] = useState<GeoFix | null>(null);
  useEffect(() => {
    if (fix === null) return undefined;
    const timer = window.setTimeout(
      () => setPlacesFix((prev) => (shouldUpdatePlacesFix(prev, fix) ? fix : prev)),
      MAP_PLACES_FIX_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [fix]);

  const placesInput = useMemo(
    () => ({
      lat: placesFix?.lat ?? DEFAULT_MAP_CENTER.lat,
      lng: placesFix?.lng ?? DEFAULT_MAP_CENTER.lng,
      limit: 200,
      // The chips, quick and advanced filters drive the labels through the server.
      filters: toPlaceFilters({ openNow, cuisines, quick, advanced }),
    }),
    [placesFix?.lat, placesFix?.lng, openNow, cuisines, quick, advanced],
  );
  // The map surface stays mounted across routes; only a visible map needs the
  // place payload (the route sweep otherwise refetches it on every screen).
  const placesQuery = useQuery({
    ...trpc.places.forMap.queryOptions(placesInput),
    enabled: visible,
    // Keep the previous town/places while a refetch is in flight so labels,
    // 3D stalls and the away/home mode never blank out on a new query key.
    placeholderData: keepPreviousData,
  });

  const trimmedQuery = appliedQuery.trim();
  const searchPlacesInput = useMemo(() => {
    const searchFilters = toSearchPlaceFilters({ openNow, cuisines, quick, advanced });
    const filterSpread = Object.keys(searchFilters).length > 0 ? { filters: searchFilters } : {};
    return {
      q: trimmedQuery,
      lat: placesFix?.lat ?? DEFAULT_MAP_CENTER.lat,
      lng: placesFix?.lng ?? DEFAULT_MAP_CENTER.lng,
      ...filterSpread,
    };
  }, [trimmedQuery, placesFix?.lat, placesFix?.lng, openNow, cuisines, quick, advanced]);

  const searchPlacesQuery = useQuery({
    ...trpc.places.search.queryOptions(searchPlacesInput),
    enabled: visible && trimmedQuery.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const nightWindow = isNight(now);
  const inTown = placesQuery.data?.inTown ?? null;
  const town = placesQuery.data?.town ?? null;
  const places: MapPlace[] =
    trimmedQuery.length > 0 && searchPlacesQuery.data !== undefined
      ? searchPlacesQuery.data.places.map((p) => {
          const existing = (placesQuery.data?.items ?? EMPTY_PLACES).find(
            (item) => item.id === p.id,
          );
          return existing ?? placeSummaryToMapPlace(p);
        })
      : (placesQuery.data?.items ?? EMPTY_PLACES);

  const mode: MapViewMode =
    screenId === 'map-night'
      ? 'night'
      : screenId === 'map-away'
        ? 'away'
        : nightWindow
          ? 'night'
          : fix !== null && inTown === false
            ? 'away'
            : 'home';

  const styleMode: MapStyleMode = mode === 'night' ? 'dark' : theme.resolved;

  // One snapshot query for the overlays and the 附近 N 人 pill. Only the two
  // screens that draw it opt in; `map-place`, `map-half` and the rest share the
  // map instance but need no social snapshot.
  const presence = usePresenceSnapshot({
    map,
    mapReady,
    mode,
    town,
    // 誰看得到我 shows the real 附近 N 人 while the map stays mounted hidden.
    enabled:
      userId !== null &&
      onboarded &&
      (screenId === 'map-home' || screenId === 'map-away' || screenId === 'visibility'),
  });

  useForceDark(visible && mode === 'night');

  // Tick the clock only to notice the 23:00/07:00 boundary while open.
  // With a fixed dev clock, keep `now` pinned so the map stays in daytime.
  useEffect(() => {
    if (readFixedNowMs() !== null) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // One MapLibre instance for the whole app; never one per screen.
  const initialStyleMode = useRef(styleMode);
  useEffect(() => {
    if (!webgl || !visible || mapRef.current !== null || containerRef.current === null) return;

    const startedAt = performance.now();
    if (MAP_WINDOW !== undefined) MAP_WINDOW.__bmMapStartMs = startedAt;
    const instance = new maplibregl.Map({
      container: containerRef.current,
      style: buildMapStyle(initialStyleMode.current),
      center: [DEFAULT_MAP_CENTER.lng, DEFAULT_MAP_CENTER.lat],
      zoom: CAMERA_PRESETS.browse.zoom,
      pitch: CAMERA_PRESETS.browse.pitch,
      bearing: CAMERA_PRESETS.browse.bearing,
      attributionControl: false,
      localIdeographFontFamily: MAP_LOCAL_IDEOGRAPH_FONT,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: true,
    });
    instance.touchZoomRotate.disableRotation();
    // Failed tile/glyph requests are expected when offline; never let MapLibre
    // drop them into the console (`evented.ts` logs unhandled ErrorEvents).
    instance.on('error', () => undefined);

    let announced = false;
    const markReady = (): void => {
      if (announced) return;
      announced = true;
      instance.getContainer().dataset.mapReady = '1';
      if (MAP_WINDOW !== undefined) {
        // Engine first-render time, independent of Vite's module fetch.
        MAP_WINDOW.__bmMapFirstRenderMs = performance.now() - startedAt;
        MAP_WINDOW.__bmMap = instance;
        MAP_WINDOW.__bmMapCreateCount = (MAP_WINDOW.__bmMapCreateCount ?? 0) + 1;
      }
      setMapReady(true);
    };
    void instance.once('render', markReady);
    instance.on('load', markReady);

    mapRef.current = instance;
    setMap(instance);
  }, [webgl, visible]);

  useToyTown(map, town, places, styleMode, visible && mode !== 'away');

  // Tear the shared instance down only when the shell unmounts.
  useEffect(
    () => () => {
      mapRef.current?.remove();
      mapRef.current = null;
    },
    [],
  );

  // The container is display:none off map screens; resize when it comes back.
  useEffect(() => {
    if (visible && map !== null) map.resize();
  }, [visible, map]);

  const lastStyleMode = useRef(styleMode);
  useEffect(() => {
    if (map === null || lastStyleMode.current === styleMode) return;
    lastStyleMode.current = styleMode;
    map.setStyle(buildMapStyle(styleMode));
  }, [map, styleMode]);

  // place-new, place-pin, home-zone, map-nav and map-dice own the camera
  // (they fly to their own point and pad the map), so the browse-preset ease
  // must not fight them.
  const screenOwnsCamera =
    screenId === 'place-new' ||
    screenId === 'place-pin' ||
    screenId === 'home-zone' ||
    screenId === 'map-nav' ||
    screenId === 'map-dice';

  // A real drag/pinch/wheel gesture (an `originalEvent`, unlike our own
  // programmatic eases) means the user owns the camera: later GPS fixes must
  // not yank the map back or reset their zoom.
  useEffect(() => {
    if (map === null) return;
    const onUserGesture = (event: { originalEvent?: unknown }): void => {
      if (event.originalEvent !== undefined) followingUserRef.current = false;
    };
    map.on('dragstart', onUserGesture);
    map.on('zoomstart', onUserGesture);
    map.on('pitchstart', onUserGesture);
    return () => {
      map.off('dragstart', onUserGesture);
      map.off('zoomstart', onUserGesture);
      map.off('pitchstart', onUserGesture);
    };
  }, [map]);

  // Ease to the camera preset for the current presentation, but only when the
  // presentation changes. Real GPS fixes arrive every few seconds; easing on
  // each one would constantly yank the user back and reset their zoom.
  useEffect(() => {
    if (map === null || !mapReady || screenOwnsCamera) return;
    const center = mapCenter(fix, town, mode);
    if (lastModeRef.current !== mode) {
      const previousMode = lastModeRef.current;
      lastModeRef.current = mode;
      const preset = mode === 'away' ? CAMERA_PRESETS.away : CAMERA_PRESETS.browse;
      // The first mount takes the preset's default pitch; a later mode switch
      // keeps the pitch the user picked by hand.
      easeToPreset(map, preset, center, previousMode === null ? {} : { pitch: map.getPitch() });
      // The ease already landed on a real fix, so later fixes stay hands-off.
      if (mode !== 'away' && fix !== null && fix.spoofed !== true) {
        hasCenteredRef.current = true;
      }
      return;
    }
    if (fix?.spoofed === true) {
      // A joystick walk emits fixes every frame: follow by centre only, so
      // the user's zoom and pitch survive the walk.
      map.jumpTo({ center: [fix.lng, fix.lat] });
      return;
    }
    if (mode !== 'away' && fix !== null && followingUserRef.current && !hasCenteredRef.current) {
      hasCenteredRef.current = true;
      easeToPreset(map, CAMERA_PRESETS.browse, center, { pitch: map.getPitch() });
    }
  }, [map, mapReady, mode, fix, town, screenOwnsCamera]);

  // Browse-map pitch control:
  // - Manual pitch gestures (two-finger vertical slide on touch, right/Ctrl
  //   vertical drag on desktop) let users tilt freely between 2D and 3D; ending
  //   a manual gesture near flat snaps cleanly to 0°.
  // - Zooming in close eases into 3D (diorama at >= 16.9, street at > 19),
  //   while zooming out NEVER auto-flattens to 2D.
  // Screens that own the camera (`map-nav`, `home-zone`, etc.) disable both.
  useEffect(() => {
    if (map === null) return;
    if (screenOwnsCamera) {
      map.touchPitch.disable();
      return;
    }
    map.touchPitch.enable();
    let tiltFrame: number | null = null;
    const cancelTilt = (): void => {
      if (tiltFrame !== null) {
        window.cancelAnimationFrame(tiltFrame);
        tiltFrame = null;
      }
    };
    const schedulePitchEase = (targetPitch: number, durationMs: number): void => {
      // Defer so we never ease from inside MapLibre's own gesture/ease bookkeeping.
      cancelTilt();
      tiltFrame = window.requestAnimationFrame(() => {
        tiltFrame = null;
        map.easeTo({
          pitch: targetPitch,
          duration: prefersReducedMotion() ? 0 : durationMs,
          easing: cubicOut,
        });
      });
    };
    const scheduleFlatSnap = (): void => {
      if (snapPitchToFlat(map.getPitch()) !== 0) return;
      schedulePitchEase(0, 180);
    };
    const onPitchEnd = (event: { originalEvent?: unknown }): void => {
      if (event.originalEvent !== undefined) scheduleFlatSnap();
    };
    const onZoomEnd = (): void => {
      const nextPitch = pitchForBrowseZoom(map.getZoom(), map.getPitch());
      if (nextPitch === null) return;
      schedulePitchEase(nextPitch, 480);
    };
    map.on('pitchend', onPitchEnd);
    map.on('zoomend', onZoomEnd);
    const detachDesktopGesture = attachDesktopPitchGesture(map, {
      enabled: () => true,
      onPitchStart: () => {
        followingUserRef.current = false;
      },
      onPitchEnd: scheduleFlatSnap,
    });
    return () => {
      map.off('pitchend', onPitchEnd);
      map.off('zoomend', onZoomEnd);
      detachDesktopGesture();
      cancelTilt();
    };
  }, [map, screenOwnsCamera]);

  // One source decides GPS vs 示範位置; it watches only while a map screen is
  // visible (onboarding runs its own explicit locate flow).
  useEffect(() => {
    if (!visible) return;
    const source = new DemoLocationSource({
      onFix: (next) => setFix(next),
      onPermission: (next) => setPermission(next),
      readDemo: async () => {
        // `demo.get` reads the profile row; users who have not finished
        // onboarding have none and the query 404s.
        if (!onboarded) return null;
        const state = await queryClient.fetchQuery(trpc.demo.get.queryOptions());
        return state;
      },
    });
    demoSourceRef.current = source;
    source.setDemo(latestDemoRef.current);
    source.start();
    return () => {
      source.stop();
      demoSourceRef.current = null;
    };
  }, [visible, onboarded, queryClient, trpc]);

  // Server state changes (settings, another tab) switch the source live.
  useEffect(() => {
    demoSourceRef.current?.setDemo(demoState);
  }, [demoState]);

  // Gyro/compass heading while a map is visible; GPS heading is the fallback
  // (see `heading` above). The browse camera stays north-up either way.
  useEffect(() => {
    if (!visible) return undefined;
    const compass = new CompassService({ onHeading: (next) => setCompassHeading(next) });
    compassRef.current = compass;
    compass.start();
    return () => {
      compass.stop();
      compassRef.current = null;
      setCompassHeading(null);
    };
  }, [visible]);

  const navState = useNavState();
  // A visit's dwell is as timely as navigation: both tighten the cadence.
  const visits = useVisitStore();
  const currentVisit = activeVisit(visits);
  const dwellingOrNav = navState !== null || currentVisit?.status === 'dwelling';

  // presence.update is throttled client-side (server also rate-limits).
  const mutation = useMutation({
    ...trpc.presence.update.mutationOptions(),
    onSuccess: (data) => {
      if (data.visit !== null && data.visit !== undefined) {
        emitVisitUpdate({
          visitId: data.visit.visitId,
          placeId: data.visit.placeId,
          status: data.visit.status,
          arrivedAt: data.visit.arrivedAt,
          dwellMs: data.visit.dwellMs,
          placeName: data.visit.placeName,
          nav: data.visit.nav,
          countedAt: data.visit.countedAt,
        });
      }
    },
  });
  const mutate = mutation.mutate;
  const presenceError = mutation.error;
  useEffect(() => {
    if (presenceError === null) return;
    const message = (presenceError as { message?: string }).message ?? '';
    if (message !== 'spoof-speed' && message !== 'spoof-off' && message !== 'mock-world-off') {
      return;
    }
    void demoSourceRef.current
      ?.recover()
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: trpc.demo.get.queryKey() });
      })
      .catch(() => undefined);
  }, [presenceError, queryClient, trpc]);
  const lastSent = useRef<number | null>(null);
  const lastFix = useRef<GeoFix | null>(null);
  useEffect(() => {
    if (fix === null || userId === null) return;
    const at = Date.now();
    if (!shouldSendPresence(lastSent.current, lastFix.current, fix, at, { dwellingOrNav })) return;
    lastSent.current = at;
    lastFix.current = fix;
    mutate({
      lat: fix.lat,
      lng: fix.lng,
      accuracy: fix.accuracy,
      heading,
      speed: fix.speed,
      at: Math.round(fix.at),
      spoofed: fix.spoofed === true,
      ...(navState !== null ? { navPlaceId: navState.placeId } : {}),
    });
  }, [fix, userId, mutate, navState, dwellingOrNav, heading]);

  const locate = useCallback(() => {
    // Unlocks iOS Safari orientation events on user tap; safe no-op elsewhere.
    void requestCompassPermission().then((perm) => {
      if (perm === 'granted') compassRef.current?.start();
    });
    // Tapping 回到我的位置 hands the camera back to the user character.
    followingUserRef.current = true;
    const current = mapRef.current;
    if (fix !== null) {
      hasCenteredRef.current = true;
      if (current !== null) {
        easeToPreset(
          current,
          CAMERA_PRESETS.browse,
          { lat: fix.lat, lng: fix.lng },
          { pitch: current.getPitch() },
        );
      }
      return;
    }
    demoSourceRef.current?.locate();
  }, [fix]);

  const moveDemo = useCallback((knob: JoystickKnob, dtMs: number) => {
    return demoSourceRef.current?.move(knob, dtMs) ?? null;
  }, []);

  // 模擬走到店門口: the walk itself and the approach hop that precedes it.
  const stepDemoToward = useCallback((target: LatLng, dtMs: number, speedMps?: number) => {
    return demoSourceRef.current?.stepToward(target, dtMs, speedMps) ?? null;
  }, []);

  const setDemoPoint = useCallback((point: LatLng | null) => {
    demoSourceRef.current?.setDemo(
      point === null ? null : { on: true, lat: point.lat, lng: point.lng },
    );
  }, []);

  const flyTo = useCallback((lat: number, lng: number, zoom?: number) => {
    const current = mapRef.current;
    if (current === null) return;
    current.flyTo({
      center: [lng, lat],
      zoom: zoom ?? current.getZoom(),
      duration: prefersReducedMotion() ? 0 : 650,
    });
  }, []);

  // `/map-place?id=<placeId>` is the contract for opening a place: entering
  // the screen selects that label, and leaving it clears the selection.
  // `selectPlace` can select before the route catches up; the override only
  // applies to the route it was recorded on, so navigation always wins.
  const selectionKey = `${screenId ?? ''}\u0000${location.search}`;
  const routeSelectedPlaceId =
    screenId === 'map-place' ? new URLSearchParams(location.search).get('id') : null;
  const [selectionOverride, setSelectionOverride] = useState<{
    id: string | null;
    key: string;
  } | null>(null);
  const selectedPlaceId =
    selectionOverride !== null && selectionOverride.key === selectionKey
      ? selectionOverride.id
      : routeSelectedPlaceId;

  const selectPlace = useCallback(
    (id: string | null) => {
      setSelectionOverride({ id, key: selectionKey });
    },
    [selectionKey],
  );

  const openCount = places.filter((place) => place.open).length;

  const demo = useMemo(
    () =>
      demoState === null
        ? null
        : {
            available: demoState.available,
            on: demoState.on,
            spotName: demoState.spotName,
            lat: demoState.lat,
            lng: demoState.lng,
          },
    [demoState],
  );

  const engine = useMemo<MapEngine>(
    () => ({
      map,
      mapReady,
      mode,
      styleMode,
      places,
      town,
      inTown,
      fix,
      heading,
      settledFix: placesFix,
      permission,
      allPlaces,
      openCount,
      locate,
      flyTo,
      selectedPlaceId,
      selectPlace,
      demo,
      moveDemo,
      stepDemoToward,
      setDemoPoint,
      presence,
    }),
    [
      map,
      mapReady,
      mode,
      styleMode,
      places,
      town,
      inTown,
      fix,
      heading,
      placesFix,
      permission,
      allPlaces,
      openCount,
      locate,
      flyTo,
      selectedPlaceId,
      selectPlace,
      demo,
      moveDemo,
      stepDemoToward,
      setDemoPoint,
      presence,
    ],
  );

  return (
    <MapContext.Provider value={engine}>
      <div
        className="bm-map-host"
        data-map-mode={mode}
        data-map-permission={permission}
        hidden={!visible}
      >
        {webgl ? (
          <div ref={containerRef} className="bm-map-canvas" />
        ) : (
          <div className="bm-map-fallback" data-testid="map-webgl-fallback">
            <h2 className="bm-fallback-title">附近店家</h2>
            <p className="muted">這個裝置無法顯示地圖，先用清單逛逛。</p>
            <ul className="bm-fallback-list">
              {places.map((place) => (
                <li key={place.id} className="bm-fallback-item">
                  {place.name}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <MapOverlays />
      {visible ? <Joystick /> : null}
      {children}
    </MapContext.Provider>
  );
}
