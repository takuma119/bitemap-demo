/** 個人：profile summary, Bites balance and food-history shortcuts. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { playSfx, useAudioSettings } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { setSessionState } from '../../app/useSession';
import { isParity } from '../onboarding/parity';
import { Coin, Creature, Icon, Page, RoundButton, Skeleton, Toggle } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { visibilityLabel } from './labels';

/** V5.ring: the butter level-progress ring behind the creature. */
function ProgressRing({ pct, size, colour }: { pct: number; size: number; colour: string }) {
  const r = size / 2 - 7;
  const circumference = 2 * Math.PI * r;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--c-line)"
        strokeWidth={7}
      />
      <circle
        className="ring-p"
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={colour}
        strokeWidth={7}
        strokeLinecap="round"
        strokeDasharray={circumference.toFixed(1)}
        strokeDashoffset={(circumference * (1 - pct)).toFixed(1)}
        data-c={circumference.toFixed(1)}
      />
    </svg>
  );
}

export function MeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const audio = useAudioSettings();
  const [logoutError, setLogoutError] = useState<string | null>(null);
  // Never call the user-only profile procedure while signed out: the public
  // session query decides first (a 401 would log a console error on every
  // signed-out visit).
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });
  const logout = useMutation(
    trpc.auth.logout.mutationOptions({
      onSuccess: async () => {
        await queryClient.cancelQueries();
        queryClient.clear();
        queryClient.setQueryData(trpc.auth.session.queryKey(), null);
        setSessionState(null);
        void navigate('/onboard-phone');
      },
      onError: () => setLogoutError('登出失敗，請再試一次'),
    }),
  );

  const gear = <RoundButton icon="gear" label="設定" onClick={() => void navigate('/settings')} />;

  if (session.data === null) {
    return (
      <Page title="個人" back={false} hasTab right={gear}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending) {
    return (
      <Page title="個人" back={false} hasTab right={gear}>
        {me.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  if (me.isError || me.data === undefined) {
    return (
      <Page title="個人" back={false} hasTab right={gear}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = me.data;
  const pct = data.xpToNext === 0 ? 1 : data.xpIntoLevel / data.xpToNext;
  const title = data.title ?? '';
  return (
    <Page title="個人" back={false} hasTab right={gear} className="bm-profile-page">
      <section className="bm-profile-summary">
        <div className="bm-profile-head">
          <div className="bm-profile-avatar">
            <ProgressRing pct={pct} size={68} colour="var(--c-leaf)" />
            <Creature
              species={data.species}
              colour={data.colour}
              hat={data.hat}
              acc={data.acc}
              size={52}
            />
          </div>
          <div className="bm-profile-identity">
            <b>{data.displayName}</b>
            <small>@{data.handle}</small>
            <small>
              Lv.{data.level} {title}
            </small>
          </div>
          <button
            type="button"
            className="link"
            aria-label="編輯個人資料"
            onClick={() => void navigate('/profile-edit')}
          >
            <Icon name="edit" />
          </button>
        </div>
        <div className="bm-profile-xp">
          <span>距離下一等級</span>
          <span>
            {data.xpIntoLevel} / {data.xpToNext} XP
          </span>
          <i>
            <b style={{ width: `${(pct * 100).toFixed(0)}%` }} />
          </i>
        </div>
        <div className="bm-profile-stats">
          <button onClick={() => void navigate('/friends')}>
            <b>{data.counts.friends}</b>
            <small>好友</small>
          </button>
          <button onClick={() => void navigate('/passport')}>
            <b>{data.counts.ateWith}</b>
            <small>完成約飯</small>
          </button>
          <button onClick={() => void navigate('/passport')}>
            <b>{data.counts.passportStamped}</b>
            <small>探索店家</small>
          </button>
        </div>
        <button
          type="button"
          className="bm-profile-passport-link"
          onClick={() => void navigate('/bitecard')}
        >
          <Icon name="star" /> 我的美食名片 <Icon name="chev" />
        </button>
      </section>
      <button
        className="bm-profile-bites"
        type="button"
        data-go="bites"
        onClick={() => void navigate('/bites')}
      >
        <span>
          <small>我的 Bites</small>
          <b>
            <Coin /> {data.bitesBalance.toLocaleString()}
          </b>
          <small>今日獲得 +{data.bitesToday}</small>
        </span>
        <span className="bm-profile-change">
          <Icon name="hanger" /> 角色換裝 <Icon name="chev" />
        </span>
      </button>
      <div className="sec-t">我的美食足跡</div>
      <button
        className="bm-profile-passport"
        type="button"
        onClick={() => void navigate('/passport')}
      >
        <span>
          <b>美食護照</b>
          <small>
            收集各地美食印章
            <br />
            尚未取得印章
          </small>
        </span>
        <span className="bm-passport-locks">
          {[0, 1, 2, 3].map((slot) => (
            <i key={slot}>
              <Icon name="lock" />
            </i>
          ))}
        </span>
      </button>
      <div className="bm-profile-shortcuts">
        <button type="button" onClick={() => void navigate('/map-half?view=favorites')}>
          <Icon name="bookmark" />
          <b>收藏店家</b>
          <small>我的美食清單</small>
        </button>
        <button type="button" onClick={() => void navigate('/meals-home?scope=history')}>
          <Icon name="calendar" />
          <b>約飯紀錄</b>
          <small>回顧一起吃過的美食</small>
        </button>
      </div>
      <button
        type="button"
        className="bm-profile-visibility bm-profile-safety"
        onClick={() => void navigate('/safety')}
      >
        <Icon name="shield" />
        安全中心
        <Icon name="chev" />
      </button>
      <button
        type="button"
        className="bm-profile-visibility"
        onClick={() => void navigate('/visibility')}
      >
        <Icon name="eye" />
        {visibilityLabel(data.visibility)}
        <Icon name="chev" />
      </button>
      {!isParity() ? (
        <div className="bm-profile-visibility bm-profile-audio-row">
          <Icon name="music" />
          <span>背景音樂</span>
          <Toggle
            checked={audio.bgmEnabled}
            label="背景音樂"
            onChange={(next) => {
              audio.setBgmEnabled(next);
              playSfx(next ? 'toggleOn' : 'toggleOff');
            }}
          />
        </div>
      ) : null}
      {logoutError ? (
        <span role="alert" className="muted">
          {logoutError}
        </span>
      ) : null}
      <button
        type="button"
        className="b line full logout bm-profile-logout"
        disabled={logout.isPending}
        onClick={() => {
          void (async () => {
            if (
              await confirmInApp({
                title: '要登出 BiteMap 嗎？',
                confirmLabel: '登出',
                destructive: true,
              })
            ) {
              setLogoutError(null);
              logout.mutate();
            }
          })();
        }}
      >
        <Icon name="logout" className="ic-s" />
        {logout.isPending ? '登出中…' : '登出'}
      </button>
    </Page>
  );
}
