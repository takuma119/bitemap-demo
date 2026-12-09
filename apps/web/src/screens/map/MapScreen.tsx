/**
 * Map-screen chrome. The map itself lives in the single app-shell `MapHost`;
 * these views only draw the pills, the locate button and the bottom sheet.
 */
import {
  CUISINES,
  NIGHT_LIST_RADIUS_M,
  QUICK_FILTERS,
  formatHHMM,
  taipeiMinute,
} from '@bitemap/shared';
import type { CuisineKey, PlaceSummary } from '@bitemap/shared';
import {
  QueryClientContext,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import type { ScreenMeta } from '../../app/screens';
import { useSession } from '../../app/useSession';
import { playSfx, useAudioSettings } from '../../lib/audio';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Coin, Icon, MePill, Tile, foodIconUrl } from '../../ui';
import type { IconName } from '../../ui';
import { useMapEngine } from '../../map/MapContext';
import { useMapFilters } from '../../map/filters';
import { readShowGhosts, writeShowGhosts } from '../../map/ghost-layer';
import { browseOrigin } from './browse';
import { MapDiceSheet } from './MapDiceSheet';
import { MapHalfSheet } from './MapHalfSheet';
import { MapLongPress } from './MapLongPress';
import { MapNavScreen } from './MapNavScreen';
import { MapPlaceSheet } from './MapPlaceSheet';
import { isParity } from '../onboarding/parity';
import { MapSearchSheet } from '../search/MapSearchSheet';
import { PreciseChrome } from './PreciseChrome';
import type { MapMe } from './useMapMe';
import { useMapMe } from './useMapMe';
import { takeIntentToast, useMyIntent } from './useMyIntent';
import { useNearbyPeopleCount } from './useNearbyPeopleCount';
import { useSheetDrag } from './useSheetDrag';

function visibilityText(me: MapMe | null): string {
  switch (me?.visibility) {
    case 'count':
      return '只有好友';
    case 'hidden':
      return '隱身';
    default:
      return '大概位置';
  }
}

/** V5.mapTop: the me-pill and the bell (with an unread dot). */
function MapTopInner({ me, unread }: { me: MapMe | null; unread: number }) {
  const navigate = useNavigate();
  const audio = useAudioSettings();
  return (
    <>
      <div
        className="fl"
        style={{
          top: 'calc(var(--st-h) + 8px)',
          left: 'max(16px, env(safe-area-inset-left, 0px))',
        }}
      >
        {me === null ? null : (
          <MePill
            name={me.displayName}
            level={me.level}
            bites={me.bitesBalance}
            species={me.species}
            onClick={() => void navigate('/me')}
          />
        )}
      </div>
      <div
        className="fl"
        style={{
          top: 'calc(var(--st-h) + 12px)',
          right: 'max(16px, env(safe-area-inset-right, 0px))',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!isParity() ? (
            <button
              type="button"
              className={['rb', 'bm-audio-btn', audio.bgmEnabled ? 'is-playing' : '']
                .filter(Boolean)
                .join(' ')}
              aria-label={audio.bgmEnabled ? '靜音背景音樂' : '開啟背景音樂'}
              aria-pressed={audio.bgmEnabled}
              onClick={() => {
                const next = !audio.bgmEnabled;
                audio.setBgmEnabled(next);
                playSfx(next ? 'toggleOn' : 'toggleOff');
              }}
            >
              <Icon name={audio.bgmEnabled ? 'music' : 'volumeOff'} />
            </button>
          ) : null}
          <button
            type="button"
            className="rb bm-bell"
            aria-label="通知"
            style={{ position: 'relative' }}
            onClick={() => void navigate('/notifications')}
          >
            <Icon name="bell" />
            {unread > 0 ? (
              <span
                className="bdg"
                style={{
                  position: 'absolute',
                  top: -4,
                  right: -4,
                  minWidth: 10,
                  height: 10,
                  padding: 0,
                }}
              />
            ) : null}
          </button>
        </div>
      </div>
    </>
  );
}

function ConnectedMapTop({ me }: { me: MapMe | null }) {
  const trpc = useTRPC();
  const { ready, session } = useSession();
  const badge = useQuery({
    ...trpc.conversations.badge.queryOptions(),
    enabled: ready && session !== null && session.onboardingDone,
    retry: false,
  });
  const unread = badge.data?.bell ?? me?.unread.notifications ?? 0;
  return <MapTopInner me={me} unread={unread} />;
}

function MapTop({ signedIn, me }: { signedIn: boolean; me: MapMe | null }) {
  const client = useContext(QueryClientContext);
  if (!signedIn) return null;
  return client === undefined ? (
    <MapTopInner me={me} unread={me?.unread.notifications ?? 0} />
  ) : (
    <ConnectedMapTop me={me} />
  );
}

function LocateButton({ collapsed = false }: { collapsed?: boolean }) {
  const engine = useMapEngine();
  return (
    <button
      type="button"
      className="rb bm-locate"
      aria-label="回到我的位置"
      style={collapsed ? { bottom: 'calc(var(--tab-h) + 42px)' } : undefined}
      onClick={() => engine?.locate()}
    >
      <Icon name="locate" />
    </button>
  );
}

function QuickChipIcon({ icon }: { icon: string }) {
  if (icon === 'coin') return <Coin />;
  const names: readonly IconName[] = ['moon', 'user', 'walk', 'pin'];
  return (
    <Icon
      name={names.includes(icon as IconName) ? (icon as IconName) : 'sparkle'}
      className="ic-s"
    />
  );
}

function HomeSheet({
  signedIn,
  me,
  meLoaded,
}: {
  signedIn: boolean;
  me: MapMe | null;
  meLoaded: boolean;
}) {
  const navigate = useNavigate();
  const engine = useMapEngine();
  const filters = useMapFilters();
  const people = useNearbyPeopleCount();
  const myIntent = useMyIntent(signedIn);
  const [showGhosts, setShowGhosts] = useState(readShowGhosts);
  const [toast, setToast] = useState<string | null>(takeIntentToast);
  const [collapsed, setCollapsed] = useState(false);
  const sheetElementRef = useRef<HTMLDivElement | null>(null);
  const sheetDrag = useSheetDrag({
    mode: collapsed ? 'collapsed' : 'normal',
    sheetRef: sheetElementRef,
    enabled: !isParity(),
    onPullUp: () => {
      if (collapsed) {
        setCollapsed(false);
      } else {
        void navigate('/map-half');
      }
    },
    onPullDown: () => setCollapsed(true),
  });

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleGhosts = () => {
    const next = !showGhosts;
    setShowGhosts(next);
    writeShowGhosts(next);
  };

  const quick =
    filters.quick === null ? null : (QUICK_FILTERS.find((f) => f.key === filters.quick) ?? null);

  return (
    <>
      <MapTop signedIn={signedIn} me={me} />
      <div
        className="fl"
        style={{
          top: 'calc(var(--st-h) + 72px)',
          left: 'max(16px, env(safe-area-inset-left, 0px))',
          display: 'flex',
          gap: 8,
        }}
      >
        <button
          type="button"
          className={showGhosts ? 'pill' : 'pill off'}
          style={{ opacity: showGhosts ? 1 : 0.55 }}
          aria-pressed={showGhosts}
          onClick={toggleGhosts}
        >
          <Icon name="users" className="ic-s" />
          附近 {people} 人
        </button>
        {isParity() ? (
          <button
            type="button"
            className="pill sky"
            aria-busy={signedIn ? (meLoaded ? 'false' : 'true') : undefined}
            onClick={() => void navigate('/visibility')}
          >
            <Icon name="eye" className="ic-s" />
            誰看得到我 · {visibilityText(me)}
          </button>
        ) : null}
      </div>
      {engine?.demo?.available === true && engine.demo.on ? (
        <div
          className="fl"
          style={{
            top: 'calc(var(--st-h) + 114px)',
            left: 'max(16px, env(safe-area-inset-left, 0px))',
          }}
        >
          <button type="button" className="pill sky" onClick={() => void navigate('/settings')}>
            <Icon name="pin" className="ic-s" />
            示範位置 · {engine.demo.spotName ?? '自訂位置'}
          </button>
        </div>
      ) : null}
      <div
        className="fl bm-map-fl-sheet"
        style={{
          bottom: collapsed ? 'calc(var(--tab-h) + 42px)' : 'calc(var(--tab-h) + 153px)',
          left: 'max(16px, env(safe-area-inset-left, 0px))',
        }}
      >
        <button type="button" className="pill coral" onClick={() => void navigate('/intent')}>
          <Icon name="msg" className="ic-s" />
          {myIntent === null
            ? '想約飯？'
            : `想約飯中 · 到 ${formatHHMM(taipeiMinute(myIntent.untilAt))}`}
        </button>
      </div>
      <LocateButton collapsed={collapsed} />
      <div
        className={`sheet${sheetDrag.className}`}
        style={sheetDrag.style}
        ref={sheetElementRef}
        onClickCapture={sheetDrag.onClickCapture}
      >
        <button
          type="button"
          className="handle"
          aria-label="附近店家"
          aria-expanded={!collapsed}
          {...sheetDrag.dragProps}
          onClick={() => {
            if (collapsed) {
              setCollapsed(false);
            } else {
              void navigate('/map-half');
            }
          }}
        />
        <div className="srow" {...sheetDrag.dragProps}>
          <button
            type="button"
            className="search"
            aria-label="搜尋"
            onClick={() => {
              void navigate('/map-half?focus=search');
            }}
          >
            <Icon name="search" />
            <span className="q">想吃什麼？搜尋店名、料理、地點</span>
          </button>
          <button
            type="button"
            className="dice-btn"
            aria-label="今天吃什麼"
            onClick={() => {
              void navigate('/map-dice');
            }}
          >
            <Icon name="dice" className="ic-l" />
          </button>
        </div>
        <div className="chips scroll">
          {quick === null ? null : (
            <button
              type="button"
              className="chip on"
              aria-pressed
              onClick={() => filters.setQuick(null)}
            >
              <QuickChipIcon icon={quick.icon} />
              {quick.zh}
              <span className="bm-chip-x">
                <Icon name="x" className="ic-s" />
              </span>
            </button>
          )}
          <button
            type="button"
            className={filters.openNow ? 'chip open on' : 'chip open'}
            aria-pressed={filters.openNow}
            onClick={() => filters.setOpenNow(!filters.openNow)}
          >
            <img className="fi" src={foodIconUrl('open')} alt="" draggable={false} />
            營業中
          </button>
          {CUISINES.map((entry: { key: CuisineKey; zh: string }) => (
            <button
              key={entry.key}
              type="button"
              className={filters.cuisines.includes(entry.key) ? 'chip on' : 'chip'}
              aria-pressed={filters.cuisines.includes(entry.key)}
              onClick={() => filters.toggleCuisine(entry.key)}
            >
              <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
              {entry.zh}
            </button>
          ))}
        </div>
      </div>
      {signedIn ? <MapLongPress /> : null}
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

/** Minutes from `nowMinute` until the close label, for the late-first order. */
function closeDistance(place: PlaceSummary, nowMinute: number): number {
  // 24-hour places have no close time and count as the latest.
  if (place.closesAt === null) return Number.POSITIVE_INFINITY;
  const [hours, minutes] = place.closesAt.split(':').map(Number);
  const closeMinute = (hours ?? 0) * 60 + (minutes ?? 0);
  const delta = (closeMinute - nowMinute + 1440) % 1440;
  return delta === 0 ? 1440 : delta;
}

function nightRow(place: PlaceSummary, onOpen: (id: string) => void) {
  return (
    <button
      type="button"
      className="row"
      key={place.id}
      style={{ padding: '4px 0' }}
      onClick={() => onOpen(place.id)}
    >
      <Tile cuisine={place.category} iconSize={32} />
      <span className="tx">
        <b>{place.name}</b>
        <small>
          <span className="open-t">營業中</span>
          {place.closesAt === null ? '' : ` · 至 ${place.closesAt}`}
          {` · 步行 ${place.walkMin} 分`}
        </small>
      </span>
      <Icon name="chev" className="faint" />
    </button>
  );
}

function NightSheet() {
  const engine = useMapEngine();
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const minute = taipeiMinute(now);
  const origin = browseOrigin(engine);

  const nearby = useQuery({
    ...trpc.places.nearby.queryOptions({
      ...origin,
      radiusM: NIGHT_LIST_RADIUS_M,
      openNow: true,
      limit: 50,
    }),
    // A new origin changes the query key; keep the previous list on screen
    // until the new one lands instead of blanking the night sheet.
    placeholderData: keepPreviousData,
  });

  const places = [...(nearby.data?.items ?? [])];
  places.sort((a, b) => {
    const closeDelta = closeDistance(b, minute) - closeDistance(a, minute);
    if (closeDelta !== 0) return closeDelta;
    if (a.distanceM !== b.distanceM) return a.distanceM - b.distanceM;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const atLimit = nearby.data?.nextCursor !== null && nearby.data?.nextCursor !== undefined;
  const count = atLimit ? '50+' : String(places.length);

  return (
    <div className="sheet bm-night">
      <span className="handle" />
      <div className="ng-head">
        <span className="ng-pill">
          <Icon name="moon" className="ic-s" />
          {formatHHMM(minute)} · 宵夜
        </span>
        <span className="ng-count">
          附近 <b>{count}</b> 家營業中
        </span>
      </div>
      <div className="ng-note">
        <Icon name="moon" className="ic-s" />
        <span>23:00–07:00 大家的食靈都回家睡覺 · 明天 07:00 再出來</span>
      </div>
      <div className="bm-night-scroll">
        {places.map((place) =>
          nightRow(place, (id) => void navigate(`/map-place?id=${encodeURIComponent(id)}`)),
        )}
      </div>
    </div>
  );
}

function AwaySheet({ signedIn }: { signedIn: boolean }) {
  const engine = useMapEngine();
  const navigate = useNavigate();
  const trpc = useTRPC();
  const client = useTRPCClient();
  const queryClient = useQueryClient();
  const short = engine?.town?.short ?? '中原';

  const setDemoLocation = useMutation(
    trpc.demo.setLocation.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.demo.get.queryKey() });
        void queryClient.invalidateQueries({ queryKey: trpc.me.get.queryKey() });
      },
    }),
  );

  const startDemo = async () => {
    try {
      const state = await client.demo.get.query();
      const spot = state.spots[0];
      if (spot === undefined) return;
      setDemoLocation.mutate({ on: true, spotId: spot.id });
    } catch {
      // Signed out or the mock world is off: the map simply stays away.
    }
  };

  return (
    <>
      <div
        className="fl"
        style={{
          top: 'calc(var(--st-h) + 4px)',
          left: 'max(13px, env(safe-area-inset-left, 0px))',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
          <span className="pill aw-pill">你不在附近・先逛逛{short}</span>
          {signedIn ? (
            <button
              type="button"
              className="b coral sm"
              disabled={setDemoLocation.isPending}
              onClick={() => void startDemo()}
            >
              <Icon name="pin" className="ic-s" />
              用示範位置逛{short}
            </button>
          ) : null}
        </div>
      </div>
      <LocateButton />
      <div className="sheet">
        <span className="handle" />
        <div className="srow">
          <button
            type="button"
            className="search"
            aria-label="搜尋"
            onClick={() => {
              void navigate('/map-search');
            }}
          >
            <Icon name="search" />
            <span className="q">搜尋{short}店家</span>
          </button>
          <button
            type="button"
            className="dice-btn"
            aria-label="今天吃什麼"
            onClick={() => {
              void navigate('/map-dice');
            }}
          >
            <Icon name="dice" className="ic-l" />
          </button>
        </div>
        <span className="aw-count">
          附近 <b>{engine?.openCount ?? 0}</b> 家營業中
        </span>
      </div>
    </>
  );
}

function MapPlaceChrome({ signedIn, me }: { signedIn: boolean; me: MapMe | null }) {
  const [placeExpanded, setPlaceExpanded] = useState(false);
  const hideTop = placeExpanded && !isParity();
  return (
    <>
      <div
        style={
          hideTop
            ? { opacity: 0, pointerEvents: 'none', transition: 'opacity 0.2s ease' }
            : { opacity: 1, transition: 'opacity 0.2s ease' }
        }
      >
        <MapTop signedIn={signedIn} me={me} />
      </div>
      <MapPlaceSheet onExpandedChange={setPlaceExpanded} />
    </>
  );
}

function MapSheet({
  screen,
  signedIn,
  me,
}: {
  screen: ScreenMeta;
  signedIn: boolean;
  me: MapMe | null;
}) {
  switch (screen.id) {
    case 'map-half':
      return <MapHalfSheet />;
    case 'map-place':
      return <MapPlaceChrome signedIn={signedIn} me={me} />;
    case 'map-search':
      return <MapSearchSheet />;
    case 'map-dice':
      return <MapDiceSheet />;
    case 'map-nav':
      return <MapNavScreen />;
    default:
      return <GenericMapSheet screen={screen} />;
  }
}

function GenericMapSheet({ screen }: { screen: ScreenMeta }) {
  const engine = useMapEngine();
  const navigate = useNavigate();
  return (
    <>
      <div
        className="fl"
        style={{
          top: 'calc(var(--st-h) + 8px)',
          left: 'max(16px, env(safe-area-inset-left, 0px))',
        }}
      >
        <span className="pill">{screen.zh}</span>
      </div>
      <LocateButton />
      <div className={screen.id === 'map-half' ? 'sheet half' : 'sheet'}>
        <button
          type="button"
          className="handle"
          aria-label="收合"
          onClick={() => {
            void navigate('/');
          }}
        />
        <p className="muted">
          附近 {engine?.places.length ?? 0} 家 · 營業中 {engine?.openCount ?? 0} 家
        </p>
      </div>
    </>
  );
}

export function MapScreen({ screen }: { screen: ScreenMeta }) {
  const engine = useMapEngine();
  const { session } = useSession();
  const signedIn = session !== null;
  const { me, loaded: meLoaded } = useMapMe(session !== null && session.onboardingDone);
  const mode = engine?.mode ?? (screen.id === 'map-night' ? 'night' : 'home');
  const isMain = screen.id === 'map-home' || screen.id === 'map-night' || screen.id === 'map-away';

  return (
    <div className="bm-map-ui" data-map-view={mode}>
      <PreciseChrome />
      {screen.id === 'map-away' || (isMain && mode === 'away') ? (
        <AwaySheet signedIn={signedIn} />
      ) : isMain && mode === 'night' ? (
        <NightSheet />
      ) : isMain ? (
        <HomeSheet signedIn={signedIn} me={me} meLoaded={meLoaded} />
      ) : (
        <MapSheet screen={screen} signedIn={signedIn} me={me} />
      )}
    </div>
  );
}
