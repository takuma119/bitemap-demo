/**
 * The component pieces of the decided-meal screens (WP4.4): the ETA chips, the
 * 接下來 card and the LINE share button.
 */
import { etaChip, type MealMemberView, type MealView } from '@bitemap/shared';
import type { ReactNode } from 'react';

import { Button, Creature } from '../../ui';
import { meetClock, useNow, useToast, walkMinutesOf } from './meal-shared';

/**
 * One ETA chip per joined member (§11.1): 「{name} {n} 分」 while the ETA is
 * fresh, 「{name} 路上」 once it went stale, 「{name} 已到 ✓」 on arrival (leaf),
 * otherwise just the name.
 */
export function EtaChips({
  members,
  now,
  className,
}: {
  members: readonly MealMemberView[];
  now: number;
  className?: string;
}): ReactNode {
  return (
    <div className={['chips', className].filter(Boolean).join(' ')}>
      {members.map((member) => {
        const chip = etaChip(member, now);
        const label =
          chip.kind === 'arrived'
            ? `${member.name} 已到 ✓`
            : chip.kind === 'minutes'
              ? `${member.name} ${chip.minutes} 分`
              : chip.kind === 'onTheWay'
                ? `${member.name} 路上`
                : member.name;
        return (
          <span
            key={member.ref}
            className={chip.kind === 'arrived' ? 'eta ok' : 'eta'}
            data-eta-kind={chip.kind}
          >
            <Creature
              species={member.species}
              colour={member.colour}
              hat={member.hat}
              acc={member.acc}
              size={20}
            />
            {label}
          </span>
        );
      })}
    </div>
  );
}

/** The 接下來 card shared by deck-win and the roulette result. */
export function MealNextCard({
  meal,
  children,
}: {
  meal: MealView;
  children?: ReactNode;
}): ReactNode {
  const walk = walkMinutesOf(meal);
  const now = useNow();
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <b>接下來</b>
        <span className="muted" style={{ fontSize: 13 }}>
          步行 {walk} 分
        </span>
      </div>
      <EtaChips members={meal.members} now={now} className="bm-next-chips" />
      {children}
    </div>
  );
}

/** 分享到 LINE: the native sheet, else the clipboard and a 「已複製」 toast. */
export function SharePlanButton({ meal }: { meal: MealView }): ReactNode {
  const { toast, showToast } = useToast();

  const share = async (): Promise<void> => {
    const place = meal.place?.name ?? '';
    const url = `${location.origin}/meal?id=${encodeURIComponent(meal.id)}`;
    const text = `${meetClock(meal.meetAt)} ${meal.meet.label} 集合，一起吃 ${place}`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'BiteMap 飯局', text, url });
        return;
      } catch (error) {
        if ((error as { name?: string }).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      showToast('已複製');
    } catch {
      showToast('無法複製');
    }
  };

  return (
    <>
      <Button variant="line" full onClick={() => void share()}>
        分享到 LINE
      </Button>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
