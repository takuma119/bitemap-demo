/**
 * 一起滑 (`screens.md` §3, design.md §8): the meal's six-card deck swiped with
 * real pointer/touch gestures, each swipe saved through the retrying queue,
 * the teach animation on the first card and the resume/redeal rules.
 */
import {
  DECK_FLY_MS,
  DECK_NEXT_MS,
  DECK_SNAP_MS,
  DECK_TEACH_MS,
  type MealDeckCard,
} from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Creature, Hand, Icon, Page, Tag, catVar, foodIconUrl } from '../../ui';
import { cuisineZh, priceLabel } from '../map/browse';
import { dragVisual, release, type DeckRelease } from './deckGesture';
import { useToast } from './meal-shared';
import { createSwipeQueue } from './swipe-queue';
import { useDecisionRoute } from './useDecisionRoute';
import { useMeal, useMealDeck, useMealIdParam } from './useMeal';

/** Non-serialisable only; guest teach memory lives in the tab's storage. */
const TAUGHT_KEY = 'bm.deckTaught';

function readTaughtStorage(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(TAUGHT_KEY) === '1';
  } catch {
    return false;
  }
}

interface CardFaceProps {
  card: MealDeckCard;
  yesOpacity: number;
  noOpacity: number;
}

/** The ticket face shared by the front, the peeking cards and the flying card. */
function CardFace({ card, yesOpacity, noOpacity }: CardFaceProps): ReactNode {
  const price = priceLabel(card.priceMin, card.priceMax)?.replace('$', '') ?? '';
  return (
    <>
      <span className="dk-stamp yes" style={{ opacity: yesOpacity }}>
        想吃
      </span>
      <span className="dk-stamp no" style={{ opacity: noOpacity }}>
        不想吃
      </span>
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
  fromDx: number;
}

/** Remounts everything when the route's `?id=` changes. */
export function ChooseScreen(): ReactNode {
  const mealId = useMealIdParam();
  return <ChooseScreenInner key={mealId ?? 'none'} />;
}

function ChooseScreenInner(): ReactNode {
  const mealId = useMealIdParam();
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const mealQuery = useMeal(mealId);
  const deckQuery = useMealDeck(mealId);
  const trpc = useTRPC();
  const client = useTRPCClient();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  const { toast, showToast } = useToast();
  const markTaught = useMutation(trpc.meals.markTaught.mutationOptions());

  const meal = mealQuery.data;
  const deck = deckQuery.data;
  useDecisionRoute(meal);

  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [fly, setFly] = useState<ReleaseFly | null>(null);
  const [flyForward, setFlyForward] = useState(false);
  const [teachStopped, setTeachStopped] = useState(false);
  const [remoteTaught, setRemoteTaught] = useState(false);

  const pointer = useRef<{ id: number; startX: number } | null>(null);
  const marked = useRef(false);
  const prevRound = useRef<number | null>(null);

  const cards = deck?.cards ?? [];
  const swiped = useMemo(() => new Set(deck?.mySwipes.map((entry) => entry.placeId) ?? []), [deck]);
  const remaining = cards.filter(
    (card) =>
      !done.has(card.placeId) &&
      // A server-confirmed swipe must not pull the card out from under its
      // fly-off; the DECK_NEXT_MS step is the only thing that advances.
      !(swiped.has(card.placeId) && card.placeId !== fly?.card.placeId),
  );
  const front = remaining[0];
  const swipedCount = cards.length - remaining.length;
  const round = deck?.round ?? 1;

  const queue = useMemo(
    () =>
      mealId === null
        ? null
        : createSwipeQueue({
            mealId,
            round,
            send: (op) =>
              client.meals.swipe.mutate({ id: mealId, placeId: op.placeId, liked: op.liked }),
          }),
    [mealId, round, client],
  );

  useEffect(() => {
    if (queue === null) return undefined;
    queue.start();
    return () => queue.stop();
  }, [queue]);

  // A redeal changes the round while the screen is open: restart at card one.
  useEffect(() => {
    if (deck === undefined) return;
    if (prevRound.current !== null && prevRound.current !== deck.round) {
      setDone(new Set());
      setFly(null);
      setFlyForward(false);
      showToast('這幾家都沒人想吃，再發一組');
    }
    prevRound.current = deck.round;
  }, [deck, showToast]);

  const taught = remoteTaught || deck?.taught === true || readTaughtStorage();
  const teaching = !teachStopped && !taught && front !== undefined && swipedCount === 0;

  useEffect(() => {
    if (!teaching) return undefined;
    const timer = setTimeout(() => setTeachStopped(true), DECK_TEACH_MS);
    return () => clearTimeout(timer);
  }, [teaching]);

  // After the last card the strip is next (a decision routes there too).
  useEffect(() => {
    if (meal === undefined || meal.state !== 'choosing') return;
    if (mealId === null || cards.length === 0 || remaining.length > 0) return;
    void navigate(`/deck-strip?id=${encodeURIComponent(mealId)}`, { replace: true });
  }, [meal, mealId, cards.length, remaining.length, navigate]);

  // The fly-off: advance at DECK_NEXT_MS, keep the ghost for DECK_FLY_MS.
  useEffect(() => {
    if (!fly) return undefined;
    const raf = requestAnimationFrame(() => setFlyForward(true));
    const advance = setTimeout(() => {
      setDone((current) => {
        const next = new Set(current);
        next.add(fly.card.placeId);
        return next;
      });
    }, DECK_NEXT_MS);
    const clear = setTimeout(() => {
      setFly(null);
      setFlyForward(false);
    }, DECK_FLY_MS + 60);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(advance);
      clearTimeout(clear);
    };
  }, [fly]);

  useEffect(() => {
    if (!snapping) return undefined;
    const timer = setTimeout(() => setSnapping(false), DECK_SNAP_MS);
    return () => clearTimeout(timer);
  }, [snapping]);

  const markTaughtOnce = (): void => {
    if (marked.current) return;
    marked.current = true;
    setRemoteTaught(true);
    try {
      globalThis.sessionStorage?.setItem(TAUGHT_KEY, '1');
    } catch {
      /* private mode: the server flag still remembers for users */
    }
    markTaught.mutate(undefined);
  };

  const stopTeaching = (): void => {
    setTeachStopped(true);
    if (!taught) markTaughtOnce();
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (front === undefined || fly !== null) return;
    stopTeaching();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = { id: event.pointerId, startX: event.clientX };
    setSnapping(false);
    setDragging(true);
    setDx(0);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const active = pointer.current;
    if (active === null || active.id !== event.pointerId) return;
    setDx(event.clientX - active.startX);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const active = pointer.current;
    if (active === null || active.id !== event.pointerId) return;
    pointer.current = null;
    const delta = event.clientX - active.startX;
    setDragging(false);
    if (front === undefined) return;
    const result = release(delta, reducedMotion);
    if (result.kind === 'fly') {
      setDx(0);
      setSnapping(false);
      setFlyForward(false);
      setFly({ ...result, card: front, fromDx: delta });
      playSfx(result.liked ? 'swipeYes' : 'swipeNo');
      queue?.enqueue({ placeId: front.placeId, liked: result.liked });
      return;
    }
    setDx(0);
    setSnapping(true);
  };

  const visual = dragVisual(dragging ? dx : 0);
  const progress = Math.min(swipedCount + 1, cards.length || 6);
  const flyingFront = fly !== null && front !== undefined && front.placeId === fly.card.placeId;
  const ghost = fly !== null && !flyingFront;

  if (mealId === null) {
    return (
      <Page title="一起滑" back={false}>
        <p className="muted">找不到飯局</p>
      </Page>
    );
  }

  if (deck === undefined) {
    return (
      <Page title="一起滑" onBack={back}>
        <p className="muted">載入中…</p>
      </Page>
    );
  }

  return (
    <Page
      title="一起滑"
      onBack={back}
      right={
        <span className="hd-t muted" style={{ fontSize: 15, fontWeight: 600, textAlign: 'right' }}>
          {progress}/{cards.length || 6}
        </span>
      }
    >
      <div className="dk-prog">
        {cards.map((card, index) => (
          <i
            key={card.placeId}
            className={index < swipedCount ? 'done' : index === swipedCount ? 'cur' : ''}
          />
        ))}
      </div>
      <div className="deck" id="deck">
        {front === undefined ? null : (
          <div
            className={[
              'dk',
              'front',
              dragging ? 'drag' : '',
              teaching ? 'teach' : '',
              fly === null && swipedCount > 0 ? 'enter' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              ...cardStyle(front, 10),
              ...(flyingFront && fly !== null
                ? {
                    transition: flyForward
                      ? `transform ${fly.ms}ms cubic-bezier(.5,0,.75,.4), opacity ${fly.ms}ms`
                      : 'none',
                    transform: flyForward
                      ? `translateX(${fly.x}px) rotate(${fly.rotateDeg}deg)`
                      : `translateX(${fly.fromDx}px) rotate(${fly.fromDx / 16}deg)`,
                    opacity: flyForward ? 0 : 1,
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
            <CardFace
              card={front}
              yesOpacity={dragging && dx > 0 ? visual.stampOpacity : 0}
              noOpacity={dragging && dx < 0 ? visual.stampOpacity : 0}
            />
          </div>
        )}
        {remaining[1] === undefined ? null : (
          <div className="dk back1 enter" style={cardStyle(remaining[1], 9)}>
            <CardFace card={remaining[1]} yesOpacity={0} noOpacity={0} />
          </div>
        )}
        {remaining[2] === undefined ? null : (
          <div className="dk back2 enter" style={cardStyle(remaining[2], 8)}>
            <CardFace card={remaining[2]} yesOpacity={0} noOpacity={0} />
          </div>
        )}
        {teaching ? (
          <span className="dk-hand">
            <Hand />
          </span>
        ) : null}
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
            <CardFace card={fly.card} yesOpacity={0} noOpacity={0} />
          </div>
        ) : null}
      </div>
      <div className={`dk-hint${teaching ? ' teach' : ''}`}>
        <span className={`h-no${visual.hint === 'nope' ? ' lit' : ''}`}>
          <Icon name="back" className="ic-s" />
          不想吃
        </span>
        <span className="h-mid">左右滑</span>
        <span className={`h-yes${visual.hint === 'like' ? ' lit' : ''}`}>
          想吃
          <Icon name="chev" className="ic-s" />
        </span>
      </div>
      <p className="cap">大家各自滑，滑完才看得到結果</p>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
