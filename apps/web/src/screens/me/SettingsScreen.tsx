/** 設定 (WP1.3): appearance, 示範資料, account rows, legal and sign out. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { useAudioSettings } from '../../lib/audio';
import { useTRPC } from '../../lib/trpc';
import { useBack } from '../../app/useBack';
import { isParity } from '../onboarding/parity';
import { useTheme } from '../../app/theme';
import { setSessionState } from '../../app/useSession';
import type { ThemeMode } from '../../app/theme';
import { readJoystickPreference } from '../../map/MapJoystick';
import { InstallCard } from '../../pwa/InstallCard';
import { usePushToggle } from '../../pwa/usePushToggle';
import { Icon, Page, Radio, Seg, Skeleton, Toggle } from '../../ui';
import type { IconName } from '../../ui';
import { visibilityLabel } from './labels';

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '系統' },
  { value: 'light', label: '淺色' },
  { value: 'dark', label: '深色' },
];

/** Map any stored volume onto the 小／中／大 segmented preset. */
function volumePreset(v: number): '0.35' | '0.65' | '1' {
  if (v <= 0.45) return '0.35';
  if (v <= 0.8) return '0.65';
  return '1';
}

/** 「LINE、Google」, or 尚未綁定 when no identity is linked. */
function linkedLabel(providers: readonly ('line' | 'google')[]): string {
  if (providers.length === 0) return '尚未綁定';
  return providers.map((provider) => (provider === 'line' ? 'LINE' : 'Google')).join('、');
}

const PROVIDERS: ReadonlyArray<{ id: 'line' | 'google'; label: string }> = [
  { id: 'line', label: 'LINE' },
  { id: 'google', label: 'Google' },
];

/** The OAuth linking round trip reports back through query params. */
const LINK_ERROR_MESSAGES: Record<string, string> = {
  already_linked: '這個帳號已被其他 BiteMap 帳號連結',
  cancelled: '已取消連結',
  session_mismatch: '登入狀態已變更，請再試一次',
};

function linkResult(searchParams: URLSearchParams): {
  linked: string | null;
  error: string | null;
} {
  const linkedParam = searchParams.get('oauthLinked');
  const linked =
    linkedParam === 'line'
      ? '已連結 LINE 帳號'
      : linkedParam === 'google'
        ? '已連結 Google 帳號'
        : null;
  const errorParam = searchParams.get('oauthError');
  const error =
    errorParam === null ? null : (LINK_ERROR_MESSAGES[errorParam] ?? '連結失敗，請再試一次');
  return { linked, error };
}

interface RowSpec {
  icon: IconName;
  title: string;
  subtitle: ReactNode;
  go?: string;
  sky?: boolean;
  coral?: boolean;
  end?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
}

export function SettingsScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const back = useBack('/me');
  const { mode, setMode } = useTheme();
  const audio = useAudioSettings();
  const [message, setMessage] = useState<string | null>(null);
  const pushConfig = useQuery({
    ...trpc.notifications.pushConfig.queryOptions(),
    retry: false,
  });
  const pushSubscribe = useMutation(trpc.notifications.pushSubscribe.mutationOptions());
  const pushUnsubscribe = useMutation(trpc.notifications.pushUnsubscribe.mutationOptions());
  const push = usePushToggle({
    publicKey: pushConfig.data?.publicKey,
    subscribe: (input) => pushSubscribe.mutateAsync(input),
    unsubscribe: (input) => pushUnsubscribe.mutateAsync(input),
  });
  const [leaving, setLeaving] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [oauthOpen, setOauthOpen] = useState(false);
  const [joystickOn, setJoystickOn] = useState(readJoystickPreference);
  const [searchParams] = useSearchParams();
  const linkState = linkResult(searchParams);

  const authConfig = useQuery({
    ...trpc.auth.config.queryOptions(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });

  const unlinkProvider = useMutation(
    trpc.me.unlinkProvider.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
        setMessage('已解除連結');
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  // Disable my own profile query before the session disappears, so clearing
  // the cache cannot refetch it with the dead cookie (a console 401).
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: !leaving && session.data != null,
  });

  const setMock = useMutation(
    trpc.me.setMockVisible.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  // 示範位置 and 計時加快 (`rules.md` §18); hidden when the mock world is off.
  const demo = useQuery({
    ...trpc.demo.get.queryOptions(),
    retry: false,
    enabled: !leaving && session.data != null,
  });

  const invalidateDemo = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.demo.get.queryKey() });
  };

  const setDemoLocation = useMutation(
    trpc.demo.setLocation.mutationOptions({
      onSuccess: () => {
        invalidateDemo();
        setDemoOpen(false);
      },
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  const setClockSpeed = useMutation(
    trpc.demo.setClockSpeed.mutationOptions({
      onSuccess: invalidateDemo,
      onError: () => setMessage('儲存失敗，請再試一次'),
    }),
  );

  // Stage-demo 1-tap reset (`DEMO_SCENARIO=on` only): after the scenario is
  // restored every cached query is stale, so drop the whole cache and land on
  // the home screen instead of leaving half-refreshed rows behind.
  const resetScenario = useMutation(
    trpc.demo.resetScenario.mutationOptions({
      onSuccess: async () => {
        setScenarioOpen(false);
        await queryClient.cancelQueries();
        queryClient.clear();
        void navigate('/', { replace: true });
      },
    }),
  );

  const toggleJoystick = (next: boolean) => {
    setJoystickOn(next);
    try {
      window.localStorage.setItem('bm.joystick', next ? '1' : '0');
    } catch {
      // Storage blocked: the toggle still holds for this session.
    }
  };

  const logout = useMutation(
    trpc.auth.logout.mutationOptions({
      onSuccess: async () => {
        await queryClient.cancelQueries();
        queryClient.clear();
        queryClient.setQueryData(trpc.auth.session.queryKey(), null);
        setSessionState(null);
        void navigate('/onboard-phone');
      },
      onError: () => {
        setLeaving(false);
        setMessage('登出失敗，請再試一次');
      },
    }),
  );

  const doLogout = () => {
    setLeaving(true);
    logout.mutate();
  };

  if (session.data === null) {
    return (
      <Page title="設定" hasTab scId="set-sc" onBack={back}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending) {
    return (
      <Page title="設定" hasTab scId="set-sc" onBack={back}>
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
      <Page title="設定" hasTab scId="set-sc" onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = me.data;
  const demoData = demo.data;
  const demoAvailable = demoData?.available === true;

  const row = ({ icon, title, subtitle, go, sky, coral, end, chevron, onClick }: RowSpec) => {
    const style = coral ? { color: 'var(--c-coral-text)' } : undefined;
    const content = (
      <>
        <span
          className="tile"
          style={{
            width: 42,
            height: 42,
            ...(sky ? { background: 'var(--c-sky-soft)', color: 'var(--c-sky)' } : {}),
            ...(coral ? {} : sky ? {} : { color: 'var(--c-ink-2)' }),
          }}
        >
          <Icon name={icon} />
        </span>
        <span className="tx">
          <b style={coral ? { color: 'var(--c-coral-text)' } : undefined}>{title}</b>
          <small>{subtitle}</small>
        </span>
        {end ?? null}
        {chevron === false ? null : <Icon name="chev" className="faint" />}
      </>
    );

    // A toggle is itself a button, so its row must not be one.
    if (end !== undefined) {
      return (
        <div key={title} className="row" style={style}>
          {content}
        </div>
      );
    }
    return (
      <button
        key={title}
        className="row"
        type="button"
        data-go={go}
        onClick={onClick ?? (go === undefined ? undefined : () => void navigate(`/${go}`))}
        style={style}
      >
        {content}
      </button>
    );
  };

  return (
    <Page title="設定" hasTab scId="set-sc" onBack={back}>
      {linkState.linked ? (
        <span role="status" style={{ color: 'var(--c-ink-2)', fontSize: 13 }}>
          {linkState.linked}
        </span>
      ) : null}
      {linkState.error ? (
        <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
          {linkState.error}
        </span>
      ) : null}
      <div className="card">
        <b>外觀</b>
        <Seg options={THEME_OPTIONS} value={mode} onChange={setMode} />
      </div>
      <div className="card">
        <b>音效與音樂</b>
        <div className="bm-demo-row">
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <b>互動音效</b>
            <small className="muted">點擊、蓋章與抽籤回饋</small>
          </span>
          <Toggle
            checked={audio.sfxEnabled}
            label="互動音效"
            onChange={(next) => audio.setSfxEnabled(next)}
          />
        </div>
        <div className="hr" />
        <div className="bm-demo-row">
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <b>背景音樂</b>
            <small className="muted">溫柔的咖啡廳環境旋律</small>
          </span>
          <Toggle
            checked={audio.bgmEnabled}
            label="背景音樂"
            onChange={(next) => audio.setBgmEnabled(next)}
          />
        </div>
        <div className="hr" />
        <div className="bm-demo-row">
          <span>音量</span>
          <Seg
            options={[
              { value: '0.35', label: '小' },
              { value: '0.65', label: '中' },
              { value: '1', label: '大' },
            ]}
            value={volumePreset(audio.volume)}
            onChange={(next) => audio.setVolume(Number(next))}
          />
        </div>
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <b>示範資料</b>
            <small className="muted">店家、人和飯局都是示範用的</small>
          </span>
          <Toggle
            checked={data.mockVisible}
            label="示範資料"
            disabled={setMock.isPending}
            onChange={(next) => setMock.mutate({ on: next })}
          />
        </div>
        {demoAvailable && demoData !== undefined ? (
          <>
            <div className="hr" />
            <button type="button" className="bm-demo-row" onClick={() => setDemoOpen(true)}>
              <span>示範位置</span>
              <span className="muted">
                {demoData.on ? (demoData.spotName ?? '自訂位置') : '關閉'}
              </span>
            </button>
            <div className="bm-demo-row">
              <span>搖桿移動</span>
              <span className="muted">
                <Toggle
                  checked={joystickOn}
                  disabled={!demoData.on}
                  label="搖桿移動"
                  onChange={toggleJoystick}
                />
              </span>
            </div>
            <div className="bm-demo-row">
              <span>計時加快</span>
              <span className="muted">
                <Seg
                  options={[
                    { value: '1', label: '×1' },
                    { value: '16', label: '×16' },
                  ]}
                  value={String(demoData.clockSpeed)}
                  onChange={(next) => setClockSpeed.mutate({ x: next === '16' ? 16 : 1 })}
                />
              </span>
            </div>
            {demoData.scenarioAvailable ? (
              <>
                <div className="hr" />
                <button type="button" className="bm-demo-row" onClick={() => setScenarioOpen(true)}>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <b>重置展示劇本</b>
                    <small className="muted">還原為開場狀態（小晴 Lv.12、午餐四人組投票中）</small>
                  </span>
                  <Icon name="chev" className="faint" />
                </button>
              </>
            ) : null}
          </>
        ) : null}
      </div>
      {scenarioOpen && demoAvailable && demoData !== undefined && demoData.scenarioAvailable ? (
        <div className="modal bot bm-demo-modal" role="dialog" aria-label="重置展示劇本">
          <b>重置展示劇本</b>
          <span className="muted">將展示資料重設回開場狀態（小晴 Lv.12、午餐四人組投票中）？</span>
          {resetScenario.isError ? (
            <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
              重置失敗，請再試一次
            </span>
          ) : null}
          <button
            className="b full"
            type="button"
            disabled={resetScenario.isPending}
            onClick={() => resetScenario.mutate()}
          >
            {resetScenario.isPending ? '重置中…' : '確認重置'}
          </button>
          <button
            className="b line full"
            type="button"
            disabled={resetScenario.isPending}
            onClick={() => setScenarioOpen(false)}
          >
            取消
          </button>
        </div>
      ) : null}
      {demoOpen && demoAvailable && demoData !== undefined ? (
        <div className="modal bot bm-demo-modal" role="dialog" aria-label="示範位置">
          <b>示範位置</b>
          <Radio
            title="關閉"
            selected={!demoData.on}
            onSelect={() => setDemoLocation.mutate({ on: false })}
          />
          {demoData.spots.map((spot) => (
            <Radio
              key={spot.id}
              title={spot.name}
              selected={demoData.on && demoData.spotName === spot.name}
              onSelect={() => setDemoLocation.mutate({ on: true, spotId: spot.id })}
            />
          ))}
          <button className="b line full" type="button" onClick={() => setDemoOpen(false)}>
            取消
          </button>
        </div>
      ) : null}
      {oauthOpen ? (
        <div className="modal bot" role="dialog" aria-label="連結 LINE／Google">
          <b>連結 LINE／Google</b>
          <span className="muted">連結後可直接用 LINE 或 Google 登入（仍需保留手機號碼）</span>
          {PROVIDERS.map((provider) => {
            const linked = data.linkedProviders.includes(provider.id);
            const enabled =
              provider.id === 'line'
                ? authConfig.data?.lineEnabled
                : authConfig.data?.googleEnabled;
            return (
              <div key={provider.id} className="bm-demo-row">
                <span>{provider.label}</span>
                {linked ? (
                  <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    已連結
                    <button
                      className="b line"
                      type="button"
                      disabled={unlinkProvider.isPending}
                      onClick={() => unlinkProvider.mutate({ provider: provider.id })}
                    >
                      解除連結
                    </button>
                  </span>
                ) : enabled ? (
                  <a className="b line" href={`/api/auth/${provider.id}/start?mode=link`}>
                    連結 {provider.label}
                  </a>
                ) : (
                  <span className="muted">尚未開放</span>
                )}
              </div>
            );
          })}
          <button className="b line full" type="button" onClick={() => setOauthOpen(false)}>
            關閉
          </button>
        </div>
      ) : null}
      <div className="rows">
        {[
          {
            icon: 'eye' as const,
            title: '誰看得到我',
            subtitle: visibilityLabel(data.visibility),
            go: 'visibility',
            sky: true,
          },
          {
            icon: 'shield' as const,
            title: '安全中心',
            subtitle: '隨時隱身、檢舉',
            go: 'safety',
            sky: true,
          },
          ...(session.data?.role === 'admin'
            ? [
                {
                  icon: 'gear' as const,
                  title: '管理',
                  subtitle: '檢舉佇列、使用者與店家管理',
                  go: 'admin',
                  sky: true,
                },
              ]
            : []),
          {
            icon: 'phone' as const,
            title: '手機號碼',
            subtitle: data.phoneMasked ?? '尚未綁定',
          },
          {
            icon: 'link' as const,
            title: '連結 LINE／Google',
            subtitle: linkedLabel(data.linkedProviders),
            onClick: () => setOauthOpen(true),
          },
        ].map((entry) => row(entry))}
      </div>
      <div className="rows">
        {[
          {
            icon: 'user' as const,
            title: '編輯個人資料',
            subtitle: '名字、ID、性別與學校',
            go: 'profile-edit',
          },
          {
            icon: 'bell' as const,
            title: '通知',
            subtitle: push.subtitle,
            end: (
              <Toggle
                checked={push.enabled}
                disabled={push.busy}
                label="通知"
                onChange={() => void push.toggle()}
              />
            ),
            chevron: false,
          },
          {
            icon: 'eye' as const,
            title: '隱私權政策',
            subtitle: '我們怎麼用你的資料',
            go: 'legal/privacy',
          },
          {
            icon: 'bookmark' as const,
            title: '服務條款',
            subtitle: '使用 BiteMap 的規則',
            go: 'legal/terms',
          },
          {
            icon: 'share' as const,
            title: '匯出我的資料',
            subtitle: '下載 JSON',
            chevron: false,
            onClick: () => window.location.assign('/api/me/export'),
          },
          {
            icon: 'x' as const,
            title: '刪除帳號',
            subtitle: '會刪掉你的資料',
            go: 'delete-account',
            coral: true,
          },
        ].map((entry) => row(entry))}
      </div>
      <InstallCard forceIosHint={push.needsInstall} />
      {message ? (
        <span role="alert" style={{ color: 'var(--c-coral-text)', fontSize: 13 }}>
          {message}
        </span>
      ) : null}
      <button
        className="b line full logout"
        type="button"
        onClick={doLogout}
        disabled={logout.isPending}
      >
        <Icon name="logout" className="ic-s" />
        登出
      </button>
    </Page>
  );
}
