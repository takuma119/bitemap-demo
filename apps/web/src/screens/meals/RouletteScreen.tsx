/**
 * 平手轉盤 (`screens.md` §3, rules.md §8.6): the synced tie roulette. Every
 * phone derives the countdown, the 3.6 s strip spin and the result from the
 * same `decidedAt` and its own estimated clock offset, so the winner lands at
 * the same instant everywhere. The pure maths comes from `@bitemap/shared`.
 */
import {
  ROULETTE_LANDING_INDEX,
  SPIN_START_DELAY_MS,
  rouletteFrame,
  roulettePointerIndex,
  rouletteStrip,
  type MealDeckCard,
  type RoulettePhase,
} from '@bitemap/shared';
import { useQueries } from '@tanstack/react-query';
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { recordClockSample, serverNow } from '../../lib/clock-samples';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Bang, Button, Icon, Page, Tag, Tile, catVar, foodIconUrl } from '../../ui';
import { useMeal, useMealDeck, useMealIdParam } from './useMeal';
import { meetClock, walkMinutesOf } from './meal-shared';
import { MealNextCard } from './parts';

interface RouletteVisual {
  phase: RoulettePhase;
  countdown: number;
  translateX: number;
  blur: number;
}

const FALLBACK_WIDTH_PX = 330;
const RING_CIRCUMFERENCE = 138.2;

function measureWidth(element: HTMLDivElement | null): number {
  return element !== null && element.clientWidth > 0 ? element.clientWidth : FALLBACK_WIDTH_PX;
}

function initialVisual(decidedAt: number | null, reducedMotion: boolean): RouletteVisual {
  if (reducedMotion) return { phase: 'result', countdown: 0, translateX: 0, blur: 0 };
  if (decidedAt === null) return { phase: 'countdown', countdown: 3, translateX: 0, blur: 0 };
  const frame = rouletteFrame(serverNow(), decidedAt, FALLBACK_WIDTH_PX);
  return { phase: frame.phase, countdown: frame.countdown, translateX: frame.translateX, blur: 0 };
}

export function RouletteScreen(): ReactNode {
  const mealId = useMealIdParam();
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const mealQuery = useMeal(mealId);
  const deckQuery = useMealDeck(mealId);
  const trpc = useTRPC();
  const client = useTRPCClient();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();

  const meal = mealQuery.data;
  const decision = meal?.decision ?? null;
  const tiedIds = decision?.roulette?.tied ?? [];
  const tiedDetails = useQueries({
    queries: tiedIds.map((id) => ({ ...trpc.places.get.queryOptions({ id }), retry: false })),
  });
  const [localDecidedAt, setLocalDecidedAt] = useState<number | null>(null);
  const decidedAt = localDecidedAt ?? decision?.decidedAt ?? null;

  const [frame, setFrame] = useState<RouletteVisual>(() => initialVisual(decidedAt, reducedMotion));
  const [resultAt, setResultAt] = useState<number | null>(() =>
    initialVisual(decidedAt, reducedMotion).phase === 'result' ? Date.now() : null,
  );
  const resultAtRef = useRef<number | null>(resultAt);
  const winRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const ptrRef = useRef<HTMLSpanElement>(null);
  const lastX = useRef(0);
  const lastIndex = useRef(-1);
  const celebratedRef = useRef(false);

  // At least three clock samples on mount; the first came from `meals.get`.
  useEffect(() => {
    if (mealId === null) return undefined;
    let cancelled = false;
    void (async () => {
      for (let index = 0; index < 2; index += 1) {
        if (cancelled) return;
        const sentAt = Date.now();
        try {
          const data = await client.meals.get.query({ id: mealId });
          recordClockSample({ sentAt, receivedAt: Date.now(), serverNow: data.serverNow });
        } catch {
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mealId, client]);

  useEffect(() => {
    if (reducedMotion) return undefined;
    if (decidedAt === null) return undefined;
    let raf = 0;
    lastX.current = 0;
    lastIndex.current = -1;
    celebratedRef.current = false;
    const tick = (): void => {
      const now = serverNow();
      const width = measureWidth(winRef.current);
      const derived = rouletteFrame(now, decidedAt, width);
      const moved = Math.abs(derived.translateX - lastX.current);
      lastX.current = derived.translateX;
      const blur = derived.phase === 'spinning' && moved > 7 ? Math.min(3, moved / 9) : 0;
      setFrame({
        phase: derived.phase,
        countdown: derived.countdown,
        translateX: derived.translateX,
        blur,
      });
      if (derived.phase === 'result' && resultAtRef.current === null) {
        const at = Date.now();
        resultAtRef.current = at;
        setResultAt(at);
      }
      if (derived.phase !== 'result') raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [decidedAt, reducedMotion]);

  // Pointer ticks once per card as the strip passes it.
  useEffect(() => {
    const pointer = ptrRef.current;
    if (pointer === null || frame.phase !== 'spinning') return;
    const index = roulettePointerIndex(frame.translateX, measureWidth(winRef.current));
    if (index === lastIndex.current) return;
    lastIndex.current = index;
    playSfx('diceTick');
    pointer.classList.remove('tick');
    void pointer.offsetWidth;
    pointer.classList.add('tick');
  }, [frame]);

  // Celebrate once when the strip lands (or jumps straight to the result).
  useEffect(() => {
    if (frame.phase !== 'landed' && frame.phase !== 'result') return;
    if (celebratedRef.current) return;
    celebratedRef.current = true;
    playSfx('celebrate');
  }, [frame.phase]);

  if (mealId === null) {
    return (
      <Page title="平手轉盤" back={false}>
        <p className="muted">找不到飯局</p>
      </Page>
    );
  }

  if (meal === undefined) {
    return (
      <Page title="平手轉盤" onBack={back}>
        <p className="muted">載入中…</p>
      </Page>
    );
  }

  const winnerId = decision?.roulette?.winnerId ?? decision?.placeId ?? '';
  const cardByPlace = new Map<string, MealDeckCard>(
    (deckQuery.data?.cards ?? []).map((card) => [card.placeId, card]),
  );
  tiedIds.forEach((id, position) => {
    if (cardByPlace.has(id)) return;
    const place = tiedDetails[position]?.data;
    if (place === undefined) return;
    cardByPlace.set(id, {
      placeId: id,
      position: Math.min(position, 5),
      name: place.name,
      category: place.category,
      address: place.address,
      lat: place.lat,
      lng: place.lng,
      walkMin: place.walkMin,
      priceMin: place.priceMin,
      priceMax: place.priceMax,
      openAtMeet: null,
      closesAtMeet: null,
      why: place.why,
      rating: place.rating,
      ratingCount: place.ratingCount,
      friendSignal: null,
    });
  });
  const tiedCards = tiedIds
    .map((id) => cardByPlace.get(id))
    .filter((card): card is MealDeckCard => card !== undefined);
  const winner = meal.place;
  const winnerName = winner?.name ?? cardByPlace.get(winnerId)?.name ?? '這家店';
  const walk = walkMinutesOf(meal);
  const spinProgress =
    decidedAt === null
      ? 0
      : Math.min(1, Math.max(0, (serverNow() - decidedAt) / SPIN_START_DELAY_MS));
  const stripItems =
    tiedCards.length === 0 ? [] : rouletteStrip(tiedCards, Math.max(0, tiedIds.indexOf(winnerId)));

  const spinNow = (): void => {
    resultAtRef.current = null;
    celebratedRef.current = false;
    setResultAt(null);
    setLocalDecidedAt(serverNow() - SPIN_START_DELAY_MS);
  };

  const replay = (): void => {
    resultAtRef.current = null;
    celebratedRef.current = false;
    setResultAt(null);
    setLocalDecidedAt(serverNow());
  };

  const candidateCard = (card: MealDeckCard, index: number): ReactNode => (
    <div className="rl-cand" key={card.placeId} style={{ animationDelay: `${index * 0.6}s` }}>
      <Tile cuisine={card.category} iconSize={46} />
      <b>{card.name}</b>
      <span
        className="muted"
        style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 3 }}
      >
        <Icon name="bowl" className="ic-s" />
        {meal.options.find((entry) => entry.placeId === card.placeId)?.votes ?? 0} 人
      </span>
    </div>
  );

  return (
    <Page title="平手轉盤" onBack={back}>
      <div
        className="rl"
        data-phase={frame.phase}
        data-winner={winnerId}
        data-result-at={resultAt ?? undefined}
      >
        <div
          className="card rl-s"
          data-st="0"
          hidden={frame.phase !== 'countdown'}
          style={{ alignItems: 'center', textAlign: 'center', padding: '22px 16px' }}
        >
          <Tag variant="coral">平手</Tag>
          <h2 className="big-t" style={{ fontSize: 27 }}>
            {tiedIds.length === 2 ? '兩家一樣多人想吃' : `${tiedIds.length} 家一樣多人想吃`}
          </h2>
          {tiedCards.length === 2 ? (
            <div className="rl-two">
              {tiedCards
                .map((card, index) => candidateCard(card, index))
                .reduce<ReactNode[]>((nodes, candidate, index) => {
                  if (index > 0) {
                    nodes.push(
                      <span className="rl-vs" key="vs">
                        VS
                      </span>,
                    );
                  }
                  nodes.push(candidate);
                  return nodes;
                }, [])}
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 8,
                width: '100%',
              }}
            >
              {tiedCards.map((card, index) => candidateCard(card, index))}
            </div>
          )}
          <div className="rl-count">
            <span className="rl-ring">
              <svg viewBox="0 0 52 52" aria-hidden="true">
                <circle cx="26" cy="26" r="22" fill="none" stroke="var(--c-line)" strokeWidth="4" />
                <circle
                  className="rl-arc"
                  cx="26"
                  cy="26"
                  r="22"
                  fill="none"
                  stroke="var(--c-coral-hi)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE * (1 - spinProgress)}
                />
              </svg>
              <b>{frame.countdown === 0 ? 3 : frame.countdown}</b>
            </span>
            <span className="rl-ct">
              <b>轉盤決定</b>
              <small className="muted">每支手機轉出來都一樣</small>
            </span>
            <Button variant="ink" sm onClick={spinNow}>
              現在轉
            </Button>
          </div>
        </div>

        <div
          className="card rl-s"
          data-st="1"
          hidden={frame.phase !== 'spinning' && frame.phase !== 'landed'}
          style={{ padding: '20px 0 22px', overflow: 'hidden', alignItems: 'center' }}
        >
          <span className="lab">轉盤決定中…</span>
          <div className="rl-win" ref={winRef}>
            <span className="rl-ptr" ref={ptrRef} />
            <div
              className="rl-strip"
              ref={stripRef}
              style={{
                transform: `translateX(${frame.translateX.toFixed(1)}px)`,
                filter: frame.blur > 0 ? `blur(${frame.blur.toFixed(1)}px)` : 'none',
              }}
            >
              {stripItems.map((card, index) => (
                <div
                  key={`${index}-${card.placeId}`}
                  className={`rl-it${index === ROULETTE_LANDING_INDEX && frame.phase === 'landed' ? ' won' : ''}`}
                  style={{ '--cat': catVar(card.category) } as CSSProperties}
                >
                  <img
                    className="fi"
                    src={foodIconUrl(card.category)}
                    alt=""
                    draggable={false}
                    style={{ width: 54, height: 54 }}
                  />
                  <b>{card.name}</b>
                </div>
              ))}
            </div>
            <div className="rl-frame" />
          </div>
        </div>

        <div
          className="rl-s"
          data-st="2"
          hidden={frame.phase !== 'result'}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div className="card rl-res">
            <div className="rl-burst" aria-hidden="true">
              {Array.from({ length: 16 }, (_, index) => (
                <i
                  key={index}
                  style={
                    {
                      '--a': `${(index * 22.5).toFixed(1)}deg`,
                      '--d': `${58 + (index % 3) * 16}px`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
            {winner === null ? (
              <Tile
                cuisine={cardByPlace.get(winnerId)?.category ?? 'bento'}
                iconSize={64}
                className="bm-rl-tile"
              />
            ) : (
              <Tile cuisine={winner.category} iconSize={64} className="bm-rl-tile" />
            )}
            <h2 className="big-t" style={{ fontSize: 30 }}>
              <Bang>就吃 {winnerName}！</Bang>
            </h2>
            <span className="muted" style={{ fontSize: 14 }}>
              {meetClock(meal.meetAt)} {meal.meet.label}集合，一起走 {walk} 分
            </span>
            <Button
              variant="ink"
              full
              onClick={() => void navigate(`/map-nav?meal=${encodeURIComponent(meal.id)}`)}
            >
              出發
            </Button>
          </div>
          <MealNextCard meal={meal} />
          <button type="button" className="link q" style={{ alignSelf: 'center' }} onClick={replay}>
            再看一次
          </button>
        </div>
      </div>
    </Page>
  );
}
