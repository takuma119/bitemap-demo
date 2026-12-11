/**
 * 今天吃什麼 (§17): one frozen `places.dice` call per roll. By default the
 * draw is scoped to the current viewport: the map flattens to 2D at the
 * user's own centre and zoom, the draw (and the roulette hops) stay
 * inside that rectangle, and the ring locks onto the winner in 2D. An
 * empty or widened draw falls back to the wider nearby pool over a 2D
 * overview framing. Reduced motion (or no ready map) shows the card at
 * once.
 *
 * The roll is imperative, never `useQuery`: a live GPS fix or a refreshed
 * `places.forMap` must not re-ask the server mid-roll, or the selected
 * store would change under the user without pressing 「再抽一次」. Each roll
 * snapshots origin + filters once, from refs that always hold the latest
 * engine, so fix drift between rolls still applies to the next roll.
 */
import type { DiceOutput, PlaceSummary } from '@bitemap/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { useTRPCClient } from '../../lib/trpc';
import { cubicOut, DEFAULT_MAP_CENTER, prefersReducedMotion } from '../../map/cameras';
import type { MapEngine } from '../../map/MapContext';
import { useMapEngine } from '../../map/MapContext';
import { toPlaceFilters, useMapFilters } from '../../map/filters';
import { Icon, Tile } from '../../ui';
import { readMealDraft, writeMealDraft } from '../meals/mealDraft';
import { defaultMealSelection } from '../meals/mealNewModel';
import { cuisineZh, priceLabel } from './browse';
import {
  buildRouletteSchedule,
  computeDiceOverviewCamera,
  DICE_ROULETTE_HOP_COUNT,
  DICE_ROULETTE_TOTAL_MS,
  selectDiceCandidates,
  selectViewportDiceCandidates,
  type CameraSnapshot,
  type RoulettePlace,
  type ViewportBounds,
} from './diceRoulette';

export const DICE_PICKS_STORAGE_KEY = 'bm.dicePicks';

/** Overview ease length (widened draws); the roulette waits out the rest. */
const ZOOM_OUT_MS = 520;
/** Small settle after the overview ease before the first hop. */
const ZOOM_OUT_WAIT_MS = 540;
/** Flatten-to-2D ease length at the user's own centre and zoom. */
const FLATTEN_MS = 420;
/** Wait after flattening before reading the viewport bounds. */
const FLATTEN_WAIT_MS = 440;
/** No letterbox padding while the viewport-scoped roulette plays out. */
const ZERO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 } as const;
/** Delay from roll start to the first hop. */
const HOP_START_MS = 60;
/** Delay from the final hop to revealing the card. */
const RESULT_DELAY_MS = 260;
/** Winner lock-on ease length (stays flat 2D). */
const LOCK_ON_MS = 420;
/** Winner view padding at lock-on: card below, pins above. */
const WINNER_PADDING = { top: 48, bottom: 290, left: 24, right: 24 } as const;
/** The winner must sit at least this far inside the viewport to hop to it. */
const WINNER_VIEW_INSET_PX = 40;

type Phase = 'zoom-out' | 'rolling' | 'revealed' | 'empty';

interface Point {
  x: number;
  y: number;
}

/** Read this tab session's earlier picks, tolerating a blocked store. */
function readDicePicks(): string[] {
  try {
    const raw = window.sessionStorage.getItem(DICE_PICKS_STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeDicePicks(ids: readonly string[]): void {
  try {
    window.sessionStorage.setItem(DICE_PICKS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage blocked: the in-memory picks still exclude earlier rolls.
  }
}

/** The point the dice asks about: my fix, or the town centre away/no fix. */
function diceOrigin(engine: MapEngine | null): { lat: number; lng: number } {
  const fix = engine?.fix ?? null;
  if (engine === null || engine.mode === 'away' || fix === null) {
    if (engine?.town !== null && engine?.town !== undefined) {
      return { lat: engine.town.centerLat, lng: engine.town.centerLng };
    }
    return { lat: DEFAULT_MAP_CENTER.lat, lng: DEFAULT_MAP_CENTER.lng };
  }
  return { lat: fix.lat, lng: fix.lng };
}

function metaLine(place: PlaceSummary): string {
  const parts = [cuisineZh(place.category)];
  const price = priceLabel(place.priceMin, place.priceMax);
  if (price !== null) parts.push(price);
  if (place.revisit !== null) {
    parts.push(`再訪 ${Math.round(place.revisit.rate * 100)}%（${place.revisit.visitors} 人）`);
  }
  return parts.join(' · ');
}

/** Monotonic-enough clock for measuring the overview ease; 0 is fine. */
function nowMs(): number {
  return typeof performance === 'undefined' ? 0 : performance.now();
}

/** The map container's CSS size; the overview math frames inside it. */
function viewportOf(map: NonNullable<MapEngine['map']>): { width: number; height: number } {
  const rect = map.getContainer().getBoundingClientRect();
  return {
    width: rect.width > 0 ? rect.width : window.innerWidth,
    height: rect.height > 0 ? rect.height : window.innerHeight,
  };
}

function snapshotCamera(map: NonNullable<MapEngine['map']>): CameraSnapshot {
  const center = map.getCenter();
  return {
    center: [center.lng, center.lat],
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    padding: { top: 0, bottom: 0, left: 0, right: 0 },
  };
}

/** The currently visible map rectangle, or null when it cannot be read. */
function readViewportBounds(map: NonNullable<MapEngine['map']>): ViewportBounds | null {
  if (typeof map.getBounds !== 'function') return null;
  const b = map.getBounds();
  const sw = b.getSouthWest();
  const ne = b.getNorthEast();
  if (
    !Number.isFinite(sw.lat) ||
    !Number.isFinite(sw.lng) ||
    !Number.isFinite(ne.lat) ||
    !Number.isFinite(ne.lng)
  ) {
    return null;
  }
  return {
    minLat: Math.min(sw.lat, ne.lat),
    maxLat: Math.max(sw.lat, ne.lat),
    minLng: Math.min(sw.lng, ne.lng),
    maxLng: Math.max(sw.lng, ne.lng),
  };
}

export function MapDiceSheet() {
  const trpcClient = useTRPCClient();
  const navigate = useNavigate();
  const back = useBack('/');
  const engine = useMapEngine();
  const filters = useMapFilters();

  const [picks, setPicks] = useState<string[]>(readDicePicks);
  const [widen, setWiden] = useState(false);
  const [phase, setPhase] = useState<Phase>('zoom-out');
  const [result, setResult] = useState<DiceOutput | null>(null);
  const [spot, setSpot] = useState<Point>({ x: 0, y: 0 });
  const [spotVisible, setSpotVisible] = useState(false);
  const [spotWon, setSpotWon] = useState(false);
  const [activePlaceName, setActivePlaceName] = useState<string | null>(null);
  const [hopTick, setHopTick] = useState(0);
  /** True when the latest draw was scoped to the visible viewport. */
  const [usedBounds, setUsedBounds] = useState(false);

  // Latest-snapshot refs: imperative roll code reads these at trigger time
  // instead of depending on `engine.fix` / `engine.places`, so a refreshed
  // fix or places list never re-runs or restarts a roll in flight. Synced
  // in an effect (never during render) declared before every effect that
  // reads them.
  const engineRef = useRef(engine);
  const filtersRef = useRef(filters);
  const picksRef = useRef(picks);

  const rollSeqRef = useRef(0);
  const disposedRef = useRef(false);
  const aliveRef = useRef(false);
  const startedRef = useRef(false);
  const closedRef = useRef(false);
  const skipRestoreRef = useRef(false);
  const savedCameraRef = useRef<CameraSnapshot | null>(null);
  const timersRef = useRef<number[]>([]);
  const moveListenerRef = useRef<{
    map: NonNullable<MapEngine['map']>;
    handler: () => void;
  } | null>(null);

  const clearRollTimers = useCallback((): void => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
  }, []);

  const detachMoveListener = useCallback((): void => {
    const current = moveListenerRef.current;
    if (current !== null) {
      current.map.off('move', current.handler);
      moveListenerRef.current = null;
    }
  }, []);

  /** Keep `.spot.win` glued to `win` while the lock-on ease runs. */
  const attachWinnerSpotSync = useCallback(
    (map: NonNullable<MapEngine['map']>, win: RoulettePlace): void => {
      detachMoveListener();
      const handler = (): void => {
        const point = map.project([win.lng, win.lat]);
        setSpot({ x: point.x, y: point.y });
      };
      moveListenerRef.current = { map, handler };
      map.on('move', handler);
    },
    [detachMoveListener],
  );

  /** Ease back to the pre-dice camera (once; clears the snapshot). */
  const restoreSavedCamera = useCallback((): void => {
    const saved = savedCameraRef.current;
    if (saved === null) return;
    savedCameraRef.current = null;
    const map = engineRef.current?.map ?? null;
    if (map === null) return;
    map.easeTo({
      center: saved.center,
      zoom: saved.zoom,
      pitch: saved.pitch,
      bearing: saved.bearing,
      padding: saved.padding,
      duration: prefersReducedMotion() ? 0 : ZOOM_OUT_MS,
      easing: cubicOut,
    });
  }, []);

  const runRollRef = useRef<(excludeIds: readonly string[], widenFlag: boolean) => Promise<void>>(
    async () => {},
  );

  useEffect(() => {
    engineRef.current = engine;
    filtersRef.current = filters;
    picksRef.current = picks;
  });

  // Capture the pre-dice camera as soon as the map is ready (it may lag a
  // render behind mount); never recapture after close/restore.
  useEffect(() => {
    if (closedRef.current || savedCameraRef.current !== null) return;
    const current = engineRef.current;
    const map = current?.map ?? null;
    if (map !== null && (current?.mapReady ?? false)) {
      savedCameraRef.current = snapshotCamera(map);
    }
  });

  const runRoll = useCallback(
    async (excludeIds: readonly string[], widenFlag: boolean): Promise<void> => {
      const seq = ++rollSeqRef.current;
      clearRollTimers();
      detachMoveListener();
      const isStale = (): boolean => disposedRef.current || rollSeqRef.current !== seq;

      const eng0 = engineRef.current;
      const origin = diceOrigin(eng0);
      const filterSnapshot = toPlaceFilters(filtersRef.current);

      setPhase('zoom-out');
      setResult(null);
      setActivePlaceName(null);
      setHopTick(0);
      setSpotVisible(false);
      setSpotWon(false);
      setUsedBounds(false);
      eng0?.selectPlace(null);

      const reduced = prefersReducedMotion();
      const map0 = eng0?.map ?? null;
      const mapReady0 = eng0?.mapReady ?? false;
      let overviewStartedAt: number | null = null;
      let viewportBounds: ViewportBounds | null = null;
      /** User zoom the viewport flow keeps; seeds the reduced winner zoom. */
      let viewportZoom = 17.2;
      let dicePromise: Promise<DiceOutput>;
      if (!widenFlag) {
        // Viewport-scoped draw: flatten at the user's own centre and
        // zoom (no 650 m zoom-out), then restrict the draw to the stores
        // visible in that flat rectangle.
        const vp = savedCameraRef.current ?? (map0 !== null ? snapshotCamera(map0) : null);
        if (map0 !== null && mapReady0 && vp !== null) {
          viewportZoom = vp.zoom;
          if (reduced) {
            map0.jumpTo({
              center: vp.center,
              zoom: vp.zoom,
              pitch: 0,
              bearing: 0,
              padding: ZERO_PADDING,
            });
          } else {
            map0.easeTo({
              center: vp.center,
              zoom: vp.zoom,
              pitch: 0,
              bearing: 0,
              padding: ZERO_PADDING,
              duration: FLATTEN_MS,
              easing: cubicOut,
            });
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, FLATTEN_WAIT_MS);
              timersRef.current.push(timer);
            });
            if (isStale()) return;
          }
          viewportBounds = readViewportBounds(map0);
        }
        setUsedBounds(viewportBounds !== null);
        dicePromise = trpcClient.places.dice.query({
          ...origin,
          ...filterSnapshot,
          exclude: [...excludeIds],
          ...(viewportBounds !== null ? { bounds: viewportBounds } : {}),
        });
      } else {
        // Widened nearby draw: no bounds; the 2D overview frames the pool.
        setUsedBounds(false);
        dicePromise = trpcClient.places.dice.query({
          ...origin,
          ...filterSnapshot,
          exclude: [...excludeIds],
          widen: true,
        });
        if (!reduced && map0 !== null && mapReady0) {
          const initial = selectDiceCandidates(origin, null, eng0?.places ?? [], {
            widen: true,
          });
          const overview = computeDiceOverviewCamera(origin, initial, viewportOf(map0));
          map0.easeTo({
            center: overview.center,
            zoom: overview.zoom,
            pitch: 0,
            bearing: 0,
            padding: overview.padding,
            duration: ZOOM_OUT_MS,
            easing: cubicOut,
          });
          overviewStartedAt = nowMs();
        }
      }

      let data: DiceOutput;
      try {
        data = await dicePromise;
      } catch {
        if (isStale()) return;
        setResult(null);
        setPhase('empty');
        setSpotVisible(false);
        return;
      }
      if (isStale()) return;
      if (data.place === null) {
        setResult(data);
        setPhase('empty');
        setSpotVisible(false);
        return;
      }
      const win = data.place;
      // The roulette helpers speak `RoulettePlace` (`open` optional), the
      // wire summary carries `open: boolean | null`; map once here.
      const winPlace: RoulettePlace = {
        id: win.id,
        name: win.name,
        lat: win.lat,
        lng: win.lng,
        open: win.open ?? undefined,
      };
      setResult(data);

      const eng = engineRef.current;
      const map = eng?.map ?? null;
      const mapReady = eng?.mapReady ?? false;

      // Reduced motion / no ready map: land on the winner at once. The
      // e2e contract (`map-dice.spec.ts`) pins this: the card within
      // 300 ms of the response and `.spot.win` at exactly one position,
      // so the ring is placed once and no move listener trails it.
      if (reduced || map === null || !mapReady) {
        if (map !== null && mapReady) {
          map.jumpTo({
            center: [win.lng, win.lat],
            // Viewport draws never zoom out past the user's own zoom.
            zoom: widenFlag ? 17.2 : Math.max(viewportZoom, 17.2),
            pitch: 0,
            bearing: 0,
            padding: WINNER_PADDING,
          });
          eng?.selectPlace(win.id);
          const point = map.project([win.lng, win.lat]);
          setSpot({ x: point.x, y: point.y });
          setSpotWon(true);
          setSpotVisible(true);
        } else {
          setSpotVisible(false);
        }
        setPhase('revealed');
        playSfx('celebrate');
        return;
      }

      // Normal motion. Viewport draws are already flat at the user's
      // zoom with the winner and every hop inside the bounds, so the
      // ring can start at once. Widened draws let the overview ease
      // land and make sure the winner is in frame first.
      let others: RoulettePlace[];
      if (!widenFlag) {
        others =
          viewportBounds !== null
            ? selectViewportDiceCandidates(
                origin,
                winPlace,
                engineRef.current?.places ?? [],
                viewportBounds,
              )
            : selectDiceCandidates(origin, winPlace, engineRef.current?.places ?? [], {
                widen: false,
              });
      } else {
        const waitedMs =
          overviewStartedAt === null ? ZOOM_OUT_WAIT_MS : nowMs() - overviewStartedAt;
        const remainingMs = Math.max(0, ZOOM_OUT_WAIT_MS - waitedMs);
        if (remainingMs > 0) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, remainingMs);
          });
          if (isStale()) return;
        }
        others = selectDiceCandidates(origin, winPlace, engineRef.current?.places ?? [], {
          widen: true,
        });
        const rect = map.getContainer().getBoundingClientRect();
        const winPoint = map.project([win.lng, win.lat]);
        const winnerOnScreen =
          winPoint.x >= WINNER_VIEW_INSET_PX &&
          winPoint.x <= rect.width - WINNER_VIEW_INSET_PX &&
          winPoint.y >= WINNER_VIEW_INSET_PX &&
          winPoint.y <= rect.height - WINNER_VIEW_INSET_PX;
        if (!winnerOnScreen) {
          const reframed = computeDiceOverviewCamera(origin, [win, ...others], viewportOf(map));
          map.easeTo({
            center: reframed.center,
            zoom: reframed.zoom,
            pitch: 0,
            bearing: 0,
            padding: reframed.padding,
            duration: 320,
            easing: cubicOut,
          });
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, 340);
          });
          if (isStale()) return;
        }
      }

      const schedule = buildRouletteSchedule(others, winPlace, {
        hopCount: DICE_ROULETTE_HOP_COUNT,
        totalMs: DICE_ROULETTE_TOTAL_MS,
      });
      setPhase('rolling');
      setSpotVisible(true);
      setSpotWon(false);
      for (const hop of schedule) {
        timersRef.current.push(
          window.setTimeout(() => {
            if (isStale()) return;
            const current = engineRef.current;
            const currentMap = current?.map ?? null;
            current?.selectPlace(hop.place.id);
            if (currentMap !== null) {
              const point = currentMap.project([hop.place.lng, hop.place.lat]);
              setSpot({ x: point.x, y: point.y });
            }
            setActivePlaceName(hop.place.name);
            setHopTick((n) => n + 1);
            if (!hop.isFinal) {
              playSfx('diceTick');
              return;
            }
            setSpotWon(true);
            playSfx('celebrate');
            if (currentMap !== null) {
              attachWinnerSpotSync(currentMap, winPlace);
              // Viewport draws ease slightly in, never out past the
              // user's zoom; widened draws keep the overview nudge.
              const targetZoom = widenFlag
                ? Math.min(17.5, Math.max(currentMap.getZoom() + 0.9, 17.2))
                : Math.min(18.5, Math.max(currentMap.getZoom(), 17.2));
              currentMap.easeTo({
                center: [win.lng, win.lat],
                zoom: targetZoom,
                pitch: 0,
                bearing: 0,
                padding: WINNER_PADDING,
                duration: LOCK_ON_MS,
                easing: cubicOut,
              });
            }
            timersRef.current.push(
              window.setTimeout(() => {
                if (!isStale()) setPhase('revealed');
              }, RESULT_DELAY_MS),
            );
          }, HOP_START_MS + hop.atMs),
        );
      }
    },
    [attachWinnerSpotSync, clearRollTimers, detachMoveListener, trpcClient],
  );

  useEffect(() => {
    runRollRef.current = runRoll;
  });

  // Mount once: capture happens in the render effect above; the roll must
  // not re-fire when the fix or places refresh. StrictMode's simulated
  // remount reuses this instance, so cleanup defers its verdict to a
  // microtask that a remount cancels by flipping `aliveRef` back on.
  useEffect(() => {
    aliveRef.current = true;
    disposedRef.current = false;
    if (!startedRef.current) {
      startedRef.current = true;
      void runRollRef.current(picksRef.current, false);
    }
    return () => {
      aliveRef.current = false;
      queueMicrotask(() => {
        if (aliveRef.current) return;
        disposedRef.current = true;
        rollSeqRef.current += 1;
        clearRollTimers();
        detachMoveListener();
        if (!skipRestoreRef.current) {
          engineRef.current?.selectPlace(null);
          restoreSavedCamera();
        }
      });
    };
  }, [clearRollTimers, detachMoveListener, restoreSavedCamera]);

  const handleClose = (): void => {
    closedRef.current = true;
    rollSeqRef.current += 1;
    clearRollTimers();
    detachMoveListener();
    engineRef.current?.selectPlace(null);
    restoreSavedCamera();
    back();
  };

  const reroll = (): void => {
    const pickedId = result?.place?.id;
    let next = picks;
    if (pickedId !== undefined) {
      next = [...picks, pickedId];
      setPicks(next);
      writeDicePicks(next);
    }
    void runRoll(next, widen);
  };

  const widenPool = (): void => {
    setWiden(true);
    void runRoll(picks, true);
  };

  const place = result?.place ?? null;
  const reducedMotion = prefersReducedMotion();
  const rolling = phase === 'zoom-out' || phase === 'rolling';

  return (
    <>
      <button
        type="button"
        className={rolling ? 'scrim bm-dice-scrim-clear' : 'scrim'}
        aria-label="關閉"
        style={{ border: 0 }}
        onClick={handleClose}
      />
      <span
        className={spotWon ? 'spot win' : 'spot'}
        hidden={!spotVisible}
        style={{ left: spot.x, top: spot.y }}
        aria-hidden="true"
      >
        <i />
      </span>
      {rolling && !reducedMotion ? (
        <div className="bm-dice-ticker" role="status" aria-live="polite">
          <div className="bm-dice-ticker-head">
            <Icon name="dice" className="ic-s bm-dice-ticker-icon" />
            <span className="bm-dice-ticker-status">
              {phase === 'zoom-out'
                ? widen
                  ? '擴大附近範圍抽選中…'
                  : '正在準備抽選…'
                : spotWon
                  ? '就決定是這家！'
                  : '隨機抽選中…'}
            </span>
          </div>
          <div className="bm-dice-ticker-slot">
            <span
              key={hopTick}
              className={
                activePlaceName !== null
                  ? 'bm-dice-ticker-name bm-dice-ticker-name-roll'
                  : 'bm-dice-ticker-name bm-dice-ticker-name-placeholder'
              }
            >
              {activePlaceName ?? '尋找畫面中的店家…'}
            </span>
          </div>
        </div>
      ) : null}

      {phase === 'empty' ? (
        <div className="modal bot bm-dice-empty" role="dialog" aria-label="今天吃什麼">
          {usedBounds ? (
            <>
              <h2 className="big-t" style={{ fontSize: 26 }}>
                目前畫面內沒有開著的店
              </h2>
              <button type="button" className="b coral full" onClick={widenPool}>
                改抽附近的店
              </button>
            </>
          ) : (
            <>
              <h2 className="big-t" style={{ fontSize: 26 }}>
                附近現在沒有開著的店
              </h2>
              {widen ? (
                <button type="button" className="b line full" onClick={handleClose}>
                  好
                </button>
              ) : (
                <button type="button" className="b coral full" onClick={widenPool}>
                  放寬到 20 分鐘
                </button>
              )}
            </>
          )}
        </div>
      ) : null}

      {phase === 'revealed' && place !== null ? (
        <div
          className="modal bot dice-card bm-dice-card"
          role="dialog"
          aria-label="今天吃什麼"
          style={{ background: 'var(--c-bg)' }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              color: 'var(--c-coral-text)',
              fontWeight: 650,
              fontSize: 14,
            }}
          >
            <Icon name="dice" className="ic-s" />
            就決定是這家！
          </div>
          <h2 className="big-t" style={{ fontSize: 30, marginTop: -6 }}>
            今天吃{cuisineZh(place.category)}
          </h2>
          <button
            type="button"
            className="card flat bm-dice-place-link"
            aria-label={`查看 ${place.name} 詳細資訊`}
            onClick={() => {
              // `map-place` owns the camera from here; restoring the
              // pre-dice camera on unmount would fight its framing.
              skipRestoreRef.current = true;
              void navigate(`/map-place?id=${encodeURIComponent(place.id)}`);
            }}
          >
            <Tile cuisine={place.category} size="l" iconSize={44} className="bm-dice-tile" />
            <span
              style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}
            >
              <b style={{ fontSize: 19 }}>{place.name}</b>
              <small className="muted" style={{ fontSize: 13.5 }}>
                {metaLine(place)}
              </small>
              <small style={{ fontSize: 13.5 }}>
                <i className="dot" /> <span className="open-t">營業中</span>
                <span className="muted">
                  {place.closesAt === null ? '' : ` · 至 ${place.closesAt}`}
                  {` · 步行 ${place.walkMin} 分`}
                </span>
              </small>
            </span>
            <Icon name="chev" className="ic-s bm-dice-place-chev" />
          </button>
          <div className="b2">
            <button
              type="button"
              className="b ink"
              onClick={() => {
                // `map-nav` owns the camera from here; restoring the
                // pre-dice camera on unmount would fight its framing.
                skipRestoreRef.current = true;
                void navigate(`/map-nav?id=${encodeURIComponent(place.id)}`);
              }}
            >
              出發
            </button>
            <button type="button" className="b line" onClick={reroll}>
              再抽一次
            </button>
          </div>
          <button
            type="button"
            className="b coral full"
            onClick={() => {
              const draft = readMealDraft();
              writeMealDraft(
                draft === null
                  ? {
                      time: defaultMealSelection(Date.now()),
                      meet: null,
                      mode: 'fixed',
                      place: { id: place.id, name: place.name },
                      candidates: [],
                      searchState: { query: '', cuisine: null, budgetMax: null },
                      inviteUserIds: [],
                      lineInvite: false,
                      openToNearby: false,
                      approvalRequired: true,
                      womenOnly: false,
                      sameSchoolOnly: false,
                    }
                  : draft.mode === 'fixed'
                    ? { ...draft, place: { id: place.id, name: place.name } }
                    : {
                        ...draft,
                        candidates: draft.candidates.some((item) => item.id === place.id)
                          ? draft.candidates
                          : [...draft.candidates, { id: place.id, name: place.name }].slice(0, 6),
                      },
              );
              void navigate('/meal-new');
            }}
          >
            揪人一起吃
          </button>
        </div>
      ) : null}
    </>
  );
}
