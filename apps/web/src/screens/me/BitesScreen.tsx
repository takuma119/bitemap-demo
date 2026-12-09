/** Bites (WP5.4): balance, daily check-in streak, earn rules and wardrobe link. */
import {
  CHECKIN_BITES,
  CHECKIN_STREAK7_BITES,
  CHECKIN_STREAK_MAX,
  type AccKey,
  type BitesRuleKey,
  type HatKey,
} from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';
import { Coin, Creature, Icon, Page, Skeleton, type IconName } from '../../ui';

export type CheckinCellState = 'done' | 'today' | 'future';

export interface CheckinStripCell {
  readonly day: number;
  readonly bites: number;
  readonly state: CheckinCellState;
  readonly label: string;
}

/**
 * Display day number `n` in 「連續第 {n} 天」:
 * - when checked in today, `n = streak`
 * - when not yet checked in today, `n = (streak % 7) + 1`
 */
export function checkinDisplayDay(streak: number, checkedInToday: boolean): number {
  return checkedInToday ? streak : (streak % CHECKIN_STREAK_MAX) + 1;
}

/** Seven-day check-in strip cells for a given `(streak, checkedInToday)` state. */
export function checkinStripCells(
  streak: number,
  checkedInToday: boolean,
): readonly CheckinStripCell[] {
  const n = checkinDisplayDay(streak, checkedInToday);
  return Array.from({ length: CHECKIN_STREAK_MAX }, (_, i) => {
    const state: CheckinCellState =
      i < n - 1 || (i === n - 1 && checkedInToday) ? 'done' : i === n - 1 ? 'today' : 'future';
    return {
      day: i + 1,
      bites: i === CHECKIN_STREAK_MAX - 1 ? CHECKIN_STREAK7_BITES : CHECKIN_BITES,
      state,
      label: i === n - 1 ? '今天' : `第${i + 1}天`,
    };
  });
}

/** Button label and disabled state for the daily check-in CTA. */
export function checkinButtonState(
  checkedInToday: boolean,
  nextCheckinBites: number,
  isPending: boolean,
): { label: string; disabled: boolean; tone: 'leaf' | 'coral' } {
  return {
    label: checkedInToday ? '今天簽到了' : `簽到 +${nextCheckinBites}`,
    disabled: checkedInToday || isPending,
    tone: checkedInToday ? 'leaf' : 'coral',
  };
}

const RULE_META: Record<BitesRuleKey, { icon: IconName; label: string }> = {
  stamp: { icon: 'stamp', label: '蓋章（待滿 3 分鐘）' },
  chengju: { icon: 'users', label: '成局（一起吃到）' },
  first_visit: { icon: 'sparkle', label: '第一次去新店' },
  comment: { icon: 'edit', label: '寫一句留言' },
  levelup: { icon: 'star', label: '升級' },
};

const WARDROBE_PREVIEWS: readonly (
  { readonly kind: 'hat'; readonly id: HatKey } | { readonly kind: 'acc'; readonly id: AccKey }
)[] = [
  { kind: 'hat', id: 'bento' },
  { kind: 'hat', id: 'chicken' },
  { kind: 'acc', id: 'chopsticks' },
];

export function BitesScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/me');

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const summary = useQuery({
    ...trpc.bites.summary.queryOptions(),
    retry: false,
    enabled: session.data?.onboardingDone === true,
  });

  const checkInMutation = useMutation({
    ...trpc.bites.checkIn.mutationOptions(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.bites.summary.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() }),
      ]);
    },
  });

  if (session.data === null) {
    return (
      <Page title="Bites" hasTab onBack={back}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (summary.isPending) {
    return (
      <Page title="Bites" hasTab onBack={back}>
        {summary.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  if (summary.isError || summary.data === undefined) {
    return (
      <Page title="Bites" hasTab onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = summary.data;
  const pct = data.cap > 0 ? Math.min(100, (data.today / data.cap) * 100) : 0;
  const displayDay = checkinDisplayDay(data.streak, data.checkedInToday);
  const cells = checkinStripCells(data.streak, data.checkedInToday);
  const btn = checkinButtonState(
    data.checkedInToday,
    data.nextCheckinBites,
    checkInMutation.isPending,
  );

  return (
    <Page title="Bites" hasTab onBack={back}>
      <div
        className="card"
        style={{ alignItems: 'center', textAlign: 'center', gap: 8, padding: '22px 16px' }}
      >
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            font: '400 44px/1 var(--f-disp)',
          }}
        >
          <Coin large />
          <span id="b-bal">{data.balance.toLocaleString()}</span>
        </span>
        <small className="muted">
          今天已賺 {data.today} / {data.cap}
        </small>
        <div className="prog" style={{ width: '70%' }}>
          <i style={{ width: `${pct}%`, background: 'var(--c-butter)' }} />
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <b>每日簽到</b>
          <span className="muted" style={{ fontSize: 13 }}>
            連續第 {displayDay} 天
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 6 }}>
          {cells.map((cell) => {
            const cellStyle =
              cell.state === 'done'
                ? { background: 'var(--c-butter-soft)', color: 'var(--c-butter-text)' }
                : cell.state === 'today'
                  ? { border: '2px solid var(--c-butter)', color: 'var(--c-ink)' }
                  : { background: 'var(--c-inset)', color: 'var(--c-ink-3)' };
            return (
              <span
                key={cell.day}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  padding: '8px 0',
                  borderRadius: 12,
                  fontSize: 12,
                  fontWeight: 650,
                  ...cellStyle,
                }}
              >
                {cell.state === 'done' ? <Icon name="check" className="ic-s" /> : <Coin />}+
                {cell.bites}
                <small style={{ fontWeight: 500 }}>{cell.label}</small>
              </span>
            );
          })}
        </div>
        <button
          className={`b ${btn.tone} full`}
          id="b-check"
          type="button"
          disabled={btn.disabled}
          onClick={() => checkInMutation.mutate()}
        >
          {btn.label}
        </button>
      </div>

      <div className="sec-t">怎麼賺</div>
      <div className="rows">
        {data.rules.map((rule) => {
          const meta = RULE_META[rule.key];
          return (
            <div className="row" key={rule.key}>
              <span
                className="tile"
                style={{
                  width: 40,
                  height: 40,
                  color: 'var(--c-butter-text)',
                  background: 'var(--c-butter-soft)',
                }}
              >
                <Icon name={meta.icon} />
              </span>
              <span className="tx">
                <b style={{ fontSize: 15 }}>{meta.label}</b>
                {rule.note ? <small>{rule.note}</small> : null}
              </span>
              <b style={{ color: 'var(--c-butter-text)' }}>+{rule.bites}</b>
            </div>
          );
        })}
      </div>

      <div className="sec-t">
        換什麼<span>換裝</span>
      </div>
      <button
        className="card"
        type="button"
        data-go="wardrobe"
        onClick={() => void navigate('/wardrobe')}
        style={{ flexDirection: 'row', gap: 10, alignItems: 'center', textAlign: 'left' }}
      >
        {WARDROBE_PREVIEWS.map((item) => (
          <span key={`${item.kind}-${item.id}`} className="tile" style={{ width: 56, height: 56 }}>
            <Creature
              species="pig"
              size={52}
              hat={item.kind === 'hat' ? item.id : undefined}
              acc={item.kind === 'acc' ? item.id : undefined}
            />
          </span>
        ))}
        <span
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            marginLeft: 4,
          }}
        >
          <b>帽子、配件、配色</b>
          <small className="muted">200–600 Bites</small>
        </span>
        <Icon name="chev" className="faint" />
      </button>

      <p className="cap">Bites 不影響排行榜，也不能換現金</p>
    </Page>
  );
}
