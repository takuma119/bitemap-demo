/** Rankings (WP5.7): 店家榜 (rank.places) and 餐客榜 (rank.friends). */
import { CUISINES, TITLES, type RankPlaceItem } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { isParity } from '../onboarding/parity';
import { Creature, Icon, Page, Skeleton, Tile } from '../../ui';

export type RankBoard = 'place' | 'people';
export type RankChipFilter = 'hot' | 'solo' | 'under150' | 'late';

const VALID_FILTERS: readonly RankChipFilter[] = ['hot', 'solo', 'under150', 'late'];

export const RANK_CHIPS: readonly { readonly key: RankChipFilter; readonly label: string }[] = [
  { key: 'hot', label: '本週熱門' },
  { key: 'solo', label: '一個人吃' },
  { key: 'under150', label: '$150 內' },
  { key: 'late', label: '宵夜' },
];

const CUISINE_ZH = new Map<string, string>(CUISINES.map((c) => [c.key, c.zh]));
const TITLE_ZH = new Map<string, string>(TITLES.map((t) => [t.key, t.zh]));

/** Parse `?board=` and `?filter=` from a URL search string. */
export function parseRankSearch(search: string): { board: RankBoard; filter: RankChipFilter } {
  const params = new URLSearchParams(search);
  const board: RankBoard = params.get('board') === 'people' ? 'people' : 'place';
  const rawFilter = params.get('filter');
  const filter: RankChipFilter =
    rawFilter !== null && (VALID_FILTERS as readonly string[]).includes(rawFilter)
      ? (rawFilter as RankChipFilter)
      : 'hot';
  return { board, filter };
}

/** Serialize board and filter to URL query params (omitting defaults). */
export function buildRankSearch(board: RankBoard, filter: RankChipFilter): string {
  const params = new URLSearchParams();
  if (board === 'people') params.set('board', 'people');
  if (filter !== 'hot') params.set('filter', filter);
  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

/** Round a 0..1 revisit rate to an integer percentage (e.g. 0.855 -> 86). */
export function formatRevisitPercent(rate: number): number {
  return Math.round(rate * 100);
}

/** Subtitle line for a 店家榜 row in either revisit or cold mode. */
export function formatPlaceSubtitle(
  item: Pick<RankPlaceItem, 'revisitRate' | 'visitors' | 'rating' | 'ratingCount' | 'category'>,
  mode: 'revisit' | 'cold',
): string {
  const cuisineZh = CUISINE_ZH.get(item.category) ?? item.category;
  if (mode === 'cold' || item.revisitRate === null) {
    const ratingStr = item.rating !== null ? item.rating.toFixed(1) : '—';
    const countStr = item.ratingCount !== null ? String(item.ratingCount) : '0';
    return `評分 ${ratingStr}（${countStr} 則）· ${cuisineZh}`;
  }
  return `再訪 ${formatRevisitPercent(item.revisitRate)}%（${item.visitors} 人）· ${cuisineZh}`;
}

/** Medal badge for ranks 1–3, plain display number for 4+. */
export function RankBadge({ rank }: { rank: number }) {
  if (rank >= 1 && rank <= 3) {
    return <b className={`medal m${rank}`}>{rank}</b>;
  }
  return (
    <b
      style={{
        width: 26,
        textAlign: 'center',
        font: '400 19px/1 var(--f-disp)',
        color: 'var(--c-ink-3)',
      }}
    >
      {rank}
    </b>
  );
}

/** Cold-start banner shown above 店家榜 rows only when `mode === 'cold'`. */
export function ColdStartBanner({ mode }: { mode: 'revisit' | 'cold' }) {
  if (mode !== 'cold') return null;
  return (
    <div
      className="bm-rank-cold"
      role="status"
      style={{
        fontSize: 13,
        color: 'var(--c-ink-2)',
        background: 'var(--c-inset)',
        padding: '8px 12px',
        borderRadius: 12,
        textAlign: 'center',
      }}
    >
      BiteMap 資料累積中 · 先參考評分
    </div>
  );
}

export function RankScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const { board, filter } = parseRankSearch(searchParams.toString());

  const setBoard = (nextBoard: RankBoard) => {
    const next = new URLSearchParams(searchParams);
    if (nextBoard === 'people') next.set('board', 'people');
    else next.delete('board');
    setSearchParams(next, { replace: true });
  };

  const setFilter = (nextFilter: RankChipFilter) => {
    const next = new URLSearchParams(searchParams);
    if (nextFilter === 'hot') next.delete('filter');
    else next.set('filter', nextFilter);
    setSearchParams(next, { replace: true });
  };

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const onboarded = session.data?.onboardingDone === true;

  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: onboarded,
  });

  const needsNearestTown =
    board === 'place' && (!onboarded || (me.isSuccess && me.data.townId === null));
  const nearestTown = useQuery({
    ...trpc.towns.nearest.queryOptions(DEFAULT_MAP_CENTER),
    retry: false,
    enabled: needsNearestTown,
  });

  const townId = me.data?.townId ?? nearestTown.data?.town.id ?? null;

  const placesQuery = useQuery({
    ...trpc.rank.places.queryOptions({ townId: townId ?? '', filter }),
    retry: false,
    enabled: board === 'place' && townId !== null,
  });

  const friendsQuery = useQuery({
    ...trpc.rank.friends.queryOptions(),
    retry: false,
    enabled: board === 'people' && onboarded,
  });

  return (
    <Page title="排行榜" back={false} hasTab>
      <div className="seg">
        <button
          type="button"
          data-rt="place"
          className={board === 'place' ? 'on' : ''}
          onClick={() => setBoard('place')}
        >
          店家榜
        </button>
        <button
          type="button"
          data-rt="people"
          className={board === 'people' ? 'on' : ''}
          onClick={() => setBoard('people')}
        >
          餐客榜
        </button>
      </div>

      {board === 'place' ? (
        <>
          <div className="chips" data-one="">
            {RANK_CHIPS.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className={`chip sm${filter === chip.key ? ' on' : ''}`}
                data-chip={chip.key}
                onClick={() => setFilter(chip.key)}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {session.data === null ? (
            <p className="cap">請先登入</p>
          ) : placesQuery.isPending || me.isPending ? (
            placesQuery.data === undefined && !isParity() ? (
              <Skeleton lines={4} height={52} radius={14} />
            ) : (
              <p className="cap">載入中…</p>
            )
          ) : placesQuery.isError || placesQuery.data === undefined ? (
            <p className="cap">載入失敗，請再試一次</p>
          ) : (
            <>
              <ColdStartBanner mode={placesQuery.data.mode} />
              {placesQuery.data.items.length === 0 ? (
                <p className="cap">這個條件還沒有店上榜</p>
              ) : (
                <div className="rows">
                  {placesQuery.data.items.map((item) => (
                    <button
                      key={item.placeId}
                      type="button"
                      className="row"
                      data-place-id={item.placeId}
                      onClick={() =>
                        void navigate(`/map-place?id=${encodeURIComponent(item.placeId)}`)
                      }
                    >
                      <RankBadge rank={item.rank} />
                      <Tile cuisine={item.category} iconSize={32} />
                      <span className="tx">
                        <b>{item.name}</b>
                        <small>{formatPlaceSubtitle(item, placesQuery.data.mode)}</small>
                      </span>
                      <Icon name="chev" className="faint" />
                    </button>
                  ))}
                </div>
              )}
              <p className="cap">至少 10 人回訪才上榜 · Bites 不影響排名</p>
            </>
          )}
        </>
      ) : (
        <>
          <div className="sec-t" style={{ marginTop: 0 }}>
            本月吃過的店
          </div>

          {session.data === null ? (
            <p className="cap">請先登入</p>
          ) : friendsQuery.isPending ? (
            friendsQuery.data === undefined && !isParity() ? (
              <Skeleton lines={4} height={52} radius={14} />
            ) : (
              <p className="cap">載入中…</p>
            )
          ) : friendsQuery.isError || friendsQuery.data === undefined ? (
            <p className="cap">載入失敗，請再試一次</p>
          ) : (
            <>
              <div className="rows">
                {friendsQuery.data.items.map((item) => {
                  const titleZh = TITLE_ZH.get(item.titleKey) ?? item.titleKey;
                  const nameLabel = item.isMe ? `${item.displayName} · 你` : item.displayName;
                  return (
                    <div
                      key={item.userId}
                      className="row"
                      data-me={item.isMe ? '1' : undefined}
                      style={
                        item.isMe
                          ? {
                              background: 'var(--c-leaf-soft)',
                              margin: '0 -10px',
                              padding: '13px 10px',
                              borderRadius: 14,
                            }
                          : undefined
                      }
                    >
                      <RankBadge rank={item.rank} />
                      <span className="tile">
                        <Creature
                          species={item.species}
                          colour={item.colour}
                          hat={item.hat ?? undefined}
                          size={44}
                          alt={item.displayName}
                        />
                      </span>
                      <span className="tx">
                        <b>{nameLabel}</b>
                        <small>{titleZh}</small>
                      </span>
                      <b style={{ fontSize: 15 }}>{item.places} 家</b>
                    </div>
                  );
                })}
              </div>
              <p className="cap">只有好友看得到這個榜</p>
            </>
          )}
        </>
      )}
    </Page>
  );
}
