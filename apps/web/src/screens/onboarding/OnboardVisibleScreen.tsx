import type { VisibilityMode } from '@bitemap/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { Creature, Icon, Radio } from '../../ui';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { setSessionState, useSession } from '../../app/useSession';
import { OnboardingHeader } from './OnboardingHeader';
import { useOnboarding } from './OnboardingContext';
import { useOnboardingBack } from './useOnboardingBack';
import { isParity } from './parity';

interface NearestTown {
  town: {
    id: string;
    slug: string;
    name: string;
    short: string;
    districtLabel: string;
    centerLat: number;
    centerLng: number;
    radiusM: number;
  };
  distanceM: number;
  inTown: boolean;
}

type LocationState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; result: NearestTown | null }
  | { status: 'denied' };

const VISIBILITY_COPY: Array<{ mode: VisibilityMode; title: string; description: string }> = [
  { mode: 'anon', title: '大概位置', description: '推薦 · 約 400 公尺 · 只在開著時' },
  { mode: 'count', title: '只有好友', description: '其他人只算進人數' },
  { mode: 'hidden', title: '隱身', description: '完全不出現在地圖上' },
];

const RULES = [
  '第一次見面約在店裡',
  '對話留在 BiteMap，別急著加 LINE 或談錢',
  '被拒絕就停，別人也會這樣尊重你',
];

export function OnboardVisibleScreen() {
  const trpc = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const goBack = useOnboardingBack('/onboard-taste');
  const { creature, visibility, setVisibility } = useOnboarding();
  const { session: currentSession } = useSession();
  const parity = isParity();

  const [location, setLocation] = useState<LocationState>({ status: 'idle' });
  const [joined, setJoined] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const locate = () => {
    if (parity) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocation({ status: 'denied' });
      return;
    }
    setLocation({ status: 'loading' });
    navigator.geolocation.getCurrentPosition(
      (position) => {
        client.towns.nearest
          .query({ lat: position.coords.latitude, lng: position.coords.longitude })
          .then((result) => setLocation({ status: 'done', result }))
          .catch(() => setLocation({ status: 'denied' }));
      },
      () => setLocation({ status: 'denied' }),
      { timeout: 10_000, maximumAge: 0 },
    );
  };

  /** Far from every town: turn 示範位置 on at 校門口 and re-check the town. */
  const walkDemo = async () => {
    if (demoBusy) return;
    setDemoBusy(true);
    setMessage(null);
    try {
      const state = await client.demo.get.query();
      const spot = state.spots[0];
      if (spot === undefined) throw new Error('no demo spot');
      await client.demo.setLocation.mutate({ on: true, spotId: spot.id });
      const result = await client.towns.nearest.query({ lat: spot.lat, lng: spot.lng });
      setLocation({ status: 'done', result });
    } catch {
      setMessage('開啟示範位置失敗，請再試一次');
    } finally {
      setDemoBusy(false);
    }
  };

  const join = async (townId: string) => {
    try {
      await client.me.joinTown.mutate({ townId });
      setJoined(true);
      setNote(null);
    } catch {
      setMessage('加入小鎮失敗，請再試一次');
    }
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      if (!parity) {
        await client.me.setVisibility.mutate({ mode: visibility });
        await client.me.completeOnboarding.mutate();
        await queryClient.invalidateQueries({ queryKey: trpc.auth.session.queryKey() });
        const session = await queryClient.fetchQuery(trpc.auth.session.queryOptions());
        // `useSession` caches at module scope and `ScreenFrame` guards on it,
        // so mark onboarding done there before navigating or the guard sends
        // the user back to /onboard-creature.
        if (session !== null) {
          setSessionState({ ...session, onboardingDone: true });
        } else if (currentSession !== null) {
          setSessionState({ ...currentSession, onboardingDone: true });
        }
      }
      void navigate('/');
    } catch {
      setMessage('完成失敗，請再試一次');
      setBusy(false);
    }
  };

  const preview = (() => {
    if (visibility === 'count') {
      return (
        <>
          <span style={{ font: '400 30px/1 var(--f-disp)', width: 64, textAlign: 'center' }}>
            12
          </span>
          <span className="muted">只算進附近人數，地圖上不出現</span>
        </>
      );
    }
    if (visibility === 'hidden') {
      return (
        <>
          <span
            style={{ width: 64, display: 'grid', placeItems: 'center', color: 'var(--c-ink-3)' }}
          >
            <Icon name="ghost" className="ic-l" />
          </span>
          <span className="muted">完全不出現在地圖上</span>
        </>
      );
    }
    return (
      <>
        <Creature species={creature.species} size={64} />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b>剛下課的布丁</b>
          <small className="muted">附近的人看到的你</small>
        </span>
      </>
    );
  })();

  const town = location.status === 'done' ? location.result : null;
  const farFromTown = location.status === 'done' && (town === null || !town.inTown);

  return (
    <div className="pg">
      <OnboardingHeader n={5} onBack={goBack} />
      <div className="pg-sc" style={{ gap: 12 }}>
        <h1 className="big-t" style={{ fontSize: 27, marginTop: 6 }}>
          讓地圖找到你附近好吃的
        </h1>

        <div className="card">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <span className="tile" style={{ color: 'var(--c-coral-hi)' }}>
              <Icon name="pin" />
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {parity ? (
                <>
                  <b>你在 中原大學 附近</b>
                  <small className="muted">要加入中原的小鎮嗎？</small>
                </>
              ) : joined && town ? (
                <>
                  <b>已加入 {town.town.short}的小鎮</b>
                  <small className="muted">你在 {town.town.name} 附近</small>
                </>
              ) : location.status === 'loading' ? (
                <>
                  <b>正在找你的位置…</b>
                  <small className="muted">請允許瀏覽器使用定位</small>
                </>
              ) : location.status === 'denied' ? (
                <>
                  <b>沒有取得位置</b>
                  <small className="muted">可以稍後再到設定裡開啟定位</small>
                </>
              ) : location.status === 'idle' ? (
                <>
                  <b>讓地圖找到你</b>
                  <small className="muted">開啟定位，看看你在哪個小鎮</small>
                </>
              ) : town !== null && town.inTown ? (
                <>
                  <b>你在 {town.town.name} 附近</b>
                  <small className="muted">要加入{town.town.short}的小鎮嗎？</small>
                </>
              ) : town !== null ? (
                <>
                  <b>附近還沒有小鎮，先加入{town.town.name} 逛逛？</b>
                  <small className="muted">用示範位置逛{town.town.short}</small>
                </>
              ) : (
                <>
                  <b>附近還沒有小鎮</b>
                  <small className="muted">先用示範位置逛逛</small>
                </>
              )}
            </span>
          </div>
          {!parity && farFromTown ? (
            <button
              className="b coral sm full"
              type="button"
              disabled={demoBusy}
              onClick={() => void walkDemo()}
            >
              <Icon name="pin" className="ic-s" />
              用示範位置逛{town?.town.short ?? '中原'}
            </button>
          ) : null}
          <div className="b2">
            <button
              className="b line sm"
              type="button"
              onClick={locate}
              disabled={location.status === 'loading'}
            >
              開啟定位
            </button>
            {parity ? (
              <button className="b coral sm" type="button">
                加入
              </button>
            ) : town !== null && !joined ? (
              <button className="b coral sm" type="button" onClick={() => void join(town.town.id)}>
                加入
              </button>
            ) : null}
          </div>
        </div>

        <div className="card">
          <b>在地圖上，別人會看到你嗎？</b>
          {VISIBILITY_COPY.map((entry) => (
            <Radio
              key={entry.mode}
              title={entry.title}
              description={entry.description}
              selected={visibility === entry.mode}
              onSelect={() => setVisibility(entry.mode)}
            />
          ))}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              border: '1.5px dashed var(--c-line-2)',
              borderRadius: 16,
              padding: '8px 14px',
              minHeight: 80,
            }}
          >
            {preview}
          </div>
        </div>

        <div className="rows">
          <button
            className="row"
            type="button"
            onClick={() => setNote('家的位置之後可以在設定裡調整')}
          >
            <span
              className="tile"
              style={{ background: 'var(--c-sky-soft)', color: 'var(--c-sky)' }}
            >
              <Icon name="home" />
            </span>
            <span className="tx">
              <b>設定家的位置</b>
              <small>附近 300 公尺不顯示你</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
          <button className="row" type="button" onClick={() => setNote('學校信箱驗證很快就會開放')}>
            <span
              className="tile"
              style={{ background: 'var(--c-sky-soft)', color: 'var(--c-sky)' }}
            >
              <Icon name="cap" />
            </span>
            <span className="tx">
              <b>驗證學校信箱</b>
              <small>顯示 🎓 同校</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
        </div>

        <div className="card tight">
          <b>見面三守則</b>
          {RULES.map((rule, index) => (
            <div
              key={rule}
              style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}
            >
              <span
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  background: 'var(--c-sky-soft)',
                  color: 'var(--c-sky-text)',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 12,
                  fontWeight: 700,
                  flex: 'none',
                }}
              >
                {index + 1}
              </span>
              {rule}
            </div>
          ))}
        </div>

        {note ? (
          <span role="status" className="muted" style={{ fontSize: 13 }}>
            {note}
          </span>
        ) : null}
        {message ? (
          <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
            {message}
          </span>
        ) : null}
      </div>
      <div className="pg-foot" style={{ paddingBottom: 36 }}>
        <button className="b coral full" type="button" onClick={() => void start()} disabled={busy}>
          開始
        </button>
      </div>
    </div>
  );
}
