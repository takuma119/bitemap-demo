/** 個人：the character atelier, food passport stamps and the profile menu. */
import type { CuisineKey, PassportStamp } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import stampDessert from '../../assets/stamps/stamp-dessert.png';
import stampDihua from '../../assets/stamps/stamp-dihua.png';
import stampDumpling from '../../assets/stamps/stamp-dumpling.png';
import stampRamen from '../../assets/stamps/stamp-ramen.png';
import { playSfx, useAudioSettings } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { setSessionState } from '../../app/useSession';
import { isParity } from '../onboarding/parity';
import { Coin, Creature, Icon, Page, RoundButton, Skeleton, Toggle } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { visibilityLabel } from './labels';
import './MeScreen.css';

/** The VIP ticket shows the four most recently stamped places. */
const VIP_STAMP_SLOTS = 4;

/** Postmark ink per cuisine; cuisines without their own mark share the nearest look. */
const STAMP_ART: Record<CuisineKey, string> = {
  breakfast: stampDihua,
  bento: stampDumpling,
  noodles: stampRamen,
  snack: stampDihua,
  dessert: stampDessert,
  ramen: stampRamen,
  curry: stampRamen,
  coffee: stampDessert,
  drink: stampDessert,
};

/**
 * The user's real latest stamps, most recent first, deduped by place and capped
 * at the ticket's four slots. The passport page already pages them in that
 * order; sorting again keeps the ticket right if the wire ever reorders.
 */
function latestStamps(recent: readonly PassportStamp[] | undefined): PassportStamp[] {
  const seen = new Set<string>();
  const latest: PassportStamp[] = [];
  for (const stamp of [...(recent ?? [])].sort((a, b) => b.countedAt - a.countedAt)) {
    if (seen.has(stamp.placeId)) continue;
    seen.add(stamp.placeId);
    latest.push(stamp);
    if (latest.length === VIP_STAMP_SLOTS) break;
  }
  return latest;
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
  // 美食護照 stamps are town-scoped, so the town comes from my profile first.
  const townId = me.data?.townId ?? null;
  const passport = useQuery({
    ...trpc.stamps.passport.queryOptions({ townId: townId ?? '' }),
    retry: false,
    enabled: session.data != null && townId !== null,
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
  // 個人 sits in the upper-left like 約飯 and 聊天, so every state uses the same
  // headerless page shell and draws its own head row.
  const head = (
    <header className="bm-me-head">
      <h1 className="big-t">個人</h1>
      {gear}
    </header>
  );

  if (session.data === null) {
    return (
      <Page header={false} hasTab className="bm-profile-page">
        {head}
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending) {
    return (
      <Page header={false} hasTab className="bm-profile-page">
        {head}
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
      <Page header={false} hasTab className="bm-profile-page">
        {head}
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = me.data;
  const pct = data.xpToNext === 0 ? 1 : data.xpIntoLevel / data.xpToNext;
  const title = data.title ?? '';
  const meta = [`@${data.handle}`, data.town?.name, data.school?.verified ? data.school.name : null]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
  // The passport rows are authoritative: a real stamp shows even while
  // `counts.passportStamped` is still catching up, and any empty slot stays
  // locked rather than carrying a sample postmark.
  const stamps = latestStamps(passport.data?.recent);
  const passportTotal = data.counts.passportTotal > 0 ? data.counts.passportTotal : 12;
  return (
    <Page header={false} hasTab className="bm-profile-page">
      {head}
      <section className="bm-me-hero bm-me-vip-card">
        <div className="bm-me-vip-body">
          <div className="bm-me-vip-frame" aria-hidden="true" />
          <svg
            className="bm-me-vip-watermark"
            viewBox="0 0 100 100"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <circle cx="50" cy="50" r="45" strokeWidth="1.4" />
            <circle cx="50" cy="50" r="39" strokeWidth="1" strokeDasharray="3 3" />
            <circle cx="50" cy="50" r="24" strokeWidth="1" />
            <path d="M37 51h26a13 13 0 0 1-26 0z" strokeWidth="1.5" />
            <path
              d="M44 45c-.9-1.6.9-2.5 0-4.2M50 44c-.9-1.6.9-2.5 0-4.2M56 45c-.9-1.6.9-2.5 0-4.2"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
            <circle cx="20" cy="50" r="1.4" fill="currentColor" stroke="none" />
            <circle cx="80" cy="50" r="1.4" fill="currentColor" stroke="none" />
          </svg>

          <div className="bm-me-vip-bar">
            <div className="bm-me-vip-title-group">
              <span className="bm-me-vip-seal">VIP</span>
              <span className="bm-me-vip-brand">BITEMAP 美食俱樂部</span>
            </div>
            <span className="bm-me-vip-no">NO. {data.userId.slice(-4).toUpperCase()}</span>
          </div>

          <div className="bm-me-stage">
            <button
              type="button"
              className="bm-me-character"
              aria-label="角色換裝"
              onClick={() => void navigate('/wardrobe')}
            >
              <Creature
                species={data.species}
                colour={data.colour}
                hat={data.hat}
                acc={data.acc}
                frame="visual"
                size={90}
              />
            </button>
            <div className="bm-me-identity">
              <div className="bm-me-name-row">
                <h2 className="bm-me-name">{data.displayName}</h2>
                <button
                  type="button"
                  className="bm-me-edit-btn"
                  aria-label="編輯個人資料"
                  onClick={() => void navigate('/profile-edit')}
                >
                  <Icon name="edit" />
                </button>
              </div>
              <p className="bm-me-meta">{meta}</p>
              <p className="bm-me-level">
                Lv.{data.level}
                {title ? ` · ${title}` : ''}
              </p>
              <div
                className="bm-me-xp-track"
                role="progressbar"
                aria-valuenow={data.xpIntoLevel}
                aria-valuemax={data.xpToNext}
                aria-label="等級進度"
              >
                <span style={{ width: `${Math.min(100, Math.max(0, pct * 100)).toFixed(0)}%` }} />
              </div>
              <button
                type="button"
                className="bm-me-bites-pill"
                data-go="bites"
                onClick={() => void navigate('/bites')}
              >
                <Coin />
                <b>{data.bitesBalance.toLocaleString()} Bites</b>
                {data.bitesToday > 0 ? <small>+{data.bitesToday}</small> : null}
              </button>
            </div>
          </div>
        </div>

        <div className="bm-me-vip-perf" aria-hidden="true">
          <div className="bm-me-vip-perf-line" />
        </div>

        <div className="bm-me-vip-stub">
          <div className="bm-me-actions">
            <button
              type="button"
              className="bm-me-btn bm-me-btn-primary"
              onClick={() => void navigate('/wardrobe')}
            >
              <Icon name="hanger" />
              <span>角色換裝</span>
            </button>
            <button
              type="button"
              className="bm-me-btn bm-me-btn-secondary"
              onClick={() => void navigate('/bitecard')}
            >
              <Icon name="star" />
              <span>美食名片</span>
            </button>
          </div>
        </div>
      </section>

      <section className="bm-me-passport">
        <button
          type="button"
          className="bm-me-passport-head"
          onClick={() => void navigate('/passport')}
        >
          <b>美食護照</b>
          <span>
            已集 {data.counts.passportStamped} / {passportTotal} 章 <Icon name="chev" />
          </span>
        </button>
        <button
          type="button"
          className="bm-me-stamps"
          aria-label="前往美食護照"
          onClick={() => void navigate('/passport')}
        >
          {Array.from({ length: VIP_STAMP_SLOTS }, (_, index) => {
            const stamp = stamps[index];
            if (stamp !== undefined) {
              return (
                <span key={stamp.placeId} className="bm-me-stamp-slot">
                  <img
                    src={STAMP_ART[stamp.category] ?? stampDihua}
                    alt=""
                    className="bm-me-stamp-img"
                  />
                  <small className="bm-me-stamp-name">{stamp.name}</small>
                </span>
              );
            }
            return (
              <span key={`locked-${index}`} className="bm-me-stamp-locked">
                待解鎖
              </span>
            );
          })}
        </button>
      </section>

      <nav className="bm-me-list" aria-label="個人功能">
        <button
          type="button"
          className="bm-me-row"
          onClick={() => void navigate('/map-half?view=favorites')}
        >
          <b>收藏店家</b>
          <span className="bm-me-row-meta">
            {data.counts.passportStamped > 0
              ? `${data.counts.passportStamped} 家探索`
              : '我的美食清單'}
            <Icon name="chev" />
          </span>
        </button>
        <button
          type="button"
          className="bm-me-row"
          onClick={() => void navigate('/meals-home?scope=history')}
        >
          <b>約飯紀錄</b>
          <span className="bm-me-row-meta">
            {data.counts.ateWith} 場約飯
            <Icon name="chev" />
          </span>
        </button>
        <button type="button" className="bm-me-row" onClick={() => void navigate('/friends')}>
          <b>我的好友</b>
          <span className="bm-me-row-meta">
            {data.counts.friends} 位飯友
            <Icon name="chev" />
          </span>
        </button>
      </nav>

      <div className="bm-me-utility">
        <button type="button" className="bm-me-row" onClick={() => void navigate('/visibility')}>
          <b>能見度</b>
          <span className="bm-me-row-meta">
            {visibilityLabel(data.visibility)}
            <Icon name="chev" />
          </span>
        </button>
        <button type="button" className="bm-me-row" onClick={() => void navigate('/safety')}>
          <b>安全中心</b>
          <span className="bm-me-row-meta">
            守護與封鎖
            <Icon name="chev" />
          </span>
        </button>
        {!isParity() ? (
          <div className="bm-me-row bm-me-audio-row">
            <b>背景音樂</b>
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
          <span role="alert" className="bm-me-error">
            {logoutError}
          </span>
        ) : null}
        <button
          type="button"
          className="bm-me-row bm-me-logout"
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
          <Icon name="logout" />
          {logout.isPending ? '登出中…' : '登出'}
        </button>
      </div>
    </Page>
  );
}
