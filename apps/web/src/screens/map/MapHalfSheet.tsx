/** 附近店家 (WP2.4): today's picks plus the nearby list. */
import type { PlaceSummary } from '@bitemap/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useNavigate } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { useMapEngine } from '../../map/MapContext';
import { toPlaceFilters, useMapFilters } from '../../map/filters';
import { Icon, Tile, catVar, foodIconUrl } from '../../ui';
import { isParity } from '../onboarding/parity';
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

export function MapHalfSheet() {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const engine = useMapEngine();
  const filters = useMapFilters();
  const origin = browseOrigin(engine);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sheetElementRef = useRef<HTMLDivElement | null>(null);
  const sheetDrag = useSheetDrag({
    mode: 'expanded',
    sheetRef: sheetElementRef,
    enabled: !isParity(),
    downwardOnly: true,
    canStartDrag: (event) =>
      event.currentTarget !== scrollRef.current || (scrollRef.current?.scrollTop ?? 0) <= 0,
    onPullDown: () => {
      void navigate('/');
    },
  });

  const picks = useQuery(trpc.places.picks.queryOptions(origin));

  const nearbyInput = { ...origin, ...toPlaceFilters(filters) };
  const nearby = useInfiniteQuery(
    trpc.places.nearby.infiniteQueryOptions(nearbyInput, {
      getNextPageParam: (last) => last.nextCursor ?? undefined,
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
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const openPlace = (id: string) => {
    void navigate(`/map-place?id=${encodeURIComponent(id)}`);
  };

  return (
    <div
      className={`sheet half${sheetDrag.className}`}
      style={sheetDrag.style}
      ref={sheetElementRef}
      onClickCapture={sheetDrag.onClickCapture}
    >
      <button
        type="button"
        className="handle"
        aria-label="收合"
        aria-expanded
        {...sheetDrag.dragProps}
        onClick={() => {
          void navigate('/');
        }}
      />
      <div className="half-sc" ref={scrollRef} {...sheetDrag.dragProps}>
        <div className="sec-t" style={{ marginTop: 0 }}>
          今日精選
          <span>
            {picks.data === undefined ? '' : `${picks.data.slotZh} · ${picks.data.header}`}
          </span>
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
      </div>
    </div>
  );
}
