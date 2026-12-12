/** 附近店家 (WP2.4): today's picks plus the nearby list, with the live
 * search bar merged in (typing swaps the list for `places.search` results;
 * a focused but empty query shows recent searches and quick filters above
 * the picks). Under `?parity=1` the original v5 layout renders unchanged. */
import {
  BUDGET_FILTER_OPTIONS,
  CROWD_TAG_KEYS,
  CROWD_TAGS,
  CUISINES,
  NEARBY_SORTS,
  QUICK_FILTERS,
  WALK_FILTER_OPTIONS,
  type CrowdTag,
  type CuisineKey,
  type PlaceSummary,
} from '@bitemap/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import {
  activeAdvancedCount,
  hasActiveMapSearch,
  toPlaceFilters,
  toSearchPlaceFilters,
  useMapFilters,
  type AppliedAdvancedFilters,
  type MapFilters,
} from '../../map/filters';
import { Button, Coin, Icon, Tile, Toggle, catVar, foodIconUrl, type IconName } from '../../ui';
import { isParity } from '../onboarding/parity';
import {
  SearchBar,
  SearchRecentsPanel,
  SearchResultsPanel,
  usePlacesSearch,
} from '../search/SearchPanel';
import { browseOrigin, placeMeta } from './browse';
import { SHEET_VELOCITY_PX_PER_MS, useSheetDrag } from './useSheetDrag';

/** Fallback sheet height (px) before measurement (or when unmeasurable). */
export const DEFAULT_SHEET_HEIGHT_PX = 760;

/** Apple/Google Maps style snap stops for the embedded nearby sheet. */
export type NearbyDetent = 'full' | 'half' | 'peek';

export interface NearbyDetentMetrics {
  readonly fullY: number;
  readonly halfY: number;
  readonly peekY: number;
}

/** Visible height at peek: 82 px tab bar plus 46 px above it. */
export const PEEK_VISIBLE_HEIGHT_PX = 128;

/** Mouse travel (px) before a picks-row drag starts scrolling and suppresses clicks. */
export const PICKS_DRAG_LOCK_PX = 6;

/**
 * Detent translateY offsets for a sheet of `sheetHeightPx`: full shows the
 * whole sheet, half rests 44% down (~56% visible) and peek rests 128 px
 * from the bottom (the default on `/` and `/map-half`): the 82 px tab bar
 * plus 46 px above it (rounded top cap, handle and title), so only that
 * cap shows above the tab bar. Short sheets floor peek at halfY + 80 so
 * the stops never collapse together. Heights at or below 200 px fall back
 * to the default so a stale measurement still snaps sensibly.
 */
export function computeNearbyDetents(sheetHeightPx: number): NearbyDetentMetrics {
  const h = sheetHeightPx > 200 ? sheetHeightPx : DEFAULT_SHEET_HEIGHT_PX;
  const halfY = Math.round(h * 0.44);
  return {
    fullY: 0,
    halfY,
    peekY: Math.max(halfY + 80, h - PEEK_VISIBLE_HEIGHT_PX),
  };
}

const NEARBY_DETENT_ORDER: readonly NearbyDetent[] = ['full', 'half', 'peek'];

/**
 * Where a released drag settles. A horizontally dominant release stays put.
 * Slow drags settle on the nearest stop to the live offset. A fast flick
 * projects 180 ms of momentum, picks the nearest stop to the projection,
 * guarantees at least one step in the flick direction, and never lands
 * behind the flick (up never lower than current, down never higher).
 */
export function resolveNearbySnap(input: {
  current: NearbyDetent;
  currentOffsetY: number;
  velocityY: number;
  dx: number;
  dy: number;
  metrics: NearbyDetentMetrics;
}): NearbyDetent {
  const { current, currentOffsetY, velocityY, dx, dy, metrics } = input;
  if (Math.abs(dx) > Math.abs(dy)) return current;
  const stops: readonly { target: NearbyDetent; y: number }[] = [
    { target: 'full', y: metrics.fullY },
    { target: 'half', y: metrics.halfY },
    { target: 'peek', y: metrics.peekY },
  ];
  const nearestTo = (y: number): NearbyDetent => {
    let best = stops[0]?.target ?? 'full';
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const stop of stops) {
      const distance = Math.abs(stop.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = stop.target;
      }
    }
    return best;
  };
  if (Math.abs(velocityY) <= SHEET_VELOCITY_PX_PER_MS) {
    return nearestTo(currentOffsetY);
  }
  const projectedY = currentOffsetY + velocityY * 180;
  let target = nearestTo(projectedY);
  const currentIndex = NEARBY_DETENT_ORDER.indexOf(current);
  if (velocityY < -SHEET_VELOCITY_PX_PER_MS) {
    // Flick up: at least one stop toward full, never below current.
    if (target === current) {
      target = current === 'peek' ? 'half' : current === 'half' ? 'full' : 'full';
    }
    if (NEARBY_DETENT_ORDER.indexOf(target) > currentIndex) target = current;
  } else {
    // Flick down: at least one stop toward peek, never above current.
    if (target === current) {
      target = current === 'full' ? 'half' : current === 'half' ? 'peek' : 'peek';
    }
    if (NEARBY_DETENT_ORDER.indexOf(target) < currentIndex) target = current;
  }
  return target;
}

/** Handle-tap cycle: full -> half -> peek -> half (peek expands to half). */
function nextNearbyDetent(detent: NearbyDetent): NearbyDetent {
  if (detent === 'full') return 'half';
  if (detent === 'half') return 'peek';
  return 'half';
}

function statusLine(place: PlaceSummary) {
  if (place.open === null) {
    return <>營業時間未知 · 步行 {place.walkMin} 分</>;
  }
  if (place.open) {
    return (
      <>
        <i className="dot" /> <span className="open-t">營業中</span>
        {` · 至 ${place.closesAt} · 步行 ${place.walkMin} 分`}
      </>
    );
  }
  return (
    <>
      休息中{place.opensNext === null ? '' : ` · ${place.opensNext} 開`} · 步行 {place.walkMin} 分
    </>
  );
}

function metaLine(place: PlaceSummary) {
  const base = placeMeta(place.category, place.priceMin, place.priceMax);
  if (place.revisit === null) return base;
  return (
    <>
      {base} · 再訪 <b className="re">{Math.round(place.revisit.rate * 100)}%</b>
      {`（${place.revisit.visitors} 人）`}
    </>
  );
}

/** Non-parity status line: hours only, never a null label. */
function statusLineV2(place: PlaceSummary) {
  if (place.open === null) return <>營業時間未知</>;
  if (place.open) {
    return (
      <>
        <i className="dot" /> <span className="open-t">營業中</span>
        {place.closesAt === null ? '' : ` · 至 ${place.closesAt}`}
      </>
    );
  }
  return <>休息中{place.opensNext === null ? '' : ` · ${place.opensNext} 開`}</>;
}

/** Non-parity second line: cuisine · price · walk. */
function metaLineV2(place: PlaceSummary) {
  return `${placeMeta(place.category, place.priceMin, place.priceMax)} · 步行 ${place.walkMin} 分`;
}

/** The modal's starting draft: applied advanced filters, with an active
 * solo/no-queue quick filter shown as its crowd tag. */
function advancedDraftFrom(filters: MapFilters): AppliedAdvancedFilters {
  const tags = new Set<CrowdTag>(filters.advanced.tags);
  if (filters.quick === 'solo') tags.add('solo_ok');
  if (filters.quick === 'noQueue') tags.add('no_queue');
  return {
    openNow: filters.openNow,
    priceMax: filters.advanced.priceMax,
    walkMaxMin: filters.advanced.walkMaxMin,
    tags: CROWD_TAG_KEYS.filter((key) => tags.has(key)),
  };
}

/**
 * 進階篩選 modal: the draft is local until 套用 commits it in one store
 * update; 取消, the scrim, Escape and 重置 never touch the applied filters.
 */
function AdvancedFiltersModal({
  filters,
  onApply,
  onClose,
}: {
  filters: MapFilters;
  onApply: (next: AppliedAdvancedFilters) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AppliedAdvancedFilters>(() => advancedDraftFrom(filters));

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const toggleTag = (key: CrowdTag) => {
    setDraft((current) => {
      const tags = new Set(current.tags);
      if (tags.has(key)) tags.delete(key);
      else tags.add(key);
      return { ...current, tags: CROWD_TAG_KEYS.filter((entry) => tags.has(entry)) };
    });
  };

  const content = (
    <>
      <button
        type="button"
        className="scrim bm-adv-scrim"
        aria-label="取消進階篩選"
        onClick={onClose}
      />
      <div
        className="modal bot bm-adv-modal anim-up"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bm-adv-title"
      >
        <div className="bm-adv-head">
          <h2 id="bm-adv-title" className="bm-adv-title">
            進階篩選
          </h2>
          <button
            type="button"
            className="bm-adv-reset"
            onClick={() =>
              setDraft((current) => ({ ...current, priceMax: null, walkMaxMin: null, tags: [] }))
            }
          >
            重設
          </button>
        </div>

        <section className="bm-adv-sec">
          <h3 className="bm-adv-sec-t">每人預算</h3>
          <div className="chips bm-adv-chips">
            {BUDGET_FILTER_OPTIONS.map((option) => {
              const selected = draft.priceMax === option;
              return (
                <button
                  key={option ?? 'any'}
                  type="button"
                  className={selected ? 'chip sm bm-chip-picked' : 'chip sm'}
                  aria-pressed={selected}
                  onClick={() => setDraft((current) => ({ ...current, priceMax: option }))}
                >
                  {option === null ? '不限' : `$${option} 內`}
                  {selected ? <Icon name="check" className="ic-s" /> : null}
                </button>
              );
            })}
          </div>
        </section>

        <section className="bm-adv-sec">
          <h3 className="bm-adv-sec-t">步行距離</h3>
          <div className="chips bm-adv-chips">
            {WALK_FILTER_OPTIONS.map((option) => {
              const selected = draft.walkMaxMin === option;
              return (
                <button
                  key={option ?? 'any'}
                  type="button"
                  className={selected ? 'chip sm bm-chip-picked' : 'chip sm'}
                  aria-pressed={selected}
                  onClick={() => setDraft((current) => ({ ...current, walkMaxMin: option }))}
                >
                  {option === null ? '不限' : `${option} 分內`}
                  {selected ? <Icon name="check" className="ic-s" /> : null}
                </button>
              );
            })}
          </div>
        </section>

        <section className="bm-adv-sec">
          <h3 className="bm-adv-sec-t">營業狀態</h3>
          <div className="bm-adv-row">
            <span className="bm-adv-row-t">營業中</span>
            <Toggle
              checked={draft.openNow}
              label="只看營業中"
              onChange={(openNow) => setDraft((current) => ({ ...current, openNow }))}
            />
          </div>
        </section>

        <section className="bm-adv-sec">
          <h3 className="bm-adv-sec-t">店家特色</h3>
          <div className="chips bm-adv-chips">
            {CROWD_TAGS.map((tag) => {
              const selected = draft.tags.includes(tag.key);
              return (
                <button
                  key={tag.key}
                  type="button"
                  className={selected ? 'chip sm bm-chip-picked' : 'chip sm'}
                  aria-pressed={selected}
                  onClick={() => toggleTag(tag.key)}
                >
                  {selected ? <Icon name="check" className="ic-s" /> : null}
                  {tag.zh}
                </button>
              );
            })}
          </div>
          <p className="muted bm-adv-note">店家需符合全部所選特色（至少 3 人標記）。</p>
        </section>

        <div className="bm-adv-foot">
          <Button
            variant="ink"
            className="bm-adv-apply"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            套用篩選
          </Button>
        </div>
      </div>
    </>
  );

  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

function SkeletonRows() {
  return (
    <div className="bm-skel-list" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div className="row bm-skel-row" key={index}>
          <span className="bm-skel bm-skel-tile" />
          <span className="tx">
            <span className="bm-skel bm-skel-line" style={{ width: '42%' }} />
            <span className="bm-skel bm-skel-line" style={{ width: '74%' }} />
          </span>
        </div>
      ))}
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

export function MapHalfSheet({ embedded = false }: { embedded?: boolean } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const trpc = useTRPC();
  const engine = useMapEngine();
  const filters = useMapFilters();
  const parity = isParity();
  const origin = browseOrigin(engine);
  const stateFocusSearch =
    typeof location.state === 'object' &&
    location.state !== null &&
    (location.state as { focusSearch?: unknown }).focusSearch === true;
  const autoFocusSearch =
    new URLSearchParams(location.search).get('focus') === 'search' || stateFocusSearch;
  const favoritesView = new URLSearchParams(location.search).get('view') === 'favorites';
  const stateOpenNearbyHalf =
    typeof location.state === 'object' &&
    location.state !== null &&
    (location.state as { openNearbyHalf?: unknown }).openNearbyHalf === true;
  const hasActiveSearch = !parity && hasActiveMapSearch(filters);
  // Three detents: peek (128 px from the bottom) is the default on `/` and
  // `/map-half`; search and favorites enter at full. On the embedded home
  // sheet an active search (or a committed search/filter navigation) opens
  // at half instead, so the map stays visible above the list. Under
  // `?parity=1` the v5 half-sheet layout renders unchanged, so parity keeps
  // the old non-full starting point and the drag hook stays disabled there.
  const [detent, setDetent] = useState<NearbyDetent>(() =>
    parity
      ? 'half'
      : autoFocusSearch || favoritesView
        ? 'full'
        : embedded && (stateOpenNearbyHalf || hasActiveSearch)
          ? 'half'
          : 'peek',
  );
  // Embedded detent follows the active search: committing one opens the
  // half sheet, clearing it (the search-bar ×) collapses back to peek.
  // Adjusted during render, like `wasSearchActive` below.
  const [wasEmbeddedActive, setWasEmbeddedActive] = useState(embedded && hasActiveSearch);
  if (embedded && hasActiveSearch !== wasEmbeddedActive) {
    setWasEmbeddedActive(hasActiveSearch);
    setDetent(hasActiveSearch ? 'half' : 'peek');
  }
  // A fresh navigation carrying `openNearbyHalf` reopens the half sheet
  // even when this sheet stayed mounted across the route change.
  const [prevLocationKey, setPrevLocationKey] = useState(location.key);
  if (location.key !== prevLocationKey) {
    setPrevLocationKey(location.key);
    if (embedded && stateOpenNearbyHalf) setDetent('half');
  }
  const [sheetHeight, setSheetHeight] = useState(DEFAULT_SHEET_HEIGHT_PX);
  const [picksOpen, setPicksOpen] = useState(true);
  const [advOpen, setAdvOpen] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const filterSig = JSON.stringify({
    openNow: filters.openNow,
    cuisines: filters.cuisines,
    quick: filters.quick,
    advanced: filters.advanced,
    sort: filters.sort,
    appliedQuery: filters.appliedQuery,
  });
  const [prevFilterSig, setPrevFilterSig] = useState(filterSig);
  if (filterSig !== prevFilterSig) {
    setPrevFilterSig(filterSig);
    setPageIndex(0);
  }
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetElementRef = useRef<HTMLDivElement | null>(null);
  // Mouse drag-to-scroll for the picks row (touch scrolling is native).
  const picksRowRef = useRef<HTMLDivElement | null>(null);
  const picksDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    dragged: boolean;
  } | null>(null);
  const suppressPickClickRef = useRef(false);
  const [picksDragging, setPicksDragging] = useState(false);
  const metrics = computeNearbyDetents(sheetHeight);
  const currentRestY =
    detent === 'full' ? metrics.fullY : detent === 'half' ? metrics.halfY : metrics.peekY;

  // Track the real sheet height so peek/half/full scale on every phone;
  // the fallback keeps the stops sane before measurement (and in jsdom).
  useEffect(() => {
    const element = sheetElementRef.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = entry.contentRect.height;
        if (height > 0) {
          setSheetHeight((prev) => (prev === height ? prev : height));
        }
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sheetDrag = useSheetDrag({
    mode: detent === 'full' ? 'expanded' : 'normal',
    sheetRef: sheetElementRef,
    scrollRef,
    enabled: !parity,
    restOffsetPx: parity ? undefined : currentRestY,
    // Bounds are exactly the outer detents: pulling past full (0) or past
    // peek rubber-bands via SHEET_RUBBER_FACTOR in the drag hook and snaps
    // back to full or peek on release. There is no dismiss detent.
    dragBounds: parity ? undefined : { min: 0, max: metrics.peekY },
    compensateLockOffset: true,
    downwardOnly: detent === 'full',
    canStartDrag: (event) => {
      // Text fields keep native focus and selection: never start a drag there.
      const target = event.target instanceof Node ? event.target : null;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return false;
      }
      // In peek or half, any vertical swipe anywhere on the sheet resizes it.
      if (detent !== 'full') return true;
      // In full, dragging inside `.half-sc` only starts a sheet drag at the top.
      const scroller = scrollRef.current;
      if (scroller !== null && target !== null && scroller.contains(target)) {
        return scroller.scrollTop <= 1;
      }
      return true;
    },
    onRelease: ({ currentOffsetY, velocityY, dx, dy }) => {
      const next = resolveNearbySnap({
        current: detent,
        currentOffsetY,
        velocityY,
        dx,
        dy,
        metrics,
      });
      if (
        next !== detent &&
        NEARBY_DETENT_ORDER.indexOf(next) > NEARBY_DETENT_ORDER.indexOf(detent)
      ) {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      setDetent(next);
    },
  });

  // Live inline search is standalone-only: the embedded home sheet never
  // swaps its list for `SearchResultsPanel`; a committed query shows there
  // through the applied-query results below instead.
  const searchState = usePlacesSearch({
    enabled: !parity && !embedded,
    autoFocus: autoFocusSearch && !parity,
  });
  const typing = !embedded && searchState.trimmed.length > 0;
  const searchMode = !embedded && (autoFocusSearch || typing);
  const focusedEmpty = !embedded && searchState.focused && !typing;
  // Entering search (focus or typing) expands any detent -> full.
  // Collapsing by hand while search stays active does not re-expand until
  // search is re-entered. Adjusted during render (the MapPlaceSheet
  // pattern; an effect trips react-hooks/set-state-in-effect).
  const searchActive = !parity && !embedded && (searchState.focused || typing);
  const [wasSearchActive, setWasSearchActive] = useState(searchActive);
  if (searchActive !== wasSearchActive) {
    setWasSearchActive(searchActive);
    if (searchActive) setDetent('full');
  }

  // A new origin (or filter) changes each query key; keep the previous
  // picks/list on screen until the new data lands instead of blanking.
  const picks = useQuery({
    ...trpc.places.picks.queryOptions(origin),
    placeholderData: keepPreviousData,
    enabled: !favoritesView,
  });

  const favorites = useQuery({
    ...trpc.places.favorites.queryOptions(),
    enabled: favoritesView,
    retry: false,
  });

  const pageSize = 10;
  // A committed free-text query (`appliedQuery`) replaces the unfiltered
  // nearby list with its own `places.search` hits, paged client-side.
  const trimmedAppliedQuery = filters.appliedQuery.trim();
  const usingQueryResults = !parity && !favoritesView && trimmedAppliedQuery.length > 0;
  const querySearchFilters = toSearchPlaceFilters(filters);
  const querySearchInput = {
    q: trimmedAppliedQuery,
    ...origin,
    ...(Object.keys(querySearchFilters).length > 0 ? { filters: querySearchFilters } : {}),
  };
  const querySearch = useQuery({
    ...trpc.places.search.queryOptions(querySearchInput),
    enabled: usingQueryResults,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const queryPlaces = [...(querySearch.data?.places ?? [])];
  if (filters.sort === 'distance') {
    queryPlaces.sort((a, b) => a.distanceM - b.distanceM);
  } else if (filters.sort === 'revisit') {
    queryPlaces.sort((a, b) => (b.revisit?.rate ?? -1) - (a.revisit?.rate ?? -1));
  } else if (filters.sort === 'price') {
    queryPlaces.sort(
      (a, b) => (a.priceMin ?? a.priceMax ?? Infinity) - (b.priceMin ?? b.priceMax ?? Infinity),
    );
  }
  const nearbyInput = {
    ...origin,
    ...toPlaceFilters(filters),
    sort: filters.sort,
    ...(parity ? {} : { limit: pageSize }),
  };
  const nearby = useInfiniteQuery(
    trpc.places.nearby.infiniteQueryOptions(nearbyInput, {
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      placeholderData: keepPreviousData,
      enabled: !favoritesView && !usingQueryResults,
    }),
  );

  const rows = nearby.data?.pages.flatMap((page) => page.items) ?? [];
  const nearbyCurrentRows = parity ? rows : (nearby.data?.pages[pageIndex]?.items ?? []);
  const nearbyTotal = nearby.data?.pages[0]?.total ?? 0;
  const queryTotal = queryPlaces.length;
  const queryCurrentRows = queryPlaces.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const currentRows = usingQueryResults ? queryCurrentRows : nearbyCurrentRows;
  const total = usingQueryResults ? queryTotal : nearbyTotal;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const countDisplay = usingQueryResults
    ? querySearch.data === undefined
      ? '…'
      : total
    : (nearby.data?.pages[0]?.total ?? '…');
  const listLoading = usingQueryResults
    ? querySearch.isPending && querySearch.data === undefined
    : nearby.isPending && nearby.data === undefined;
  const listError = usingQueryResults ? querySearch.isError : nearby.isError;
  const refetchList = usingQueryResults
    ? () => {
        void querySearch.refetch();
      }
    : () => {
        void nearby.refetch();
      };

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const hasNextPage = nearby.hasNextPage;
  const isFetchingNextPage = nearby.isFetchingNextPage;
  const fetchNextPage = nearby.fetchNextPage;
  useEffect(() => {
    if (!parity) return undefined;
    const sentinel = sentinelRef.current;
    if (sentinel === null || !hasNextPage) return undefined;
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { root: sentinel.closest('.half-sc'), rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [parity, hasNextPage, isFetchingNextPage, fetchNextPage, typing]);

  const openPlace = (id: string) => {
    void navigate(`/map-place?id=${encodeURIComponent(id)}`);
  };

  const quick =
    filters.quick === null ? null : (QUICK_FILTERS.find((f) => f.key === filters.quick) ?? null);

  // Desktop reviewers drag the horizontally scrolling picks row with the mouse
  // (touch uses native pan-x scrolling). A drag only starts past the lock
  // distance, so a plain click on a card still opens the place.
  const onPicksPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    suppressPickClickRef.current = false;
    // Touch scrolls natively; only mouse/pen pointers need manual dragging.
    if (event.pointerType === 'touch') return;
    if (event.button !== 0) return;
    const element = picksRowRef.current;
    if (element === null) return;
    picksDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: element.scrollLeft,
      dragged: false,
    };
  };

  const onPicksPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = picksDragRef.current;
    const element = picksRowRef.current;
    if (drag === null || element === null || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.dragged) {
      if (Math.abs(dx) < PICKS_DRAG_LOCK_PX) return;
      drag.dragged = true;
      setPicksDragging(true);
      // Capture only once dragging, so a tap keeps its button as click target.
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Inactive pointer: moves simply stop reaching this element.
      }
    }
    element.scrollLeft = drag.startScrollLeft - dx;
  };

  const onPicksPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = picksDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    picksDragRef.current = null;
    if (!drag.dragged) return;
    // Swallow the click that follows a real drag (cleared by that click).
    suppressPickClickRef.current = true;
    setPicksDragging(false);
    try {
      picksRowRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer already gone (cancelled).
    }
  };

  const onPicksClickCapture = (event: {
    preventDefault: () => void;
    stopPropagation: () => void;
  }): void => {
    if (!suppressPickClickRef.current) return;
    suppressPickClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  // Vertical mouse-wheel over the picks row scrolls it horizontally (React
  // attaches wheel listeners passively, so this one is attached natively).
  useEffect(() => {
    if (parity || !picksOpen) return undefined;
    const element = picksRowRef.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if (event.deltaY === 0 || element.scrollWidth <= element.clientWidth) return;
      const maxScrollLeft = element.scrollWidth - element.clientWidth;
      const atStart = element.scrollLeft <= 0;
      const atEnd = element.scrollLeft >= maxScrollLeft - 1;
      if ((event.deltaY < 0 && atStart) || (event.deltaY > 0 && atEnd)) return;
      element.scrollLeft += event.deltaY;
      event.preventDefault();
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [parity, picksOpen, embedded, hasActiveSearch]);

  const picksRow = (
    <div
      ref={picksRowRef}
      className={
        parity ? 'picks' : `picks bm-picks-row${picksDragging ? ' bm-picks-row-dragging' : ''}`
      }
      onPointerDown={parity ? undefined : onPicksPointerDown}
      onPointerMove={parity ? undefined : onPicksPointerMove}
      onPointerUp={parity ? undefined : onPicksPointerUp}
      onPointerCancel={parity ? undefined : onPicksPointerUp}
      onClickCapture={parity ? undefined : onPicksClickCapture}
    >
      {(picks.data?.items ?? []).map((item) => (
        <button
          key={item.place.id}
          type="button"
          className="pick"
          style={{ '--cat': catVar(item.place.category) } as CSSProperties}
          onClick={() => openPlace(item.place.id)}
        >
          <span className="pk-ic">
            <img
              className="fi"
              src={foodIconUrl(item.place.category)}
              alt=""
              draggable={false}
              style={{ width: 22, height: 22 }}
            />
          </span>
          <b>{item.place.name}</b>
          <small>
            {item.hint} · 步行 {item.place.walkMin} 分
          </small>
        </button>
      ))}
    </div>
  );

  const picksAndList = (
    <>
      {parity ? (
        <>
          <div className="sec-t" style={{ marginTop: 0 }}>
            今日精選
            <span>
              {picks.data === undefined ? '' : `${picks.data.slotZh} · ${picks.data.header}`}
            </span>
          </div>
          {picksRow}
        </>
      ) : (
        <>
          {embedded && hasActiveSearch ? null : (
            <>
              <button
                type="button"
                className="sec-t bm-picks-toggle"
                style={{ marginTop: 0 }}
                aria-expanded={picksOpen}
                onClick={() => setPicksOpen((current) => !current)}
              >
                <span>今日精選</span>
                <span className="bm-picks-toggle-r">
                  {picks.data === undefined ? '' : `${picks.data.slotZh} · ${picks.data.header}`}
                  <Icon
                    name="chev"
                    className={picksOpen ? 'bm-picks-chev' : 'bm-picks-chev folded'}
                  />
                </span>
              </button>
              {picksOpen ? picksRow : null}
            </>
          )}
          <div className="bm-list-sec-head">
            <h3 className="bm-list-sec-title">所有餐廳</h3>
            <span className="bm-list-sec-sort">
              {filters.sort === 'recommended'
                ? '綜合推薦'
                : (NEARBY_SORTS.find((s) => s.key === filters.sort)?.zh ?? '綜合推薦')}
            </span>
          </div>
        </>
      )}

      {listLoading ? (
        <SkeletonRows />
      ) : listError ? (
        <div className="bm-empty">
          <span className="muted">載入失敗</span>
          <button type="button" className="b line sm" onClick={refetchList}>
            重試
          </button>
        </div>
      ) : currentRows.length === 0 ? (
        <div className="bm-empty">
          <span className="muted">附近沒有符合的店</span>
          <button type="button" className="link u" onClick={filters.reset}>
            清除篩選
          </button>
        </div>
      ) : (
        <div className="rows flat">
          {currentRows.map((place) => (
            <button
              key={place.id}
              type="button"
              className="row"
              onClick={() => openPlace(place.id)}
            >
              <Tile cuisine={place.category} size="l" iconSize={40} />
              <span className="tx">
                <b>{place.name}</b>
                {parity ? (
                  <>
                    <small>{statusLine(place)}</small>
                    <small>{metaLine(place)}</small>
                  </>
                ) : (
                  <>
                    <small>{statusLineV2(place)}</small>
                    <small>{metaLineV2(place)}</small>
                    {place.revisit === null ? null : (
                      <small className="bm-revisit-line">
                        再訪 <b className="re">{Math.round(place.revisit.rate * 100)}%</b>
                        {`（${place.revisit.visitors} 人）`}
                      </small>
                    )}
                  </>
                )}
                {place.social === null ? null : (
                  <small className={parity ? 'social' : 'social bm-social-pill'}>
                    <Icon name="users" className="ic-s" /> {place.social}
                  </small>
                )}
              </span>
              <Icon name="chev" className="faint" />
            </button>
          ))}
        </div>
      )}
      {!parity && totalPages > 1 && currentRows.length > 0 ? (
        <div className="bm-pagination">
          <button
            type="button"
            className="bm-page-btn"
            disabled={pageIndex === 0}
            onClick={() => {
              setPageIndex((p) => Math.max(0, p - 1));
              scrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
            }}
          >
            上一頁
          </button>
          <span className="bm-page-info">
            第 {pageIndex + 1} / {totalPages} 頁
          </span>
          <button
            type="button"
            className="bm-page-btn"
            disabled={
              pageIndex + 1 >= totalPages || (!usingQueryResults && nearby.isFetchingNextPage)
            }
            onClick={() => {
              scrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
              if (usingQueryResults) {
                setPageIndex((p) => p + 1);
              } else if (nearby.data?.pages[pageIndex + 1]) {
                setPageIndex((p) => p + 1);
              } else {
                void nearby.fetchNextPage().then(() => setPageIndex((p) => p + 1));
              }
            }}
          >
            下一頁
          </button>
        </div>
      ) : null}
      <div ref={sentinelRef} className="bm-sentinel" aria-hidden="true" />
    </>
  );

  const favoriteRows = (
    <>
      <button type="button" className="bm-favorites-back" onClick={() => void navigate('/me')}>
        <Icon name="chev" /> 收藏店家
      </button>
      <div className="sec-t" style={{ marginTop: 0 }}>
        <span>{favorites.data === undefined ? '' : `${favorites.data.items.length} 家`}</span>
      </div>
      {favorites.isPending ? (
        <SkeletonRows />
      ) : favorites.isError ? (
        <div className="bm-empty">
          <span className="muted">收藏店家載入失敗</span>
          <button type="button" className="b line sm" onClick={() => void favorites.refetch()}>
            重試
          </button>
        </div>
      ) : favorites.data.items.length === 0 ? (
        <div className="bm-empty">
          <span className="muted">還沒有收藏店家</span>
          <button type="button" className="link u" onClick={() => void navigate('/map-half')}>
            去附近找店
          </button>
        </div>
      ) : (
        <div className="rows flat">
          {favorites.data.items.map((place) => (
            <button
              key={place.id}
              type="button"
              className="row"
              onClick={() => openPlace(place.id)}
            >
              <Tile cuisine={place.category} size="l" iconSize={40} />
              <span className="tx">
                <b>{place.name}</b>
                <small>{placeMeta(place.category, place.priceMin, place.priceMax)}</small>
                <small>{statusLine(place)}</small>
              </span>
              <Icon name="chev" className="faint" />
            </button>
          ))}
        </div>
      )}
    </>
  );

  return (
    <>
      <div
        className={`sheet half${!parity && detent === 'full' ? ' bm-half-full' : ''}${
          parity ? '' : ' bm-sheet-detents'
        }${sheetDrag.className}`}
        style={
          parity
            ? sheetDrag.style
            : ({
                ...sheetDrag.style,
                '--bm-half-rest-y': `${currentRestY}px`,
              } as CSSProperties)
        }
        ref={sheetElementRef}
        onClickCapture={sheetDrag.onClickCapture}
        {...(parity ? {} : sheetDrag.dragProps)}
      >
        <button
          type="button"
          className="handle"
          aria-label={
            parity
              ? detent === 'full'
                ? '收合一半'
                : '收合'
              : detent === 'full'
                ? '收合一半'
                : detent === 'half'
                  ? '收合為預覽'
                  : '展開一半'
          }
          aria-expanded
          style={{ touchAction: 'none' }}
          onClick={() => {
            if (parity) {
              if (detent === 'full') {
                setDetent('half');
              } else {
                void navigate('/');
              }
              return;
            }
            setDetent(nextNearbyDetent(detent));
          }}
        />
        {parity || favoritesView ? null : (
          <>
            {searchMode ? (
              <>
                <div className="srow">
                  <SearchBar
                    value={searchState.text}
                    placeholder="想吃什麼？搜尋店名、料理、地點"
                    inputRef={searchState.inputRef}
                    onChange={searchState.setText}
                    onSubmit={searchState.submit}
                    onFocus={searchState.focusInput}
                    showCancel={searchState.focused || typing}
                    onCancel={searchState.cancelSearch}
                    cancelLabel="清除搜尋"
                  />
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
                    {filters.openNow ? <Icon name="check" className="ic-s" /> : null}
                  </button>
                  <button
                    type="button"
                    className={filters.cuisines.length === 0 ? 'chip bm-chip-picked' : 'chip'}
                    aria-pressed={filters.cuisines.length === 0}
                    onClick={() => filters.setCuisines([])}
                  >
                    全部
                    {filters.cuisines.length === 0 ? <Icon name="check" className="ic-s" /> : null}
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
                        {selected ? <Icon name="check" className="ic-s" /> : null}
                        <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
                        {entry.zh}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            <div className={searchMode ? 'bm-nearby-head' : 'bm-nearby-head bm-nearby-head-clean'}>
              <h2 className="bm-nearby-title">附近餐廳</h2>
              {embedded ? null : (
                <button type="button" className="bm-nearby-back" onClick={() => void navigate('/')}>
                  <Icon name="map" className="ic-s" />
                  返回地圖
                </button>
              )}
            </div>
            {typing ? null : (
              <>
                <div className="bm-nearby-meta">
                  <span className="bm-nearby-count" role="status">
                    共 {countDisplay} 家符合條件
                  </span>
                  <button
                    type="button"
                    className="bm-adv-btn"
                    aria-haspopup="dialog"
                    aria-expanded={advOpen}
                    onClick={() => setAdvOpen(true)}
                  >
                    <svg
                      className="ic ic-s"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <line x1="4" y1="6" x2="20" y2="6" />
                      <circle cx="9" cy="6" r="2" fill="var(--c-card)" />
                      <line x1="4" y1="12" x2="20" y2="12" />
                      <circle cx="15" cy="12" r="2" fill="var(--c-card)" />
                      <line x1="4" y1="18" x2="20" y2="18" />
                      <circle cx="10" cy="18" r="2" fill="var(--c-card)" />
                    </svg>
                    進階篩選
                    {activeAdvancedCount(filters) > 0 ? (
                      <span className="bdg bm-adv-badge">{activeAdvancedCount(filters)}</span>
                    ) : null}
                  </button>
                </div>
                <div className="bm-sort-row bm-nearby-toolbar">
                  <div className="bm-sort-seg" role="group" aria-label="排序方式">
                    {NEARBY_SORTS.map((sort) => (
                      <button
                        key={sort.key}
                        type="button"
                        className={
                          filters.sort === sort.key ? 'bm-sort-seg-btn is-on' : 'bm-sort-seg-btn'
                        }
                        aria-pressed={filters.sort === sort.key}
                        onClick={() => filters.setSort(sort.key)}
                      >
                        {sort.zh}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </>
        )}
        <div className="half-sc" ref={scrollRef}>
          {favoritesView ? (
            favoriteRows
          ) : !parity && typing ? (
            <SearchResultsPanel state={searchState} />
          ) : (
            <>
              {!parity && focusedEmpty ? <SearchRecentsPanel state={searchState} /> : null}
              {picksAndList}
            </>
          )}
        </div>
      </div>
      {!parity && !favoritesView && advOpen ? (
        <AdvancedFiltersModal
          filters={filters}
          onApply={(next) => filters.setAdvancedFilters(next)}
          onClose={() => setAdvOpen(false)}
        />
      ) : null}
    </>
  );
}
