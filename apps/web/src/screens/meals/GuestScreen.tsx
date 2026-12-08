/**
 * LINE 訪客 (`screens.md` §2): the public `/j/:token` page. A nickname creates a
 * guest session scoped to this one meal; an expired or unknown link is a
 * friendly dead end.
 */
import { GUEST_NICKNAME_MAX, MEAL_ERRORS, MEAL_SLOT_LABELS, mealSlot } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { Button, Creature, Field, Icon, Page } from '../../ui';
import { chatClock } from '../chat/time';

function DeadEnd(): ReactNode {
  const navigate = useNavigate();
  return (
    <Page header={false} className="bm-guest-dead">
      <div className="bm-guest-dead-body">
        <div className="card" style={{ alignItems: 'center', textAlign: 'center', gap: 10 }}>
          <span className="tag leaf" style={{ height: 28, fontSize: 13, padding: '0 12px' }}>
            <Icon name="bowl" className="ic-s" />
            BiteMap
          </span>
          <h1 className="big-t" style={{ fontSize: 28 }}>
            這個連結已經失效
          </h1>
          <p className="muted">
            邀請可能過期了，或飯局已經取消。到 BiteMap 看看附近還有誰想一起吃飯。
          </p>
          <Button variant="coral" full onClick={() => void navigate('/')}>
            下載／打開 BiteMap
          </Button>
        </div>
      </div>
    </Page>
  );
}

export function GuestScreen(): ReactNode {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const token = useParams().token ?? '';
  const [nickname, setNickname] = useState('');
  const [dead, setDead] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const preview = useQuery({
    ...trpc.guest.preview.queryOptions({ token }),
    enabled: token.length > 0,
    retry: false,
  });

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const join = useMutation(
    trpc.guest.join.mutationOptions({
      onSuccess: async (data) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.guest.session.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.auth.session.queryKey() }),
        ]);
        void navigate(
          data.as === 'guest'
            ? `/choose?id=${encodeURIComponent(data.mealId)}`
            : `/meal?id=${encodeURIComponent(data.mealId)}`,
        );
      },
      onError: (error) => {
        if (error.message === MEAL_ERRORS.GUEST_LINK_INVALID) {
          setDead(true);
          return;
        }
        setToast(error.message || '加入失敗，請再試一次');
      },
    }),
  );

  if (token.length === 0 || dead) return <DeadEnd />;
  if (preview.isError) {
    if (preview.error.message === MEAL_ERRORS.GUEST_LINK_INVALID) return <DeadEnd />;
    return (
      <Page header={false}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }
  if (preview.data === undefined) {
    return (
      <Page header={false}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  const data = preview.data;
  const slot = MEAL_SLOT_LABELS[mealSlot(data.meetAt)];
  const others = data.memberNames.filter((name) => name !== data.host.name);
  const placeCopy = data.mode === 'fixed' ? (data.placeName ?? '見面再一起決定') : '見面再一起決定';
  const trimmed = nickname.trim();
  const canJoin = trimmed.length > 0 && !join.isPending;

  return (
    <div className="pg bm-guest">
      <div className="bm-guest-top">
        <span className="tag leaf" style={{ height: 28, fontSize: 13, padding: '0 12px' }}>
          <Icon name="bowl" className="ic-s" />
          BiteMap
        </span>
      </div>
      <div className="pg-sc bm-guest-body">
        <div
          className="card"
          style={{ alignItems: 'center', textAlign: 'center', gap: 10, padding: '24px 18px' }}
        >
          <Creature
            species={data.host.species}
            colour={data.host.colour}
            hat={data.host.hat}
            acc={data.host.acc}
            size={110}
            className="bob"
          />
          <h1 className="big-t" style={{ fontSize: 28 }}>
            {data.host.name} 揪你吃{slot}
          </h1>
          <span className="muted" style={{ fontSize: 15 }}>
            {chatClock(data.meetAt)} · {data.meetLabel}集合 · {placeCopy}
          </span>
          {others.length === 0 ? null : (
            <div className="muted" style={{ fontSize: 14 }}>
              {others.join('、')} 也在
            </div>
          )}
        </div>
        <label className="lab" htmlFor="g-nick">
          你的暱稱
        </label>
        <Field
          id="g-nick"
          value={nickname}
          maxLength={GUEST_NICKNAME_MAX}
          placeholder="怎麼稱呼你？"
          onChange={(event) => setNickname(event.target.value)}
        />
        <Button
          variant="coral"
          full
          disabled={!canJoin}
          onClick={() => join.mutate({ token, nickname: trimmed })}
        >
          開始滑
        </Button>
        <p className="cap">不用註冊、不用手機號碼</p>
      </div>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
