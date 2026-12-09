/** 美食護照 (WP5.5): town progress, paginated stamp grid and cuisine gear. */
import { CUISINES, PASSPORT_PAGE_SIZE, type CuisineKey, type PassportStamp } from '@bitemap/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';
import { Page, Skeleton, foodIconUrl } from '../../ui';

export const PASSPORT_GRID_COLS = 6;

/** Number of dashed empty cells needed to fill at least PASSPORT_PAGE_SIZE and complete the last row. */
export function passportEmptySlots(count: number, cols = PASSPORT_GRID_COLS): number {
  const totalCells = Math.max(PASSPORT_PAGE_SIZE, Math.ceil(count / cols) * cols);
  return totalCells - count;
}

function cuisineLabel(key: CuisineKey): string {
  return CUISINES.find((c) => c.key === key)?.zh ?? key;
}

export function PassportScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/me');
  const [loadMoreStarted, setLoadMoreStarted] = useState(false);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data?.onboardingDone === true;

  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: signedIn,
  });
  const townId = me.data?.townId ?? null;

  const passport = useQuery({
    ...trpc.stamps.passport.queryOptions({ townId: townId ?? '' }),
    retry: false,
    enabled: signedIn && townId !== null,
  });

  const initialCursor = passport.data?.nextCursor ?? null;

  const history = useInfiniteQuery({
    ...trpc.stamps.history.infiniteQueryOptions(
      { townId: townId ?? '' },
      {
        initialCursor: initialCursor ?? undefined,
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      },
    ),
    retry: false,
    enabled: signedIn && townId !== null && loadMoreStarted && initialCursor !== null,
  });

  if (session.data === null) {
    return (
      <Page title="美食護照" hasTab onBack={back}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (me.isPending || passport.isPending) {
    return (
      <Page title="美食護照" hasTab onBack={back}>
        {passport.data === undefined && me.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  if (passport.isError || passport.data === undefined) {
    return (
      <Page title="美食護照" hasTab onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const data = passport.data;
  const pct = data.total > 0 ? Math.min(100, (data.stamped / data.total) * 100) : 0;
  const remaining = Math.max(0, data.total - data.stamped);

  const seen = new Set<string>();
  const stamps: PassportStamp[] = [];
  for (const item of data.recent) {
    if (seen.has(item.placeId)) continue;
    seen.add(item.placeId);
    stamps.push(item);
  }
  for (const page of history.data?.pages ?? []) {
    for (const item of page.items) {
      if (seen.has(item.placeId)) continue;
      seen.add(item.placeId);
      stamps.push(item);
    }
  }

  const emptyCount = passportEmptySlots(stamps.length, PASSPORT_GRID_COLS);
  const hasMore = loadMoreStarted ? history.hasNextPage : initialCursor !== null;

  const onLoadMore = () => {
    if (!loadMoreStarted) {
      setLoadMoreStarted(true);
    } else {
      void history.fetchNextPage();
    }
  };

  return (
    <Page title="美食護照" hasTab onBack={back}>
      <div
        className="card"
        style={{
          background: 'linear-gradient(120deg, var(--c-coral-soft), var(--c-card) 60%)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <b style={{ fontSize: 17 }}>{data.areaName}</b>
          <span style={{ font: '400 30px/1 var(--f-disp)' }}>
            {data.stamped}
            <small className="muted" style={{ fontSize: 15 }}>
              /{data.total}
            </small>
          </span>
        </div>
        <div className="prog coral">
          <i style={{ width: `${pct}%` }} />
        </div>
        <small className="muted">
          最近蓋的 {data.stamped} 家 · 還有 {remaining} 家在附近等你
        </small>
      </div>

      <div className="card">
        <b style={{ fontSize: 17 }}>印章</b>
        <div
          className="bm-passport-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${PASSPORT_GRID_COLS}, 1fr)`,
            gap: 7,
          }}
        >
          {stamps.map((stamp) => (
            <button
              key={stamp.placeId}
              type="button"
              className="bm-passport-cell"
              aria-label={stamp.name}
              onClick={() => void navigate(`/map-place?id=${encodeURIComponent(stamp.placeId)}`)}
              style={{
                aspectRatio: '1',
                borderRadius: 12,
                background: 'var(--c-coral-soft)',
                display: 'grid',
                placeItems: 'center',
                border: 'none',
                padding: 0,
              }}
            >
              <img src={foodIconUrl(stamp.category)} alt="" width={30} height={30} />
            </button>
          ))}
          {Array.from({ length: emptyCount }, (_, i) => (
            <span
              key={`empty-${i}`}
              className="bm-passport-empty"
              aria-hidden="true"
              style={{
                aspectRatio: '1',
                borderRadius: 12,
                border: '1.5px dashed var(--c-line-2)',
              }}
            />
          ))}
        </div>
        {hasMore ? (
          <button
            type="button"
            className="b line full"
            disabled={history.isFetchingNextPage}
            onClick={onLoadMore}
          >
            {history.isFetchingNextPage ? '載入中…' : '載入更多'}
          </button>
        ) : null}
      </div>

      <div className="card">
        <b style={{ fontSize: 17 }}>料理裝備</b>
        {data.gear.map((row) => {
          const barPct = row.need > 0 ? Math.min(100, (row.count / row.need) * 100) : 100;
          return (
            <div key={row.hatItemId} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                <b>
                  {cuisineLabel(row.cuisine)} {row.count}/{row.need}
                </b>
                <span className="muted">
                  {row.unlocked ? `已解鎖 · ${row.hatName}` : `解鎖 ${row.hatName}`}
                </span>
              </div>
              <div className="prog butter">
                <i style={{ width: `${barPct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </Page>
  );
}
