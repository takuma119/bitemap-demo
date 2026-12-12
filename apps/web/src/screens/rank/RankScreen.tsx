/** Rankings (WP5.7): 店家榜 (rank.places) and 餐客榜 (rank.friends). */
import { CUISINES, TITLES, type RankFriendItem, type RankPlaceItem } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { isParity } from '../onboarding/parity';
import { Creature, Icon, Page, Skeleton, Tile, catVar } from '../../ui';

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

export type RevisitTier = 'high' | 'mid' | 'low';

/** Revisit-rate tier for a place row: >= 80 high, >= 65 mid, otherwise low. */
export function getRevisitTier(percent: number): RevisitTier {
  if (percent >= 80) return 'high';
  if (percent >= 65) return 'mid';
  return 'low';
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
        width: 22,
        flex: 'none',
        textAlign: 'center',
        font: '600 15px/1 var(--f-disp)',
        fontVariantNumeric: 'tabular-nums',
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

/** Split a ranked list into the podium top 3 and the remaining ranks (4+). */
export function splitPodiumAndRest<T>(items: readonly T[]): {
  podium: readonly T[];
  rest: readonly T[];
} {
  return { podium: items.slice(0, 3), rest: items.slice(3) };
}

/** Visual podium order [rank 2, rank 1, rank 3], skipping any missing slot. */
export function orderPodiumSlots<T extends { readonly rank: number }>(
  podium: readonly T[],
): readonly T[] {
  const ordered: T[] = [];
  for (const rank of [2, 1, 3] as const) {
    const item = podium.find((entry) => entry.rank === rank);
    if (item !== undefined) ordered.push(item);
  }
  return ordered;
}

/** Floating gold crown shown above the rank-1 podium slot only. */
function PodiumCrown() {
  return (
    <svg className="bm-podium-crown" viewBox="0 0 36 36" aria-hidden="true">
      <path className="bm-podium-crown-body" d="M5 26.5 3.5 11l8.5 6L18 7.5 24 17l8.5-6L31 26.5Z" />
      <rect className="bm-podium-crown-base" x="5" y="27.4" width="26" height="3.6" rx="1.8" />
      <circle className="bm-podium-crown-dot" cx="3.5" cy="9.8" r="2.1" />
      <circle className="bm-podium-crown-dot" cx="18" cy="6.6" r="2.4" />
      <circle className="bm-podium-crown-dot" cx="32.5" cy="9.8" r="2.1" />
    </svg>
  );
}

/** Three twinkling four-point stars around the rank-1 tile only. */
function PodiumSparkles() {
  return (
    <span className="bm-podium-sparkles" aria-hidden="true">
      <svg
        className="bm-podium-sparkle bm-podium-sparkle-1"
        width="15"
        height="15"
        viewBox="0 0 24 24"
      >
        <path
          className="bm-podium-sparkle-fill"
          d="M12 2 14.6 9.4 22 12 14.6 14.6 12 22 9.4 14.6 2 12 9.4 9.4Z"
        />
      </svg>
      <svg
        className="bm-podium-sparkle bm-podium-sparkle-2"
        width="11"
        height="11"
        viewBox="0 0 24 24"
      >
        <path
          className="bm-podium-sparkle-fill"
          d="M12 2 14.6 9.4 22 12 14.6 14.6 12 22 9.4 14.6 2 12 9.4 9.4Z"
        />
      </svg>
      <svg
        className="bm-podium-sparkle bm-podium-sparkle-3"
        width="12"
        height="12"
        viewBox="0 0 24 24"
      >
        <path
          className="bm-podium-sparkle-fill"
          d="M12 2 14.6 9.4 22 12 14.6 14.6 12 22 9.4 14.6 2 12 9.4 9.4Z"
        />
      </svg>
    </span>
  );
}

/** Stepped pedestal block at the bottom of a podium slot. */
function PodiumBlock({ rank, cat, micro }: { rank: number; cat: string; micro: string }) {
  return (
    <span className="bm-podium-block">
      <span className="bm-podium-num">{rank}</span>
      <span className="bm-podium-cat">{cat}</span>
      <span className="bm-podium-micro">{micro}</span>
    </span>
  );
}

/** First-viewport podium stage: editorial head, podium grid, scroll cue. */
function PodiumStage({
  people,
  title,
  lead,
  compact,
  totalCount,
  restCount,
  onScrollToRest,
  children,
}: {
  people: boolean;
  title: string;
  lead: string;
  compact: boolean;
  totalCount: number;
  restCount: number;
  onScrollToRest: () => void;
  children: ReactNode;
}) {
  return (
    <section className={`bm-podium-stage${people ? ' people-stage' : ''}`}>
      <header className="bm-podium-head">
        <h2 className="bm-podium-title">{title}</h2>
        <p className="bm-podium-lead">{lead}</p>
      </header>
      <div className={`bm-podium-grid${compact ? ' compact' : ''}`}>{children}</div>
      {restCount > 0 ? (
        <button type="button" className="bm-podium-scroll-cue" onClick={onScrollToRest}>
          <span className="bm-podium-scroll-pill">
            <span className="bm-podium-scroll-label">{`往下滑看第 4–${totalCount} 名`}</span>
            <span className="bm-podium-scroll-chevrons" aria-hidden="true">
              <svg
                className="bm-scroll-chev bm-scroll-chev-1"
                width="12"
                height="7"
                viewBox="0 0 12 7"
                fill="none"
              >
                <path
                  d="M1.5 1.5L6 5.5L10.5 1.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <svg
                className="bm-scroll-chev bm-scroll-chev-2"
                width="12"
                height="7"
                viewBox="0 0 12 7"
                fill="none"
              >
                <path
                  d="M1.5 1.5L6 5.5L10.5 1.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </span>
        </button>
      ) : null}
    </section>
  );
}

/** One 店家榜 podium slot (a button that opens the place on the map). */
function PlacePodiumSlot({
  item,
  mode,
  onOpen,
}: {
  item: RankPlaceItem;
  mode: 'revisit' | 'cold';
  onOpen: (placeId: string) => void;
}) {
  const cuisineZh = CUISINE_ZH.get(item.category) ?? item.category;
  const isRevisit = mode === 'revisit' && item.revisitRate !== null;
  const pct = item.revisitRate !== null ? formatRevisitPercent(item.revisitRate) : 0;
  const first = item.rank === 1;
  const ratingStr = item.rating !== null ? item.rating.toFixed(1) : '—';
  const blockMicro = isRevisit ? `再訪 ${pct}%` : `★ ${ratingStr}`;
  const statClass = `bm-podium-stat${first ? ' is-champ' : ''}`;
  return (
    <button
      type="button"
      className={`bm-podium-slot slot-${item.rank}`}
      data-place-id={item.placeId}
      onClick={() => onOpen(item.placeId)}
    >
      <span className="bm-podium-tile-wrap">
        {first ? <span className="bm-podium-halo" aria-hidden="true" /> : null}
        <Tile
          cuisine={item.category}
          placeName={item.name}
          iconSize={first ? 56 : item.rank === 2 ? 44 : 42}
          ring
        />
        {first ? <PodiumSparkles /> : null}
        {first ? <PodiumCrown /> : null}
      </span>
      <span className="bm-podium-name">{item.name}</span>
      {isRevisit ? (
        <span className={statClass}>{`${item.visitors} 人 · ${pct}%`}</span>
      ) : (
        <span className={statClass}>★ {ratingStr}</span>
      )}
      <PodiumBlock rank={item.rank} cat={cuisineZh} micro={blockMicro} />
    </button>
  );
}

/** One 餐客榜 podium slot (static; people rows are not tappable). */
function PeoplePodiumSlot({ item }: { item: RankFriendItem }) {
  const titleZh = TITLE_ZH.get(item.titleKey) ?? item.titleKey;
  const first = item.rank === 1;
  return (
    <div className={`bm-podium-slot slot-${item.rank}`} data-me={item.isMe ? '1' : undefined}>
      <span className="bm-podium-tile-wrap">
        {first ? <span className="bm-podium-halo" aria-hidden="true" /> : null}
        <span className="tile ring">
          <Creature
            species={item.species}
            colour={item.colour}
            hat={item.hat ?? undefined}
            size={first ? 64 : item.rank === 2 ? 50 : 46}
            alt={item.displayName}
          />
        </span>
        {first ? <PodiumSparkles /> : null}
        {first ? <PodiumCrown /> : null}
      </span>
      <span className="bm-podium-name">
        {item.isMe ? `${item.displayName} · 你` : item.displayName}
      </span>
      <span className={`bm-podium-stat${first ? ' is-champ' : ''}${item.isMe ? ' is-me' : ''}`}>
        {item.places} 家
      </span>
      <PodiumBlock rank={item.rank} cat={titleZh} micro={`${item.places} 家`} />
    </div>
  );
}

/** One 店家榜 list row (rank 4+) below the podium. */
function PlaceRankRow({
  item,
  mode,
  onOpen,
}: {
  item: RankPlaceItem;
  mode: 'revisit' | 'cold';
  onOpen: (placeId: string) => void;
}) {
  const cuisineZh = CUISINE_ZH.get(item.category) ?? item.category;
  const isRevisit = mode === 'revisit' && item.revisitRate !== null;
  const pct = item.revisitRate !== null ? formatRevisitPercent(item.revisitRate) : 0;
  const tier = getRevisitTier(pct);
  const topClass = item.rank >= 1 && item.rank <= 3 ? ` top-${item.rank}` : '';
  return (
    <button
      type="button"
      className={`row bm-rank-row${topClass}`}
      data-place-id={item.placeId}
      onClick={() => onOpen(item.placeId)}
    >
      <RankBadge rank={item.rank} />
      <Tile cuisine={item.category} placeName={item.name} iconSize={38} ring={item.rank <= 3} />
      <span className="tx bm-rank-main">
        <b className="bm-rank-name">{item.name}</b>
        <span className="bm-rank-meta">
          <span className="bm-rank-cat" style={{ '--cat': catVar(item.category) } as CSSProperties}>
            {cuisineZh}
          </span>
          <small className="bm-rank-sub">
            {isRevisit ? `${item.visitors} 人吃過` : `${item.ratingCount ?? 0} 則評論`}
          </small>
        </span>
      </span>
      {isRevisit ? (
        <span className="bm-rank-metric">
          <span className={`bm-rank-rate tier-${tier}`}>
            <span className="bm-rank-rate-lbl">再訪</span>
            {pct}%
          </span>
          <span className="bm-rank-bar" aria-hidden="true">
            <span
              className={`bm-rank-bar-fill tier-${tier}`}
              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
            />
          </span>
        </span>
      ) : (
        <span className="bm-rank-metric">
          <span className="bm-rank-rating">
            ★ {item.rating !== null ? item.rating.toFixed(1) : '—'}
          </span>
        </span>
      )}
      <Icon name="chev" className="faint bm-rank-chev" />
    </button>
  );
}

/** One 餐客榜 list row (rank 4+) below the podium. */
function PeopleRankRow({ item }: { item: RankFriendItem }) {
  const titleZh = TITLE_ZH.get(item.titleKey) ?? item.titleKey;
  const nameLabel = item.isMe ? `${item.displayName} · 你` : item.displayName;
  const topClass = item.rank >= 1 && item.rank <= 3 ? ` top-${item.rank}` : '';
  const meClass = item.isMe ? ' is-me' : '';
  return (
    <div className={`row bm-rank-row${topClass}${meClass}`} data-me={item.isMe ? '1' : undefined}>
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
      <span className="tx bm-rank-main">
        <b className="bm-rank-name">{nameLabel}</b>
        <span className="bm-rank-meta">
          <small className="bm-rank-sub">{titleZh}</small>
        </span>
      </span>
      <span className="bm-rank-metric">
        <span className="bm-rank-places-pill">{item.places} 家</span>
      </span>
    </div>
  );
}

export function RankScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const restRef = useRef<HTMLDivElement>(null);

  const { board, filter } = parseRankSearch(searchParams.toString());

  const setBoard = (nextBoard: RankBoard) => {
    const next = new URLSearchParams(searchParams);
    if (nextBoard === 'people') next.set('board', 'people');
    else next.delete('board');
    setSearchParams(next, { replace: true });
  };

  const openPlace = (placeId: string) => {
    void navigate(`/map-place?id=${encodeURIComponent(placeId)}`);
  };

  const scrollToRest = () => {
    restRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    <Page header={false} hasTab className="bm-rank-page">
      <header className="bm-rank-head">
        <h1 className="big-t">排行榜</h1>
      </header>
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
                <>
                  <PodiumStage
                    key={`${board}-${filter}`}
                    people={false}
                    title="本週最受歡迎 TOP 3"
                    lead={
                      placesQuery.data.mode === 'revisit'
                        ? '綜合本週回訪人數與再訪率'
                        : '依據近期評分排序'
                    }
                    compact={splitPodiumAndRest(placesQuery.data.items).podium.length < 3}
                    totalCount={placesQuery.data.items.length}
                    restCount={splitPodiumAndRest(placesQuery.data.items).rest.length}
                    onScrollToRest={scrollToRest}
                  >
                    {orderPodiumSlots(splitPodiumAndRest(placesQuery.data.items).podium).map(
                      (item) => (
                        <PlacePodiumSlot
                          key={item.placeId}
                          item={item}
                          mode={placesQuery.data.mode}
                          onOpen={openPlace}
                        />
                      ),
                    )}
                  </PodiumStage>
                  {splitPodiumAndRest(placesQuery.data.items).rest.length > 0 ? (
                    <>
                      <div ref={restRef} className="bm-rank-rest-head">
                        <span>{`第 4 – ${placesQuery.data.items.length} 名`}</span>
                        <span className="bm-rank-rest-sort">
                          {placesQuery.data.mode === 'revisit' ? '依再訪率排序' : '依評分排序'}
                        </span>
                      </div>
                      <div className="rows bm-rank-list">
                        {splitPodiumAndRest(placesQuery.data.items).rest.map((item) => (
                          <PlaceRankRow
                            key={item.placeId}
                            item={item}
                            mode={placesQuery.data.mode}
                            onOpen={openPlace}
                          />
                        ))}
                      </div>
                    </>
                  ) : null}
                </>
              )}
              <p className="cap">至少 10 人回訪才上榜 · Bites 不影響排名</p>
            </>
          )}
        </>
      ) : (
        <>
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
              {friendsQuery.data.items.length === 0 ? (
                <p className="cap">本月還沒有好友上榜</p>
              ) : (
                <>
                  {splitPodiumAndRest(friendsQuery.data.items).podium.length > 0 ? (
                    <PodiumStage
                      key={`${board}-${filter}`}
                      people
                      title="本月吃遍最多店 TOP 3"
                      lead="看看誰是本月最會吃的好友"
                      compact={splitPodiumAndRest(friendsQuery.data.items).podium.length < 3}
                      totalCount={friendsQuery.data.items.length}
                      restCount={splitPodiumAndRest(friendsQuery.data.items).rest.length}
                      onScrollToRest={scrollToRest}
                    >
                      {orderPodiumSlots(splitPodiumAndRest(friendsQuery.data.items).podium).map(
                        (item) => (
                          <PeoplePodiumSlot key={item.userId} item={item} />
                        ),
                      )}
                    </PodiumStage>
                  ) : null}
                  {splitPodiumAndRest(friendsQuery.data.items).rest.length > 0 ? (
                    <>
                      <div ref={restRef} className="bm-rank-rest-head">
                        <span>{`第 4 – ${friendsQuery.data.items.length} 名`}</span>
                        <span className="bm-rank-rest-sort">依本月家數排序</span>
                      </div>
                      <div className="rows bm-rank-list">
                        {splitPodiumAndRest(friendsQuery.data.items).rest.map((item) => (
                          <PeopleRankRow key={item.userId} item={item} />
                        ))}
                      </div>
                    </>
                  ) : null}
                </>
              )}
              <p className="cap">只有好友看得到這個榜</p>
            </>
          )}
        </>
      )}
    </Page>
  );
}
