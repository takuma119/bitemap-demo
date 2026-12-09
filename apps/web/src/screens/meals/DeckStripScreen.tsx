/**
 * 滑完了 (`screens.md` §3): the waiting state after my six swipes, the live
 * tally of places someone liked, and the host's 現在決定.
 */
import { DECK_SIZE, type MealMemberView } from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Button, Faces, Icon, Page, Tag, Tile, WaitDots, foodIconUrl } from '../../ui';
import { decisionPath, useDecisionRoute } from './useDecisionRoute';
import { useMeal, useMealDeck, useMealIdParam } from './useMeal';
import { meetClock, useToast } from './meal-shared';

function memberChip(member: MealMemberView, size: number): ReactNode {
  return (
    <Tag key={member.ref} variant={member.done ? 'leaf' : undefined}>
      {member.name} {member.done ? '✓' : `${member.swiped}/${size}`}
    </Tag>
  );
}

export function DeckStripScreen(): ReactNode {
  const mealId = useMealIdParam();
  const back = useBack(mealId !== null ? `/meal?id=${encodeURIComponent(mealId)}` : '/meals-home');
  const mealQuery = useMeal(mealId);
  const deckQuery = useMealDeck(mealId);
  const trpc = useTRPC();
  const navigate = useNavigate();
  const { toast, showToast } = useToast();
  const decideNow = useMutation(trpc.meals.decideNow.mutationOptions());

  const meal = mealQuery.data;
  useDecisionRoute(meal);

  const deck = deckQuery.data;
  const cardByPlace = new Map((deck?.cards ?? []).map((card) => [card.placeId, card]));
  const memberByRef = new Map((meal?.members ?? []).map((member) => [member.ref, member]));
  const waiting = (meal?.members ?? [])
    .filter((member) => !member.done)
    .map((member) => member.name);
  const deckSize = meal?.deck.size || DECK_SIZE;
  const tally = meal?.tally ?? [];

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

  const decide = (): void => {
    decideNow.mutate(
      { id: meal.id },
      {
        onSuccess: (data) => {
          if (data.decision !== null) {
            void navigate(decisionPath(data.decision.kind, meal.id), { replace: true });
          }
        },
        onError: () => showToast('現在還不能決定'),
      },
    );
  };

  return (
    <Page
      title="一起滑"
      onBack={back}
      foot={
        meal.canDecideNow ? (
          <>
            <Button variant="coral" full onClick={decide} disabled={decideNow.isPending}>
              現在決定
            </Button>
            <Button variant="line" full>
              等大家滑完
            </Button>
          </>
        ) : (
          <Button variant="line" full disabled>
            等主揪決定
          </Button>
        )
      }
    >
      <div className="card">
        <h2 className="big-t" style={{ fontSize: 26 }}>
          你滑完了
        </h2>
        {waiting.length === 0 ? (
          <span className="muted" style={{ fontSize: 14 }}>
            大家都滑完了
          </span>
        ) : (
          <span
            className="muted"
            style={{ fontSize: 14, marginTop: -6, display: 'inline-flex', alignItems: 'center' }}
          >
            等 {waiting.join('、')} 滑完
            <WaitDots />
          </span>
        )}
        <div className="chips">{meal.members.map((member) => memberChip(member, deckSize))}</div>
      </div>

      <div className="sec-t">最多人想吃</div>
      <div className="rows">
        {tally.map((entry, index) => {
          const card = cardByPlace.get(entry.placeId);
          const likers = entry.likerRefs
            .map((ref) => memberByRef.get(ref))
            .filter((member): member is MealMemberView => member !== undefined);
          const leader = index === 0;
          return (
            <div className={`row${leader ? ' lead' : ''}`} key={entry.placeId}>
              {card === undefined ? (
                <span className="tile">
                  <Icon name="bowl" />
                </span>
              ) : leader ? (
                <span className="tile" style={{ background: 'var(--c-card)' }}>
                  <img
                    className="fi"
                    src={foodIconUrl(card.category)}
                    alt=""
                    draggable={false}
                    style={{ width: 32, height: 32 }}
                  />
                </span>
              ) : (
                <Tile cuisine={card.category} iconSize={32} />
              )}
              <span className="tx">
                <b>{card?.name ?? '這家店'}</b>
                <Faces
                  people={likers.map((member) => ({
                    species: member.species,
                    colour: member.colour,
                    alt: member.name,
                  }))}
                />
              </span>
              <span
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontWeight: 700,
                  fontSize: 17,
                  color: leader ? 'var(--c-leaf-text)' : 'var(--c-ink-2)',
                }}
              >
                <Icon name="bowl" className="ic-s" />
                {entry.likes}
              </span>
            </div>
          );
        })}
      </div>
      <p className="cap">{meetClock(meal.meetAt)} 沒有全員想吃的店，就吃最多人想吃的那家</p>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
