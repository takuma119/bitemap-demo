/** 升級 (WP5.5): level-up celebration screen driven by the level-up queue. */
import { ITEM_CATALOG, LEVEL_UP_BITES } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { playSfx } from '../../lib/audio';
import { dequeueLevelUp, useLevelUpQueue } from '../../lib/levelUpQueue';
import { useTRPC } from '../../lib/trpc';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { Bang, Coin, Creature, Icon } from '../../ui';

const CONFETTI_COUNT = 26;
const CONFETTI_COLOURS = ['var(--c-leaf)', 'var(--c-butter)', 'var(--c-coral-hi)'] as const;

function itemLabel(itemId: string): string {
  return ITEM_CATALOG.find((item) => item.id === itemId)?.zh ?? itemId;
}

export function LevelUpScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/');
  const reduced = useReducedMotion();
  const queue = useLevelUpQueue();
  const entry = queue[0] ?? null;

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: session.data?.onboardingDone === true,
  });

  useEffect(() => {
    playSfx('celebrate');
  }, []);

  const level = entry?.level ?? me.data?.level ?? 1;
  const rewards = entry?.rewards ?? [];
  const title = me.data?.title ?? '';

  const onDismiss = () => {
    dequeueLevelUp();
    back();
  };

  const onWardrobe = () => {
    dequeueLevelUp();
    void navigate('/wardrobe', { replace: true });
  };

  return (
    <div
      className="pg"
      style={{
        background: 'radial-gradient(circle at 50% 36%, var(--c-butter-soft), var(--c-bg) 62%)',
      }}
    >
      {reduced ? null : (
        <div
          className="bm-levelup-confetti"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}
        >
          {Array.from({ length: CONFETTI_COUNT }, (_, i) => {
            const x = (i * 37) % 100;
            const d = (i * 0.27) % 3;
            const c = CONFETTI_COLOURS[i % CONFETTI_COLOURS.length];
            return (
              <i
                key={i}
                style={{
                  position: 'absolute',
                  left: `${x}%`,
                  top: -20,
                  width: i % 2 ? 8 : 6,
                  height: i % 2 ? 12 : 6,
                  borderRadius: i % 2 ? 2 : 50,
                  background: c,
                  opacity: 0.75,
                  animation: `fall ${3.5 + (i % 4) * 0.6}s linear ${d.toFixed(2)}s infinite`,
                }}
              />
            );
          })}
        </div>
      )}

      <header className="hd">
        <span />
        <span />
        <button
          type="button"
          className="link"
          style={{ color: 'var(--c-ink-2)', justifySelf: 'end' }}
          onClick={onDismiss}
        >
          略過
        </button>
      </header>

      <div
        className="pg-sc"
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          gap: 10,
        }}
      >
        <div
          className={reduced ? undefined : 'hop'}
          style={reduced ? undefined : { animationIterationCount: 2 }}
        >
          <Creature
            species={me.data?.species ?? 'pig'}
            colour={me.data?.colour ?? 'orig'}
            hat={me.data?.hat ?? null}
            acc={me.data?.acc ?? null}
            size={150}
          />
        </div>
        <h1 className="big-t" style={{ fontSize: 44 }}>
          <Bang>升級！</Bang>
        </h1>
        <span className="muted" style={{ fontSize: 16 }}>
          {title ? `Lv.${level} · ${title}` : `Lv.${level}`}
        </span>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            alignItems: 'center',
            marginTop: 6,
          }}
        >
          {rewards.map((itemId) => (
            <span
              key={itemId}
              className="tag butter"
              style={{ height: 34, fontSize: 14.5, padding: '0 14px' }}
            >
              <Icon name="star" className="ic-s" /> 解鎖：{itemLabel(itemId)}
            </span>
          ))}
          <span className="tag butter" style={{ height: 34, fontSize: 14.5, padding: '0 14px' }}>
            <Coin /> +{LEVEL_UP_BITES} Bites
          </span>
        </div>
      </div>

      <div className="pg-foot" style={{ paddingBottom: 40 }}>
        <button type="button" className="b coral full" onClick={onWardrobe}>
          去換裝
        </button>
        <button type="button" className="b line full" onClick={onDismiss}>
          太好了
        </button>
      </div>
    </div>
  );
}
