/**
 * 今天吃什麼 (§17): ask the server for a weighted pick, hop v5's ring across
 * the visible labels, then show v5's result card. Reduced motion skips the
 * hop and shows the card at once.
 */
import type { PlaceSummary } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import type { MapEngine } from '../../map/MapContext';
import { useMapEngine } from '../../map/MapContext';
import { toPlaceFilters, useMapFilters } from '../../map/filters';
import { Icon, Tile } from '../../ui';
import { readMealDraft, writeMealDraft } from '../meals/mealDraft';
import { defaultMealSelection } from '../meals/mealNewModel';
import { cuisineZh, priceLabel } from './browse';

export const DICE_PICKS_STORAGE_KEY = 'bm.dicePicks';

const HOP_TOTAL_MS = 2200;
const HOP_COUNT = 12;
const HOP_START_MS = 100;
const RESULT_DELAY_MS = 260;
const MAX_OTHER_LABELS = 5;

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

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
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

export function MapDiceSheet() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/');
  const engine = useMapEngine();
  const filters = useMapFilters();

  const [picks, setPicks] = useState<string[]>(readDicePicks);
  const [widen, setWiden] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [spot, setSpot] = useState<Point>({ x: 0, y: 0 });
  const [spotVisible, setSpotVisible] = useState(false);
  const [spotWon, setSpotWon] = useState(false);

  const origin = diceOrigin(engine);
  const input = {
    ...origin,
    ...toPlaceFilters(filters),
    exclude: picks,
    ...(widen ? { widen: true } : {}),
  };
  const query = useQuery(trpc.places.dice.queryOptions(input));
  const data = query.data;

  const map = engine?.map ?? null;
  const mapReady = engine?.mapReady ?? false;
  const places = engine?.places ?? [];
  const flyTo = engine?.flyTo;

  useEffect(() => {
    if (data === undefined || data.place === null) return undefined;
    const win = data.place;
    const reduced = prefersReducedMotion();
    const timers: number[] = [];

    const winPoint = (): Point | null => {
      if (map === null || !mapReady) return null;
      const point = map.project([win.lng, win.lat]);
      return { x: point.x, y: point.y };
    };

    // Reduced motion and a missing map show the card at once; position the
    // ring on the winner when one is available, and never on another label.
    if (reduced || map === null || !mapReady) {
      timers.push(
        window.setTimeout(() => {
          const point = winPoint();
          if (point !== null) setSpot(point);
          setSpotWon(true);
          setSpotVisible(point !== null);
          setRevealed(true);
          playSfx('celebrate');
        }, 0),
      );
      return () => {
        for (const timer of timers) window.clearTimeout(timer);
      };
    }

    // Another label's projected point, only while it is on screen.
    const onScreen = (point: Point): boolean => {
      const rect = map.getContainer().getBoundingClientRect();
      return point.x >= 0 && point.x <= rect.width && point.y >= 0 && point.y <= rect.height;
    };

    const start = (): void => {
      const target = winPoint();
      if (target === null) {
        setRevealed(true);
        playSfx('celebrate');
        return;
      }
      const others: Point[] = [];
      const labels = document.querySelectorAll<HTMLElement>('.lbl[data-place-id]');
      for (const label of labels) {
        const id = label.dataset.placeId;
        if (id === undefined || id === win.id) continue;
        const place = places.find((entry) => entry.id === id);
        if (place === undefined) continue;
        const projected = map.project([place.lng, place.lat]);
        const point = { x: projected.x, y: projected.y };
        if (!onScreen(point)) continue;
        others.push(point);
        if (others.length >= MAX_OTHER_LABELS) break;
      }
      const cycle = [...others, target];
      const step = HOP_TOTAL_MS / HOP_COUNT;
      setSpotVisible(true);
      setSpotWon(false);
      for (let k = 0; k < HOP_COUNT; k += 1) {
        const point = cycle[k % cycle.length];
        if (point === undefined) continue;
        timers.push(
          window.setTimeout(
            () => {
              setSpot(point);
              playSfx('diceTick');
            },
            HOP_START_MS + k * step,
          ),
        );
      }
      timers.push(
        window.setTimeout(
          () => {
            setSpot(target);
            setSpotWon(true);
            setRevealed(true);
            playSfx('celebrate');
          },
          HOP_START_MS + HOP_COUNT * step + RESULT_DELAY_MS,
        ),
      );
    };

    const target = winPoint();
    if (target !== null && !onScreen(target) && flyTo !== undefined) {
      flyTo(win.lat, win.lng);
      timers.push(window.setTimeout(start, 700));
    } else {
      timers.push(window.setTimeout(start, 0));
    }

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [data, map, mapReady, places, flyTo]);

  const reroll = () => {
    const pickedId = data?.place?.id;
    if (pickedId !== undefined) {
      const next = [...picks, pickedId];
      setPicks(next);
      writeDicePicks(next);
    }
    setRevealed(false);
    setSpotVisible(false);
    setSpotWon(false);
  };

  const widenPool = () => {
    setWiden(true);
    setRevealed(false);
    setSpotVisible(false);
    setSpotWon(false);
  };

  const place = data?.place ?? null;
  const empty = data !== undefined && data.place === null;

  return (
    <>
      <button
        type="button"
        className="scrim"
        aria-label="關閉"
        style={{ border: 0 }}
        onClick={back}
      />
      <span
        className={spotWon ? 'spot win' : 'spot'}
        hidden={!spotVisible}
        style={{ left: spot.x, top: spot.y }}
        aria-hidden="true"
      >
        <i />
      </span>

      {empty ? (
        <div className="modal bot bm-dice-empty" role="dialog" aria-label="今天吃什麼">
          <h2 className="big-t" style={{ fontSize: 26 }}>
            附近現在沒有開著的店
          </h2>
          {widen ? (
            <button type="button" className="b line full" onClick={back}>
              好
            </button>
          ) : (
            <button type="button" className="b coral full" onClick={widenPool}>
              放寬到 20 分鐘
            </button>
          )}
        </div>
      ) : null}

      {revealed && place !== null ? (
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
          <div
            className="card flat"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}
          >
            <Tile cuisine={place.category} size="l" iconSize={44} className="bm-dice-tile" />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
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
          </div>
          <div className="b2">
            <button
              type="button"
              className="b ink"
              onClick={() => void navigate(`/map-nav?id=${encodeURIComponent(place.id)}`)}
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
