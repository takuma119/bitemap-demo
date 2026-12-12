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
import type { CuisineKey, MealListItem, PlaceSummary } from '@bitemap/shared';
import {
  QueryClientContext,
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import type { ScreenMeta } from '../../app/screens';
import { useSession } from '../../app/useSession';
import { useTRPC, useTRPCClient } from '../../lib/trpc';
import { Coin, Creature, Icon, MePill, Tile, foodIconUrl } from '../../ui';
import type { IconName } from '../../ui';
import { useMapEngine } from '../../map/MapContext';
import {
  activeAdvancedCount,
  hasActiveMapSearch,
  useMapFilters,
  type MapFilters,
} from '../../map/filters';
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
import { readMealDraft, summarizeMealDraft } from '../meals/mealDraft';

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
function MapTopInner({
  me,
  unread,
  showMeals = false,
}: {
  me: MapMe | null;
  unread: number;
  showMeals?: boolean;
}) {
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
        className={showMeals ? 'fl bm-map-top-actions' : 'fl'}
        style={{
          top: 'calc(var(--st-h) + 12px)',
          right: 'max(16px, env(safe-area-inset-right, 0px))',
        }}
      >
        <div
          className={showMeals ? 'bm-map-top-controls' : undefined}
          style={{ display: 'flex', alignItems: 'center', gap: 8 }}
        >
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
        {showMeals ? <MapMealsPopover /> : null}
      </div>
    </>
  );
}

/** The bell unread count plus the signed-in-and-onboarded gate, shared by the
 * v5 top bar and the non-parity home top card. */
function useMapTopBadge(me: MapMe | null): { unread: number; onboarded: boolean } {
  const trpc = useTRPC();
  const { ready, session } = useSession();
  const badge = useQuery({
    ...trpc.conversations.badge.queryOptions(),
    enabled: ready && session !== null && session.onboardingDone,
    retry: false,
  });
  return {
    unread: badge.data?.bell ?? me?.unread.notifications ?? 0,
    onboarded: ready && session?.onboardingDone === true,
  };
}

function ConnectedMapTop({ me, showMeals }: { me: MapMe | null; showMeals: boolean }) {
  const { unread, onboarded } = useMapTopBadge(me);
  return <MapTopInner me={me} unread={unread} showMeals={showMeals && onboarded} />;
}

function MapTop({
  signedIn,
  me,
  showMeals = false,
}: {
  signedIn: boolean;
  me: MapMe | null;
  showMeals?: boolean;
}) {
  const client = useContext(QueryClientContext);
  if (!signedIn) return null;
  return client === undefined ? (
    <MapTopInner me={me} unread={me?.unread.notifications ?? 0} />
  ) : (
    <ConnectedMapTop me={me} showMeals={showMeals} />
  );
}

function LocateButton({
  collapsed = false,
  homeSheet = false,
}: {
  collapsed?: boolean;
  homeSheet?: boolean;
}) {
  const engine = useMapEngine();
  // Non-parity home embeds the nearby sheet at compact peek, so the
  // locate button rests above the compact peek sheet instead of behind it. The
  // matching `.bm-locate-peek` rule in components.css carries the same
  // offset; parity keeps the v5 positioning untouched.
  const abovePeek = homeSheet && !isParity();
  const bottom = abovePeek
    ? 'calc(var(--tab-h) + 52px)'
    : collapsed
      ? isParity()
        ? 'calc(var(--tab-h) + 42px)'
        : 'calc(var(--tab-h) + 100px)'
      : undefined;
  return (
    <button
      type="button"
      className={`rb bm-locate${abovePeek ? ' bm-locate-peek' : ''}`}
      aria-label="回到我的位置"
      style={bottom === undefined ? undefined : { bottom }}
      onClick={() => engine?.locate()}
    >
      <Icon name="locate" />
    </button>
  );
}

function MapIntentButton({
  signedIn,
  collapsed = false,
  inStack = false,
}: {
  signedIn: boolean;
  collapsed?: boolean;
  inStack?: boolean;
}) {
  const navigate = useNavigate();
  const myIntent = useMyIntent(signedIn);
  if (!signedIn) return null;
  const button = (
    <button type="button" className="pill coral" onClick={() => void navigate('/intent')}>
      <Icon name="msg" className="ic-s" />
      {myIntent === null
        ? '想約飯？'
        : `想約飯中 · 到 ${formatHHMM(taipeiMinute(myIntent.untilAt))}`}
    </button>
  );
  // Inside the `.bm-map-left-fabs` stack the parent owns positioning, so
  // the button flows as a plain flex item with no absolute wrapper.
  if (inStack) return button;
  // Non-parity home rests above the compact peek sheet (see LocateButton); parity
  // keeps the v5 offsets.
  const abovePeek = !isParity();
  const openBottom = isParity() ? 'calc(var(--tab-h) + 153px)' : 'calc(var(--tab-h) + 52px)';
  return (
    <div
      className={`fl bm-map-fl-sheet${abovePeek ? ' bm-map-fl-peek' : ''}`}
      style={{
        bottom: collapsed
          ? isParity()
            ? 'calc(var(--tab-h) + 42px)'
            : 'calc(var(--tab-h) + 52px)'
          : openBottom,
        left: 'max(16px, env(safe-area-inset-left, 0px))',
      }}
    >
      {button}
    </div>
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

function DraftMealStatusRow({
  draft,
  onOpen,
}: {
  draft: NonNullable<ReturnType<typeof readMealDraft>>;
  onOpen: () => void;
}) {
  const summary = summarizeMealDraft(draft);
  return (
    <button type="button" className="bm-map-meals-draft" onClick={onOpen}>
      <Icon name="edit" className="ic-s" />
      <span className="tx">
        <b>繼續編輯草稿</b>
        <small>
          {summary.timeLabel} · {summary.modeLabel}
        </small>
        <small>已選 {summary.candidateCount} 家餐廳</small>
      </span>
      <Icon name="chev" className="ic-s" />
    </button>
  );
}

function MealResumeRow({
  item,
  open,
  onOpen,
}: {
  item: MealListItem;
  open: boolean;
  onOpen: () => void;
}) {
  const trpc = useTRPC();
  const detail = useQuery({
    ...trpc.meals.get.queryOptions({ id: item.id }),
    enabled: open && item.state === 'choosing' && item.placeName === null,
    retry: false,
  });
  const state = item.state === 'choosing' ? '投票中' : '已決定';
  return (
    <button type="button" className="bm-map-meals-row" onClick={onOpen}>
      <Icon name="calendar" className="ic-s" />
      <span className="tx">
        <b>{item.title}</b>
        <small>
          {formatHHMM(taipeiMinute(item.meetAt))} ·{' '}
          {item.placeName ??
            (detail.data ? `${detail.data.options.length} 家候選餐廳` : '餐廳未定')}
        </small>
      </span>
      <span className="bm-map-meals-status" data-state={item.state}>
        {state}
      </span>
      <Icon name="chev" className="ic-s" />
    </button>
  );
}

function MapMealsPopover() {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const draft = readMealDraft();
  const myMeals = useInfiniteQuery(
    trpc.meals.listMine.infiniteQueryOptions(
      { scope: 'active', limit: 50 },
      { getNextPageParam: (last) => last.nextCursor ?? undefined, retry: false },
    ),
  );
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = myMeals;
  useEffect(() => {
    if (hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setOpen(false);
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const activeMeals = (myMeals.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (item) => item.state === 'choosing' || item.state === 'decided',
  );
  const count = activeMeals.length + Number(draft !== null);
  const goTo = (path: string) => {
    setOpen(false);
    void navigate(path);
  };

  return (
    <div className="bm-map-meals" ref={root}>
      <button
        type="button"
        className="bm-map-meals-trigger"
        aria-controls={id}
        aria-expanded={open}
        ref={trigger}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="calendar" className="ic-s" />
        我的飯局 <span className="bm-map-meals-count">{count}</span>
        <Icon name="chev" className="ic-s bm-map-meals-chevron" />
      </button>
      <section
        className="bm-map-meals-panel"
        id={id}
        data-open={open}
        inert={!open}
        aria-labelledby={`${id}-title`}
      >
        <header className="bm-map-meals-header">
          <h2 id={`${id}-title`}>我的飯局</h2>
          <button
            type="button"
            aria-label="關閉我的飯局"
            onClick={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
          >
            <Icon name="x" className="ic-s" />
          </button>
        </header>
        <div className="bm-map-meals-scroll">
          {draft === null ? null : (
            <section className="bm-map-meals-section">
              <h3 className="bm-map-meals-section-title">
                約飯草稿 <span>1 份</span>
              </h3>
              <DraftMealStatusRow draft={draft} onOpen={() => goTo('/meal-new')} />
            </section>
          )}
          <section className="bm-map-meals-section">
            <h3 className="bm-map-meals-section-title">
              進行中的飯局 <span>{activeMeals.length} 場</span>
            </h3>
            {activeMeals.map((item) => (
              <MealResumeRow
                key={item.id}
                item={item}
                open={open}
                onOpen={() => goTo(`/meal?id=${encodeURIComponent(item.id)}`)}
              />
            ))}
            {myMeals.isError ? (
              <button
                type="button"
                className="bm-map-meals-link"
                onClick={() => {
                  if (isFetchNextPageError) void fetchNextPage();
                  else void myMeals.refetch();
                }}
              >
                載入失敗，點此重試
              </button>
            ) : myMeals.isPending || myMeals.isFetchingNextPage ? (
              <small role="status">載入飯局中…</small>
            ) : activeMeals.length === 0 ? (
              <small>目前沒有進行中的飯局</small>
            ) : null}
          </section>
        </div>
        <button type="button" className="bm-map-meals-link" onClick={() => goTo('/meals-home')}>
          前往約飯主頁 <Icon name="chev" className="ic-s" />
        </button>
      </section>
    </div>
  );
}

const SEARCH_PROMPTS = [
  '今天想吃什麼？',
  '來碗熱騰騰的拉麵？',
  '找一家巷口咖啡廳',
  '宵夜想吃鹹酥雞嗎？',
  '附近有什麼隱藏好店？',
  '跟朋友揪一局火鍋？',
  '試試看沒吃過的新店！',
] as const;

/** Non-parity map home top bar: a floating search capsule and a detached
 * circular bell on the first row; nearby-people toggle and meals popover
 * on the second row. */
function HomeTopCardInner({
  signedIn,
  me,
  unread,
  showMeals,
  filters,
  people,
  showGhosts,
  onToggleGhosts,
}: {
  signedIn: boolean;
  me: MapMe | null;
  unread: number;
  showMeals: boolean;
  filters: MapFilters;
  people: number;
  showGhosts: boolean;
  onToggleGhosts: () => void;
}) {
  const navigate = useNavigate();
  const activeLabel: string =
    filters.searchText.trim().length > 0
      ? filters.searchText.trim()
      : filters.appliedQuery.trim().length > 0
        ? filters.appliedQuery.trim()
        : filters.cuisines.length > 0
          ? filters.cuisines.map((key) => CUISINES.find((c) => c.key === key)?.zh ?? key).join('・')
          : filters.quick !== null
            ? (QUICK_FILTERS.find((q) => q.key === filters.quick)?.zh ?? '')
            : '';
  const hasActiveSearch = hasActiveMapSearch(filters);
  const [promptIndex, setPromptIndex] = useState(0);
  useEffect(() => {
    if (hasActiveSearch) return undefined;
    const timer = window.setInterval(() => {
      setPromptIndex((current) => (current + 1) % SEARCH_PROMPTS.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [hasActiveSearch]);
  const showAvatar = me !== null || signedIn;
  return (
    <div className="bm-home-top-stack">
      <div className="bm-home-top-row1">
        <div className="bm-home-search-capsule">
          {showAvatar ? (
            <button
              type="button"
              className="bm-home-avatar"
              aria-label="個人資料"
              onClick={() => void navigate('/me')}
            >
              <Creature species={me?.species ?? 'bun'} size={28} />
            </button>
          ) : null}
          <button
            type="button"
            className="bm-home-search"
            aria-label="搜尋"
            style={showAvatar && !hasActiveSearch ? { paddingRight: 28 } : undefined}
            onClick={() => void navigate('/map-search')}
          >
            <Icon name="search" className="ic-s" />
            {hasActiveSearch ? (
              <span className="bm-home-search-q has-q">{activeLabel}</span>
            ) : (
              <span className="bm-home-search-reel">
                <span key={promptIndex} className="bm-home-search-q bm-home-search-prompt">
                  {SEARCH_PROMPTS[promptIndex]}
                </span>
              </span>
            )}
          </button>
          {hasActiveSearch ? (
            <button
              type="button"
              className="bm-home-search-clear"
              aria-label="清除搜尋"
              onClick={() => filters.clearSearch()}
            >
              <Icon name="x" className="ic-s" />
            </button>
          ) : null}
        </div>
        {signedIn ? (
          <button
            type="button"
            className="bm-home-icon-btn"
            aria-label="通知"
            onClick={() => void navigate('/notifications')}
          >
            <Icon name="bell" />
            {unread > 0 ? <span className="bdg" aria-hidden="true" /> : null}
          </button>
        ) : null}
      </div>
      <div className="bm-home-top-row2">
        <MapFilterFab filters={filters} />
        <button
          type="button"
          className="bm-home-people-pill"
          aria-pressed={showGhosts}
          onClick={onToggleGhosts}
        >
          <Icon name="users" className="ic-s" />
          附近 {people} 人
        </button>
        {signedIn && showMeals ? (
          <div className="bm-home-top-pills">
            <MapMealsPopover />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ConnectedHomeTopCard({
  signedIn,
  me,
  filters,
  people,
  showGhosts,
  onToggleGhosts,
}: {
  signedIn: boolean;
  me: MapMe | null;
  filters: MapFilters;
  people: number;
  showGhosts: boolean;
  onToggleGhosts: () => void;
}) {
  const { unread, onboarded } = useMapTopBadge(me);
  return (
    <HomeTopCardInner
      signedIn={signedIn}
      me={me}
      unread={unread}
      showMeals={onboarded}
      filters={filters}
      people={people}
      showGhosts={showGhosts}
      onToggleGhosts={onToggleGhosts}
    />
  );
}

/** The non-parity home top card for the place sheet's chrome: the connected
 * card when a QueryClient is mounted, the plain inner card otherwise
 * (provider-free tests). Mirrors the top card HomeSheet draws on home. */
function NonParityHomeTopBar({ signedIn, me }: { signedIn: boolean; me: MapMe | null }) {
  const queryClient = useContext(QueryClientContext);
  const filters = useMapFilters();
  const people = useNearbyPeopleCount();
  const [showGhosts, setShowGhosts] = useState(readShowGhosts);
  const toggleGhosts = () => {
    const next = !showGhosts;
    setShowGhosts(next);
    writeShowGhosts(next);
  };
  if (queryClient === undefined) {
    return (
      <HomeTopCardInner
        signedIn={signedIn}
        me={me}
        unread={me?.unread.notifications ?? 0}
        showMeals={false}
        filters={filters}
        people={people}
        showGhosts={showGhosts}
        onToggleGhosts={toggleGhosts}
      />
    );
  }
  return (
    <ConnectedHomeTopCard
      signedIn={signedIn}
      me={me}
      filters={filters}
      people={people}
      showGhosts={showGhosts}
      onToggleGhosts={toggleGhosts}
    />
  );
}

/** Non-parity right-side 地圖篩選 FAB plus its anchored filter popover. */
function MapFilterFab({ filters }: { filters: MapFilters }) {
  const navigate = useNavigate();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setOpen(false);
      if (root.current?.contains(document.activeElement)) trigger.current?.focus();
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const quick =
    filters.quick === null ? null : (QUICK_FILTERS.find((f) => f.key === filters.quick) ?? null);
  const activeCount =
    filters.cuisines.length +
    Number(filters.quick !== null) +
    Number(!filters.openNow) +
    activeAdvancedCount(filters);

  return (
    <div className="bm-map-filter-wrap" ref={root}>
      <button
        type="button"
        className="bm-map-filter-fab"
        aria-label="地圖篩選"
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={id}
        ref={trigger}
        onClick={() => setOpen((current) => !current)}
      >
        <svg
          className="bm-map-filter-fab-icon"
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 7h16M4 12h16M4 17h16" />
          <circle cx="16" cy="7" r="2.4" fill="var(--c-card)" />
          <circle cx="8" cy="12" r="2.4" fill="var(--c-card)" />
          <circle cx="13" cy="17" r="2.4" fill="var(--c-card)" />
        </svg>
        <span className="bm-map-filter-fab-label">地圖篩選</span>
        {activeCount > 0 ? (
          <span className="bm-map-filter-fab-badge" aria-hidden="true">
            {activeCount}
          </span>
        ) : null}
      </button>
      {open ? (
        <section className="bm-map-filter-popover" id={id} aria-label="地圖篩選">
          <header className="bm-map-filter-pop-head">
            <h2>地圖篩選</h2>
            <button type="button" className="bm-map-filter-reset" onClick={() => filters.reset()}>
              重設
            </button>
            <button
              type="button"
              className="bm-map-filter-close"
              aria-label="關閉地圖篩選"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <Icon name="x" className="ic-s" />
            </button>
          </header>
          {quick === null ? null : (
            <div className="chips">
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
            </div>
          )}
          <div className="bm-map-filter-section">
            <h3 className="bm-map-filter-section-title">營業狀態</h3>
            <div className="chips">
              <button
                type="button"
                className={filters.openNow ? 'chip open on' : 'chip open'}
                aria-pressed={filters.openNow}
                onClick={() => filters.setOpenNow(!filters.openNow)}
              >
                <img className="fi" src={foodIconUrl('open')} alt="" draggable={false} />
                營業中
              </button>
            </div>
          </div>
          <div className="bm-map-filter-section">
            <h3 className="bm-map-filter-section-title">料理類型</h3>
            <div className="chips">
              <button
                type="button"
                className={filters.cuisines.length === 0 ? 'chip bm-chip-picked' : 'chip'}
                aria-pressed={filters.cuisines.length === 0}
                onClick={() => filters.setCuisines([])}
              >
                全部
              </button>
              {CUISINES.map((entry: { key: CuisineKey; zh: string }) => {
                const selected = filters.cuisines.includes(entry.key);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    className={selected ? 'chip bm-chip-picked' : 'chip'}
                    aria-pressed={selected}
                    onClick={() => filters.toggleCuisine(entry.key)}
                  >
                    <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
                    {entry.zh}
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            className="bm-map-filter-more"
            onClick={() => {
              setOpen(false);
              void navigate('/map-half');
            }}
          >
            更多進階篩選 →
          </button>
        </section>
      ) : null}
    </div>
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
  const queryClient = useContext(QueryClientContext);
  const filters = useMapFilters();
  const people = useNearbyPeopleCount();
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

  const filterChipsContent = (
    <>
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
        {!isParity() && filters.openNow ? <Icon name="check" className="ic-s" /> : null}
      </button>
      {isParity() ? null : (
        <button
          type="button"
          className={filters.cuisines.length === 0 ? 'chip bm-chip-picked' : 'chip'}
          aria-pressed={filters.cuisines.length === 0}
          onClick={() => filters.setCuisines([])}
        >
          全部
          {filters.cuisines.length === 0 ? <Icon name="check" className="ic-s" /> : null}
        </button>
      )}
      {CUISINES.map((entry: { key: CuisineKey; zh: string }) => {
        const selected = filters.cuisines.includes(entry.key);
        return (
          <button
            key={entry.key}
            type="button"
            className={
              isParity()
                ? selected
                  ? 'chip on'
                  : 'chip'
                : selected
                  ? 'chip bm-chip-picked'
                  : 'chip'
            }
            aria-pressed={selected}
            onClick={() => filters.toggleCuisine(entry.key)}
          >
            {!isParity() && selected ? <Icon name="check" className="ic-s" /> : null}
            <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
            {entry.zh}
          </button>
        );
      })}
    </>
  );

  return (
    <>
      {isParity() ? (
        <MapTop signedIn={signedIn} me={me} showMeals={!isParity()} />
      ) : queryClient === undefined ? (
        <HomeTopCardInner
          signedIn={signedIn}
          me={me}
          unread={me?.unread.notifications ?? 0}
          showMeals={false}
          filters={filters}
          people={people}
          showGhosts={showGhosts}
          onToggleGhosts={toggleGhosts}
        />
      ) : (
        <ConnectedHomeTopCard
          signedIn={signedIn}
          me={me}
          filters={filters}
          people={people}
          showGhosts={showGhosts}
          onToggleGhosts={toggleGhosts}
        />
      )}
      {isParity() ? (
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
      ) : null}
      {isParity() ? (
        <>
          <MapIntentButton signedIn={signedIn} collapsed={collapsed} />
          <LocateButton collapsed={collapsed} homeSheet />
        </>
      ) : (
        <>
          <div
            className={collapsed ? 'bm-map-left-fabs' : 'bm-map-left-fabs bm-map-left-fabs-peek'}
          >
            <MapIntentButton signedIn={signedIn} collapsed={collapsed} inStack />
            <button
              type="button"
              className="bm-home-dice"
              aria-label="今天吃什麼"
              onClick={() => void navigate('/map-dice')}
            >
              <Icon name="dice" />
              <span>抽一家</span>
            </button>
          </div>
          <LocateButton collapsed={collapsed} homeSheet />
        </>
      )}
      {isParity() ? (
        <div
          className={`sheet${sheetDrag.className}`}
          style={sheetDrag.style}
          ref={sheetElementRef}
          onClickCapture={sheetDrag.onClickCapture}
        >
          <>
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
                <span className="q">
                  {!isParity() && filters.searchText.trim().length > 0
                    ? filters.searchText
                    : '想吃什麼？搜尋店名、料理、地點'}
                </span>
              </button>
              {isParity() ? (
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
              ) : (
                <button
                  type="button"
                  className="dice-btn bm-dice-btn"
                  aria-label="今天吃什麼"
                  onClick={() => {
                    void navigate('/map-dice');
                  }}
                >
                  <Icon name="dice" className="bm-dice-icon" />
                  <span className="bm-dice-label">隨機</span>
                </button>
              )}
            </div>
            {isParity() ? <div className="chips scroll">{filterChipsContent}</div> : null}
          </>
        </div>
      ) : (
        <MapHalfSheet embedded />
      )}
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
        className={hideTop ? 'bm-place-top bm-place-top-hidden' : 'bm-place-top'}
        aria-hidden={hideTop || undefined}
      >
        {isParity() ? (
          <MapTop signedIn={signedIn} me={me} />
        ) : (
          <NonParityHomeTopBar signedIn={signedIn} me={me} />
        )}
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
