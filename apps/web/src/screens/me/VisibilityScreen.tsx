/** 誰看得到我 (WP3.2): the three visibility modes, a live preview and the privacy rows. */
import { HOME_ZONE_RADIUS_M } from '@bitemap/shared';
import type { VisibilityMode } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { preciseRemaining, preciseNames } from '../../lib/precise';
import { useTRPC } from '../../lib/trpc';
import { Creature, Icon, Page, Seg } from '../../ui';
import type { IconName } from '../../ui';
import { useNearbyPeopleCount } from '../map/useNearbyPeopleCount';
import { visibilityLabel } from './labels';

const MODES: Array<{ value: VisibilityMode; label: string }> = [
  { value: 'anon', label: visibilityLabel('anon') },
  { value: 'count', label: visibilityLabel('count') },
  { value: 'hidden', label: visibilityLabel('hidden') },
];

const RULES: Array<{ icon: IconName; text: string }> = [
  { icon: 'pin', text: '陌生人只知道你在哪一區（約 400 公尺），而且晚 10 分鐘' },
  { icon: 'users', text: '只有好友看得到你在哪家店' },
  { icon: 'moon', text: '23:00–07:00 誰都看不到你' },
];

interface ToastState {
  toast?: string;
}

export function VisibilityScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/me');
  const location = useLocation();
  const people = useNearbyPeopleCount();

  const [message, setMessage] = useState<string | null>(
    () => (location.state as ToastState | null)?.toast ?? null,
  );
  // The optimistic mode, cleared once the server's copy catches up.
  const [pendingMode, setPendingMode] = useState<VisibilityMode | null>(null);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data != null;
  const me = useQuery({ ...trpc.me.get.queryOptions(), retry: false, enabled: signedIn });
  const privacy = useQuery({ ...trpc.me.privacy.queryOptions(), retry: false, enabled: signedIn });
  const precise = useQuery({
    ...trpc.precise.active.queryOptions(),
    retry: false,
    enabled: signedIn,
  });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (message === null) return undefined;
    const timer = window.setTimeout(() => setMessage(null), 2_500);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.me.privacy.queryKey() });
    // The map pill and 附近 N 人 read the snapshot.
    void queryClient.invalidateQueries({ queryKey: [['presence', 'snapshot']] });
  };

  const setVisibility = useMutation(
    trpc.me.setVisibility.mutationOptions({
      onSuccess: () => refresh(),
    }),
  );

  const serverMode = privacy.data?.mode ?? me.data?.visibility ?? 'anon';
  const mode = pendingMode ?? serverMode;

  const changeMode = (next: VisibilityMode) => {
    // Always write the picked mode: the cached `me.privacy` can still show the
    // previous choice right after a change, and re-picking what the user sees
    // must not be swallowed as a no-op.
    if (setVisibility.isPending) return;
    const previous = mode;
    setPendingMode(next);
    setVisibility.mutate(
      { mode: next },
      {
        onError: () => {
          setPendingMode(previous);
          setMessage('儲存失敗，請再試一次');
        },
      },
    );
  };

  let preview: ReactNode = null;
  if (mode === 'count') {
    preview = (
      <>
        <span style={{ font: '400 40px/1 var(--f-disp)' }}>{people}</span>
        <small className="muted">{`附近 ${people} 人 · 地圖上看不到你`}</small>
      </>
    );
  } else if (mode === 'hidden') {
    preview = (
      <>
        <span style={{ display: 'grid', placeItems: 'center', color: 'var(--c-ink-3)' }}>
          <Icon name="ghost" className="ic-l" />
        </span>
        <small>完全不出現在地圖上</small>
      </>
    );
  } else if (me.data !== undefined && privacy.data !== undefined) {
    preview = (
      <>
        <Creature
          species={me.data.species}
          colour={me.data.colour}
          hat={me.data.hat}
          acc={me.data.acc}
          size={96}
          className="bob"
        />
        <b style={{ fontSize: 18 }}>{privacy.data.alias}</b>
        <small className="muted">每天換一個名字</small>
      </>
    );
  }

  const homeZone = privacy.data?.homeZone ?? null;
  const homeSet = homeZone !== null;
  const mine = precise.data?.mine ?? null;
  const preciseSubtitle =
    mine === null
      ? '只給你選的好友，時間到就停'
      : `正在分享給 ${preciseNames(mine.targets)} · ${preciseRemaining(mine.endsAt, now)}`;

  return (
    <Page title="誰看得到我" tab onBack={back}>
      <Seg options={MODES} value={mode} onChange={changeMode} />
      <div className="card" style={{ alignItems: 'center', textAlign: 'center' }} data-bm-preview>
        <span className="lab">附近的人現在看到的你</span>
        <div
          className="bm-visibility-preview"
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}
        >
          {preview}
        </div>
      </div>
      <div className="card tight">
        {RULES.map((rule) => (
          <div
            key={rule.icon}
            style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14.5 }}
          >
            <span style={{ color: 'var(--c-sky)' }}>
              <Icon name={rule.icon} />
            </span>
            {rule.text}
          </div>
        ))}
      </div>
      <div className="rows">
        <button className="row" type="button" onClick={() => void navigate('/home-zone')}>
          <span className="tile" style={{ background: 'var(--c-sky-soft)', color: 'var(--c-sky)' }}>
            <Icon name="home" />
          </span>
          <span className="tx">
            <b>隱私區域：家</b>
            <small>{homeSet ? `附近 ${HOME_ZONE_RADIUS_M} 公尺內不顯示你` : '還沒設定'}</small>
          </span>
          <span className="link">{homeSet ? '修改' : '設定'}</span>
        </button>
        <button
          className="row"
          type="button"
          data-go="precise"
          onClick={() => void navigate('/precise')}
        >
          <span className="tile" style={{ background: 'var(--c-sky-soft)', color: 'var(--c-sky)' }}>
            <Icon name="pin" />
          </span>
          <span className="tx">
            <b>分享精確位置</b>
            <small>{preciseSubtitle}</small>
          </span>
          <Icon name="chev" className="faint" />
        </button>
      </div>
      {message === null ? null : (
        <div className="bm-toast" role="status">
          {message}
        </div>
      )}
    </Page>
  );
}
