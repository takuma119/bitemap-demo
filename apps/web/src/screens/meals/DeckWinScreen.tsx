/**
 * 全員想吃 (`screens.md` §3): the unanimous result, the 接下來 member line,
 * 我到了 posted to the meal chat and the walk/share actions.
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useReducedMotion } from '../../lib/useReducedMotion';
import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { Bang, Button, Creature, Page } from '../../ui';
import { useMeal, useMealIdParam } from './useMeal';
import { meetClock, useToast, walkMinutesOf } from './meal-shared';
import { MealNextCard, SharePlanButton } from './parts';

export function DeckWinScreen(): ReactNode {
  const mealId = useMealIdParam();
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const mealQuery = useMeal(mealId);
  const trpc = useTRPC();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  const { toast, showToast } = useToast();
  const send = useMutation(trpc.conversations.send.mutationOptions());

  useEffect(() => {
    playSfx('celebrate');
  }, []);

  const meal = mealQuery.data;

  if (mealId === null) {
    return (
      <Page title="一起滑" back={false}>
        <p className="muted">找不到飯局</p>
      </Page>
    );
  }

  if (meal === undefined) {
    return (
      <Page title="一起滑" onBack={back}>
        <p className="muted">載入中…</p>
      </Page>
    );
  }

  const place = meal.place;
  if (place === null) {
    return (
      <Page title="一起滑" onBack={back}>
        <p className="muted">這個飯局還沒有決定的店</p>
      </Page>
    );
  }

  const walk = walkMinutesOf(meal);
  const myName = meal.members.find((member) => member.me)?.name ?? '我';

  const arrived = (): void => {
    send.mutate(
      {
        conversationId: meal.conversationId,
        body: `${myName} 到集合點了`,
        clientId: crypto.randomUUID(),
      },
      { onError: () => showToast('訊息傳不出去') },
    );
  };

  return (
    <Page
      title="一起滑"
      onBack={back}
      foot={
        <>
          <Button
            variant="ink"
            full
            onClick={() => void navigate(`/map-nav?meal=${encodeURIComponent(meal.id)}`)}
          >
            一起走過去
          </Button>
          <SharePlanButton meal={meal} />
        </>
      }
    >
      <div
        className="card"
        style={{ alignItems: 'center', textAlign: 'center', gap: 10, padding: '22px 16px' }}
      >
        <span style={{ color: 'var(--c-coral-text)', fontWeight: 700, fontSize: 14 }}>
          <Bang>全員想吃！</Bang>
        </span>
        <h2 className="big-t" style={{ fontSize: 30 }}>
          <Bang>就吃 {place.name}！</Bang>
        </h2>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
          {meal.members.map((member, index) => (
            <div
              key={member.ref}
              className={reducedMotion ? undefined : 'hop'}
              style={reducedMotion ? undefined : { animationDelay: `${index * 0.12}s` }}
            >
              <Creature
                species={member.species}
                colour={member.colour}
                hat={member.hat}
                acc={member.acc}
                size={66}
                alt={member.name}
              />
            </div>
          ))}
        </div>
        <span className="muted" style={{ fontSize: 14 }}>
          {meetClock(meal.meetAt)} {meal.meet.label}集合，一起走 {walk} 分
        </span>
      </div>

      <MealNextCard meal={meal}>
        <Button variant="line" full sm onClick={arrived} disabled={send.isPending}>
          我到了
        </Button>
      </MealNextCard>

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
