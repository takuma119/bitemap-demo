/**
 * 一起滑: real pointer/touch left-right swipe deck with follow-finger rotation,
 * fly-out and snap-back animations (`deckGesture.ts`). A right swipe or 想吃
 * casts the same `meals.vote` the /meal 投票 buttons use, a left swipe or 先跳過
 * withdraws my vote when I had one — so both screens show the same tallies.
 * The screen never redirects by itself; back to /meal stays in the header.
 */
import {
  DECK_FLY_MS,
  DECK_NEXT_MS,
  DECK_SNAP_MS,
  type MealDeckCard,
  type MealView,
} from '@bitemap/shared';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { Button, Creature, Icon, Page, Tag, catVar, foodIconUrl } from '../../ui';
import { cuisineZh, priceLabel } from '../map/browse';
import { dragVisual, release, type DeckRelease } from './deckGesture';
import { useToast } from './meal-shared';
import { useMeal, useMealDeck, useMealIdParam } from './useMeal';
import './ChooseScreen.css';

type MealOption = MealView['options'][number];

function voteBadge(option: MealOption | undefined): ReactNode {
  if (option === undefined) return null;
  return (
    <span
      className={`bm-dk-vote${option.myVote ? ' is-mine' : ''}`}
      data-vote-badge
      data-voted={option.myVote ? '' : undefined}
    >
      {option.myVote ? `已投票 · ${option.votes} 票` : `${option.votes} 票`}
    </span>
  );
}

function CardFace({
  card,
  option,
}: {
  card: MealDeckCard;
  option: MealOption | undefined;
}): ReactNode {
  const price = priceLabel(card.priceMin, card.priceMax)?.replace('$', '') ?? '';
  return (
    <>
      <div className="dk-hero">
        <Tag className="dk-cat">{cuisineZh(card.category)}</Tag>
        {card.friendSignal === null ? null : (
          <span className="dk-fr">
            <Creature species="pig" size={22} />
            {card.friendSignal.name}上週來過
          </span>
        )}
        <img
          className="fi"
          src={foodIconUrl(card.category)}
          alt=""
          draggable={false}
          style={{ width: 104, height: 104 }}
        />
        {voteBadge(option)}
      </div>
      <div className="dk-body">
        <h3>{card.name}</h3>
        <span className="muted dk-addr">{card.address ?? ''}</span>
        <div className="dk-facts">
          <span>
            <Icon name="walk" className="ic-s" />
            <b>{card.walkMin} 分</b>
            <small>步行</small>
          </span>
          <span>
            <Icon name="cash" className="ic-s" />
            <b>{price}</b>
            <small>價位</small>
          </span>
          <span>
            <Icon name="clock" className="ic-s" />
            <b>{card.closesAtMeet ?? '—'}</b>
            <small>營業到</small>
          </span>
        </div>
        {card.why === null ? null : <span className="dk-why">「{card.why}」</span>}
        {card.rating === null ? null : (
          <small className="faint">
            ★{card.rating.toFixed(1)}（{card.ratingCount ?? 0}）
          </small>
        )}
      </div>
    </>
  );
}

function cardStyle(card: MealDeckCard, zIndex: number): CSSProperties {
  return { '--cat': catVar(card.category), zIndex } as CSSProperties;
}

interface ReleaseFly extends Extract<DeckRelease, { kind: 'fly' }> {
  card: MealDeckCard;
}

export function ChooseScreen(): ReactNode {
  const mealId = useMealIdParam();
  return <ChooseScreenInner key={mealId ?? 'none'} />;
}

function ChooseScreenInner(): ReactNode {
  const mealId = useMealIdParam();
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const navigate = useNavigate();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const reducedMotion = useReducedMotion();
  const { toast, showToast } = useToast();

  const mealQuery = useMeal(mealId);
  const meal = mealQuery.data;
  const deckQuery = useMealDeck(meal?.mode === 'swipe' ? mealId : null);

  // The /meal vote buttons and this deck share one source of truth: `meals.vote`.
  const invalidateMeal = (): void => {
    if (mealId === null) return;
    void queryClient.invalidateQueries({ queryKey: trpc.meals.get.queryKey({ id: mealId }) });
    void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
  };
  const vote = useMutation(
    trpc.meals.vote.mutationOptions({
      onSuccess: invalidateMeal,
      onError: (error) => showToast(error.message || '投票失敗，請再試一次'),
    }),
  );

  const placeIds =
    meal?.mode === 'fixed'
      ? meal.place === null
        ? []
        : [meal.place.id]
      : (meal?.options.map((option) => option.placeId) ?? []);

  const details = useQueries({
    queries: placeIds.map((id) => ({ ...trpc.places.get.queryOptions({ id }), retry: false })),
  });

  const deckCards = new Map(deckQuery.data?.cards.map((card) => [card.placeId, card]) ?? []);
  const cards = placeIds
    .map((id, position): MealDeckCard | null => {
      const existing = deckCards.get(id);
      if (existing !== undefined) return existing;
      const place = details[position]?.data;
      if (place === undefined) return null;
      return {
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
      };
    })
    .filter((card): card is MealDeckCard => card !== null);

  const [index, setIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dx, setDx] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const [fly, setFly] = useState<ReleaseFly | null>(null);
  const [ghost, setGhost] = useState(false);

  const pointer = useRef<{ id: number; startX: number; dx: number } | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      for (const timer of activeTimers) window.clearTimeout(timer);
      activeTimers.length = 0;
    };
  }, []);

  const total = cards.length;
  const safeIndex = total === 0 ? 0 : ((index % total) + total) % total;
  const front = cards[safeIndex];
  const nextCard = total > 1 ? cards[(safeIndex + 1) % total] : undefined;
  const thirdCard = total > 2 ? cards[(safeIndex + 2) % total] : undefined;

  const optionByPlace = new Map((meal?.options ?? []).map((row) => [row.placeId, row]));
  // `meals.vote` itself answers 409 outside a swipe-mode choosing meal.
  const canVote = meal !== undefined && meal.mode === 'swipe' && meal.state === 'choosing';

  /**
   * Casts only the toggle that matches the gesture: a like never withdraws an
   * existing vote, and a skip only withdraws my own (a place nobody voted for
   * just advances).
   */
  const voteFor = (placeId: string, liked: boolean): void => {
    const option = optionByPlace.get(placeId);
    if (!canVote || mealId === null || option === undefined) return;
    if (option.myVote === liked) return;
    vote.mutate({ id: mealId, placeId, liked });
  };

  const schedule = (fn: () => void, ms: number): void => {
    const id = window.setTimeout(fn, ms);
    timers.current.push(id);
  };

  /** Votes for the gesture, then flies the card off. False when there is no next card. */
  const commitFly = (direction: 1 | -1, card: MealDeckCard): boolean => {
    voteFor(card.placeId, direction > 0);
    if (total <= 1) return false;
    const outcome = release(direction * 140, reducedMotion);
    if (outcome.kind !== 'fly') return false;
    playSfx(direction > 0 ? 'swipeYes' : 'swipeNo');
    setFly({ ...outcome, card });
    setGhost(false);

    // Advance immediately after DECK_NEXT_MS while the flying ghost finishes exiting.
    schedule(() => {
      setIndex((current) => (current + (direction < 0 ? 1 : -1) + total) % total);
      setGhost(true);
    }, DECK_NEXT_MS);

    schedule(() => {
      setFly(null);
      setGhost(false);
    }, DECK_FLY_MS + 40);
    return true;
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (fly !== null || front === undefined) return;
    setSnapping(false);
    setDragging(true);
    setDx(0);
    pointer.current = { id: event.pointerId, startX: event.clientX, dx: 0 };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may have no active pointer.
    }
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (pointer.current === null || pointer.current.id !== event.pointerId) return;
    const nextDx = event.clientX - pointer.current.startX;
    pointer.current.dx = nextDx;
    setDx(nextDx);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (pointer.current === null || pointer.current.id !== event.pointerId) return;
    const finalDx = pointer.current.dx;
    pointer.current = null;
    setDragging(false);
    setDx(0);

    if (front === undefined) return;
    const decision = release(finalDx, reducedMotion);
    if (decision.kind === 'fly' && commitFly(decision.liked ? 1 : -1, front)) {
      return;
    }
    setSnapping(true);
    schedule(() => setSnapping(false), DECK_SNAP_MS);
  };

  const act = (direction: 1 | -1): void => {
    if (front === undefined || fly !== null) return;
    if (!commitFly(direction, front)) {
      setSnapping(true);
      schedule(() => setSnapping(false), DECK_SNAP_MS);
    }
  };

  const visual = dragVisual(dragging ? dx : 0);
  const flyingFront = fly !== null && !ghost;
  // The stamp fades and grows with the drag distance, then stays lit while the
  // card flies off in that direction.
  const stampSide =
    flyingFront && fly !== null ? (fly.liked ? 1 : -1) : dragging && dx !== 0 ? Math.sign(dx) : 0;
  const stampOpacity = flyingFront ? 1 : visual.stampOpacity;
  // The stamp grows with the drag, like the v5 teach animation's squash.
  const stampScale = (0.84 + 0.16 * stampOpacity).toFixed(3);
  const yesStamp = {
    opacity: stampSide > 0 ? stampOpacity : 0,
    transform: `rotate(-12deg) scale(${stampScale})`,
  } as CSSProperties;
  const noStamp = {
    opacity: stampSide < 0 ? stampOpacity : 0,
    transform: `rotate(12deg) scale(${stampScale})`,
  } as CSSProperties;

  if (mealId === null || mealQuery.isError) {
    return (
      <Page title="一起滑" onBack={back}>
        <p className="muted">找不到這個飯局</p>
      </Page>
    );
  }

  return (
    <Page
      title="一起滑"
      onBack={back}
      right={
        <span className="hd-t muted">
          {total === 0 ? 0 : safeIndex + 1}/{total}
        </span>
      }
    >
      <div className="dk-prog">
        {cards.map((item, position) => (
          <i
            key={item.placeId}
            className={position < safeIndex ? 'done' : position === safeIndex ? 'cur' : ''}
          />
        ))}
      </div>

      {front === undefined ? (
        <p className="muted">
          {meal === undefined || details.some((detail) => detail.isPending)
            ? '載入餐廳中…'
            : '目前沒有可瀏覽的餐廳'}
        </p>
      ) : (
        <div className="deck" id="deck">
          <div
            className={`dk front${flyingFront ? ' flying' : ''}`}
            style={{
              ...cardStyle(front, 10),
              ...(flyingFront && fly !== null
                ? {
                    transition: `transform ${fly.ms}ms ease-out, opacity ${fly.ms}ms ease-out`,
                    transform: `translateX(${fly.x}px) rotate(${fly.rotateDeg}deg)`,
                    opacity: 0,
                  }
                : dragging
                  ? {
                      transition: 'none',
                      transform: `translateX(${dx}px) rotate(${visual.rotateDeg}deg)`,
                    }
                  : snapping
                    ? {
                        transition: `transform ${DECK_SNAP_MS}ms cubic-bezier(.2,.9,.3,1.25)`,
                        transform: 'none',
                      }
                    : { transform: 'none' }),
            }}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            data-place-id={front.placeId}
            data-flying={flyingFront ? '' : undefined}
          >
            <CardFace card={front} option={optionByPlace.get(front.placeId)} />
            <span className="dk-stamp yes" style={yesStamp}>
              想吃！
            </span>
            <span className="dk-stamp no" style={noStamp}>
              先跳過
            </span>
          </div>

          {nextCard === undefined ? null : (
            <div className="dk back1 enter" style={cardStyle(nextCard, 9)}>
              <CardFace card={nextCard} option={optionByPlace.get(nextCard.placeId)} />
            </div>
          )}

          {thirdCard === undefined ? null : (
            <div className="dk back2 enter" style={cardStyle(thirdCard, 8)}>
              <CardFace card={thirdCard} option={optionByPlace.get(thirdCard.placeId)} />
            </div>
          )}

          {ghost && fly !== null ? (
            <div
              className="dk front flying"
              style={{
                ...cardStyle(fly.card, 30),
                transform: `translateX(${fly.x}px) rotate(${fly.rotateDeg}deg)`,
                opacity: 0,
                pointerEvents: 'none',
              }}
              data-flying
              data-place-id={fly.card.placeId}
            >
              <CardFace card={fly.card} option={optionByPlace.get(fly.card.placeId)} />
              <span className="dk-stamp yes" style={yesStamp}>
                想吃！
              </span>
              <span className="dk-stamp no" style={noStamp}>
                先跳過
              </span>
            </div>
          ) : null}
        </div>
      )}

      <div className="dk-hint">
        <span className={`h-no${visual.hint === 'nope' ? ' lit' : ''}`}>
          <Icon name="back" className="ic-s" />
          先跳過
        </span>
        <span className="h-mid">{canVote ? '左滑跳過 · 右滑投票' : '投票已結束 · 僅供瀏覽'}</span>
        <span className={`h-yes${visual.hint === 'like' ? ' lit' : ''}`}>
          想吃
          <Icon name="chev" className="ic-s" />
        </span>
      </div>

      {front === undefined ? null : (
        <>
          <div className="bm-dk-actions">
            <Button variant="line" full disabled={!canVote} onClick={() => act(-1)}>
              <Icon name="back" className="ic-s" />
              先跳過
            </Button>
            <Button variant="coral" full disabled={!canVote} onClick={() => act(1)}>
              <Icon name="check" className="ic-s" />
              想吃
            </Button>
          </div>
          <button type="button" className="link bm-dk-back" onClick={back}>
            回飯局看票數
          </button>
          {toast === null ? null : (
            <span className="bm-dk-toast" role="status">
              {toast}
            </span>
          )}
          <button
            type="button"
            className="link bm-deck-detail"
            onClick={() => void navigate(`/map-place?id=${encodeURIComponent(front.placeId)}`)}
          >
            查看餐廳詳情
          </button>
        </>
      )}
    </Page>
  );
}
