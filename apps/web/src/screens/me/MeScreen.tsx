/** 我的 (WP1.3): profile card, Bites card and the tile grid. */
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';
import { Coin, Creature, Icon, Page, RoundButton, Skeleton, foodIconUrl } from '../../ui';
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

interface TileSpec {
  icon: ReactNode;
  title: string;
  subtitle: string;
  go: string;
  extra?: ReactNode;
}

export function MeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  // Never call the user-only profile procedure while signed out: the public
  // session query decides first (a 401 would log a console error on every
  // signed-out visit).
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: session.data != null,
  });

  const gear = <RoundButton icon="gear" label="設定" onClick={() => void navigate('/settings')} />;

  if (session.data === null) {
    return (
      <Page title="我的" back={false} hasTab right={gear}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending) {
    return (
      <Page title="我的" back={false} hasTab right={gear}>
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
      <Page title="我的" back={false} hasTab right={gear}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = me.data;
  const pct = data.xpToNext === 0 ? 1 : data.xpIntoLevel / data.xpToNext;
  const title = data.title ?? '';
  const school = data.school?.verified === true ? data.school : null;

  const tile = ({ icon, title: label, subtitle, go, extra }: TileSpec) => (
    <button
      key={go}
      className="card tight"
      type="button"
      data-go={go}
      onClick={() => void navigate(`/${go}`)}
      style={{ alignItems: 'flex-start', textAlign: 'left', gap: 6 }}
    >
      <span className="tile" style={{ width: 40, height: 40, borderRadius: 12 }}>
        {icon}
      </span>
      {extra}
      <b style={{ fontSize: 15 }}>{label}</b>
      <small className="muted">{subtitle}</small>
    </button>
  );

  const tiles: TileSpec[] = [
    {
      icon: (
        <span style={{ color: 'var(--c-butter-text)' }}>
          <Icon name="star" />
        </span>
      ),
      title: '美食名片',
      subtitle: `Lv.${data.level} ${title}`,
      go: 'bitecard',
    },
    {
      icon: (
        <span className="faces bm-me-faces">
          {data.friendFaces.slice(0, 2).map((face, index) => (
            <span className="face" key={`${face.species}-${index}`}>
              <Creature
                species={face.species}
                colour={face.colour}
                hat={face.hat}
                acc={face.acc}
                size={22}
              />
            </span>
          ))}
        </span>
      ),
      title: `好友 ${data.counts.friends}`,
      subtitle: `一起吃過 ${data.counts.ateWith} 位`,
      go: 'friends',
    },
    {
      icon: (
        <img
          className="fi"
          src={foodIconUrl('ramen')}
          alt=""
          draggable={false}
          style={{ width: 26, height: 26 }}
        />
      ),
      title: '美食護照',
      subtitle: `${data.counts.passportStamped}/${data.counts.passportTotal}`,
      go: 'passport',
    },
    {
      icon: (
        <span style={{ color: 'var(--c-butter-text)' }}>
          <Icon name="hanger" />
        </span>
      ),
      title: '換裝',
      subtitle: `${data.counts.wardrobeUnlockable} 件現在就能解鎖`,
      go: 'wardrobe',
    },
    {
      icon: (
        <span style={{ color: 'var(--c-sky)' }}>
          <Icon name="eye" />
        </span>
      ),
      title: '誰看得到我',
      subtitle: visibilityLabel(data.visibility),
      go: 'visibility',
    },
    {
      icon: (
        <span style={{ color: 'var(--c-sky)' }}>
          <Icon name="shield" />
        </span>
      ),
      title: '安全中心',
      subtitle: '隨時隱身、檢舉',
      go: 'safety',
    },
  ];

  return (
    <Page title="我的" back={false} hasTab right={gear}>
      <div className="card" style={{ alignItems: 'center', textAlign: 'center', gap: 6 }}>
        <div
          style={{
            position: 'relative',
            width: 150,
            height: 150,
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <ProgressRing pct={pct} size={150} colour="var(--c-butter-deep)" />
          <div
            style={{
              width: 120,
              height: 120,
              borderRadius: '50%',
              background: 'var(--c-butter-soft)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <div style={{ transform: 'translateY(-10px)' }}>
              <Creature
                species={data.species}
                colour={data.colour}
                hat={data.hat}
                acc={data.acc}
                size={92}
              />
            </div>
          </div>
        </div>
        <h2 className="big-t" style={{ fontSize: 30 }}>
          {data.displayName}
        </h2>
        <small className="muted">
          @{data.handle}
          {school === null ? null : (
            <>
              {' · '}
              <Icon name="cap" className="ic-s" /> {school.name}
            </>
          )}
        </small>
        <div
          style={{
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            marginTop: 6,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
            <b>
              Lv.{data.level} · {title}
            </b>
            <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {data.xpIntoLevel}/{data.xpToNext.toLocaleString()}
            </span>
          </div>
          <div className="prog butter">
            <i style={{ width: `${(pct * 100).toFixed(0)}%` }} />
          </div>
        </div>
      </div>
      <button
        className="card"
        type="button"
        data-go="bites"
        onClick={() => void navigate('/bites')}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--c-butter-soft)',
          boxShadow: 'none',
          border: '1.5px solid var(--c-butter-line)',
          textAlign: 'left',
        }}
      >
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b style={{ fontSize: 16 }}>Bites</b>
          <small style={{ color: 'var(--c-butter-text)' }}>
            今天 +{data.bitesToday} · 用來換裝
          </small>
        </span>
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            font: '400 34px/1 var(--f-disp)',
          }}
        >
          <Coin large />
          {data.bitesBalance.toLocaleString()}
        </span>
      </button>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {tiles.map((entry) => tile(entry))}
      </div>
    </Page>
  );
}
