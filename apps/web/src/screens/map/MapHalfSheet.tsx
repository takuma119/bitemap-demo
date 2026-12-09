/** 附近店家 (WP2.4): today's picks plus the nearby list, with the live
 * search bar merged in (typing swaps the list for `places.search` results;
 * a focused but empty query shows recent searches and quick filters above
 * the picks). Under `?parity=1` the original v5 layout renders unchanged. */
import { CUISINES, QUICK_FILTERS, type CuisineKey, type PlaceSummary } from '@bitemap/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { toPlaceFilters, useMapFilters } from '../../map/filters';
import { Coin, Icon, Tile, catVar, foodIconUrl, type IconName } from '../../ui';
import { isParity } from '../onboarding/parity';
import {
  SearchBar,
  SearchRecentsPanel,
  SearchResultsPanel,
  usePlacesSearch,
} from '../search/SearchPanel';
import { browseOrigin, placeMeta } from './browse';
import { useSheetDrag } from './useSheetDrag';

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

export function MapHalfSheet() {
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
  // Half is the resting list; full covers the map for search. Never full
  // under `?parity=1`, where the v5 layout renders unchanged.
  const [full, setFull] = useState(() => autoFocusSearch && !parity);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetElementRef = useRef<HTMLDivElement | null>(null);
  const sheetDrag = useSheetDrag({
    // `normal` decides both directions (up to full, down to `/`); `expanded`
    // decides only pull-down (full back to half).
    mode: full ? 'expanded' : 'normal',
    sheetRef: sheetElementRef,
    enabled: !parity,
    downwardOnly: full,
    canStartDrag: (event) =>
      event.currentTarget !== scrollRef.current || (scrollRef.current?.scrollTop ?? 0) <= 0,
    onPullUp: () => setFull(true),
    onPullDown: () => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (full) {
        setFull(false);
      } else {
        void navigate('/');
      }
    },
  });

  const searchState = usePlacesSearch({ enabled: !parity, autoFocus: autoFocusSearch && !parity });
  const typing = searchState.trimmed.length > 0;
  const focusedEmpty = searchState.focused && !typing;
  // Entering search (focus or typing) expands half -> full. Collapsing by
  // hand while search stays active does not re-expand until search is
  // re-entered. Adjusted during render (the MapPlaceSheet pattern; an
  // effect trips react-hooks/set-state-in-effect).
  const searchActive = !parity && (searchState.focused || typing);
  const [wasSearchActive, setWasSearchActive] = useState(searchActive);
  if (searchActive !== wasSearchActive) {
    setWasSearchActive(searchActive);
    if (searchActive) setFull(true);
  }

  // A new origin (or filter) changes each query key; keep the previous
  // picks/list on screen until the new data lands instead of blanking.
  const picks = useQuery({
    ...trpc.places.picks.queryOptions(origin),
    placeholderData: keepPreviousData,
  });

  const nearbyInput = { ...origin, ...toPlaceFilters(filters) };
  const nearby = useInfiniteQuery(
    trpc.places.nearby.infiniteQueryOptions(nearbyInput, {
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      placeholderData: keepPreviousData,
    }),
  );

  const rows = nearby.data?.pages.flatMap((page) => page.items) ?? [];

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const hasNextPage = nearby.hasNextPage;
  const isFetchingNextPage = nearby.isFetchingNextPage;
  const fetchNextPage = nearby.fetchNextPage;
  useEffect(() => {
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
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, typing]);

  const openPlace = (id: string) => {
    void navigate(`/map-place?id=${encodeURIComponent(id)}`);
  };

  const quick =
    filters.quick === null ? null : (QUICK_FILTERS.find((f) => f.key === filters.quick) ?? null);

  const picksAndList = (
    <>
      <div className="sec-t" style={{ marginTop: 0 }}>
        今日精選
        <span>{picks.data === undefined ? '' : `${picks.data.slotZh} · ${picks.data.header}`}</span>
      </div>
      <div className="picks">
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

      {nearby.isPending && nearby.data === undefined ? (
        <SkeletonRows />
      ) : nearby.isError ? (
        <div className="bm-empty">
          <span className="muted">載入失敗</span>
          <button
            type="button"
            className="b line sm"
            onClick={() => {
              void nearby.refetch();
            }}
          >
            重試
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="bm-empty">
          <span className="muted">附近沒有符合的店</span>
          <button type="button" className="link u" onClick={filters.reset}>
            清除篩選
          </button>
        </div>
      ) : (
        <div className="rows flat">
          {rows.map((place) => (
            <button
              key={place.id}
              type="button"
              className="row"
              onClick={() => openPlace(place.id)}
            >
              <Tile cuisine={place.category} size="l" iconSize={40} />
              <span className="tx">
                <b>{place.name}</b>
                <small>{statusLine(place)}</small>
                <small>{metaLine(place)}</small>
                {place.social === null ? null : (
                  <small className="social">
                    <Icon name="users" className="ic-s" /> {place.social}
                  </small>
                )}
              </span>
              <Icon name="chev" className="faint" />
            </button>
          ))}
        </div>
      )}
      <div ref={sentinelRef} className="bm-sentinel" aria-hidden="true" />
    </>
  );

  return (
    <div
      className={`sheet half${!parity && full ? ' bm-half-full' : ''}${sheetDrag.className}`}
      style={sheetDrag.style}
      ref={sheetElementRef}
      onClickCapture={sheetDrag.onClickCapture}
    >
      <button
        type="button"
        className="handle"
        aria-label={full ? '收合一半' : '收合'}
        aria-expanded
        style={{ touchAction: 'none' }}
        {...sheetDrag.dragProps}
        onClick={() => {
          if (full) {
            setFull(false);
          } else {
            void navigate('/');
          }
        }}
      />
      {parity ? null : (
        <>
          <div className="srow" {...sheetDrag.dragProps}>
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
        </>
      )}
      <div className="half-sc" ref={scrollRef} {...sheetDrag.dragProps}>
        {!parity && typing ? (
          <SearchResultsPanel state={searchState} />
        ) : (
          <>
            {!parity && focusedEmpty ? <SearchRecentsPanel state={searchState} /> : null}
            {picksAndList}
          </>
        )}
      </div>
    </div>
  );
}
