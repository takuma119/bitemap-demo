/** 約飯 (`screens.md` §3): invites, 可加入 and the meal lists. */
import {
  ACC_KEYS,
  CUISINES,
  HAT_KEYS,
  taipeiMinute,
  type AccKey,
  type CuisineKey,
  type HatKey,
  type MealInviteItem,
  type MealListItem,
  type MealTableSummary,
} from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Button, Creature, Icon, Page, Row, Tag, Tip, foodIconUrl } from '../../ui';
import { chatClock } from './time';

type MealSlot = 'breakfast' | 'brunch' | 'lunch' | 'afternoon_tea' | 'dinner';

const MEAL_SLOT_META: Record<
  MealSlot,
  { foodKey: string; tint: string; label: string; defaultTitle: string }
> = {
  breakfast: {
    foodKey: 'breakfast',
    tint: 'var(--t-breakfast)',
    label: '早餐',
    defaultTitle: '早餐飯局',
  },
  brunch: {
    foodKey: 'coffee',
    tint: 'var(--t-coffee)',
    label: '早午餐',
    defaultTitle: '早午餐飯局',
  },
  lunch: {
    foodKey: 'bento',
    tint: 'var(--t-bento)',
    label: '午餐',
    defaultTitle: '午餐飯局',
  },
  afternoon_tea: {
    foodKey: 'dessert',
    tint: 'var(--t-dessert)',
    label: '下午茶',
    defaultTitle: '下午茶飯局',
  },
  dinner: {
    foodKey: 'ramen',
    tint: 'var(--t-ramen)',
    label: '晚餐',
    defaultTitle: '晚餐飯局',
  },
};

function inferMealSlot(meetAt: number, title?: string): MealSlot {
  if (title) {
    if (title.includes('早午餐')) return 'brunch';
    if (title.includes('早餐')) return 'breakfast';
    if (title.includes('午餐')) return 'lunch';
    if (title.includes('下午茶')) return 'afternoon_tea';
    if (title.includes('晚餐')) return 'dinner';
  }
  const min = taipeiMinute(meetAt);
  if (min >= 5 * 60 && min < 10 * 60) return 'breakfast';
  if (min >= 10 * 60 && min < 11 * 60 + 30) return 'brunch';
  if (min >= 11 * 60 + 30 && min < 14 * 60 + 30) return 'lunch';
  if (min >= 14 * 60 + 30 && min < 17 * 60) return 'afternoon_tea';
  return 'dinner';
}

function getTableTitle(table: MealTableSummary): string | undefined {
  const trimmed = table.title.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Map-consistent cuisine match: a table with known place cuisines matches on
 * those; a table without places falls back to its title, then to the
 * breakfast slot inferred from its meet time.
 */
function tableMatchesCuisines(table: MealTableSummary, selected: readonly CuisineKey[]): boolean {
  if (selected.length === 0) return true;
  const cuisines = table.cuisines ?? [];
  if (cuisines.length > 0) return cuisines.some((key) => selected.includes(key));
  const title = getTableTitle(table) ?? '';
  const mentionsCuisine = selected.some((key) => {
    const zh = CUISINES.find((cuisine) => cuisine.key === key)?.zh;
    return zh !== undefined && title.includes(zh);
  });
  if (mentionsCuisine) return true;
  return (
    selected.includes('breakfast') &&
    inferMealSlot(table.meetAt, title.length > 0 ? title : undefined) === 'breakfast'
  );
}

/**
 * Cuisine match for my own meals: the list item only carries its title and
 * place name, so match those against the selected cuisines' labels, with
 * the same breakfast-slot fallback as nearby tables.
 */
function myMealMatchesCuisines(item: MealListItem, selected: readonly CuisineKey[]): boolean {
  if (selected.length === 0) return true;
  const placeName = item.placeName ?? '';
  const mentionsCuisine = selected.some((key) => {
    const zh = CUISINES.find((cuisine) => cuisine.key === key)?.zh;
    return zh !== undefined && (item.title.includes(zh) || placeName.includes(zh));
  });
  if (mentionsCuisine) return true;
  return selected.includes('breakfast') && inferMealSlot(item.meetAt, item.title) === 'breakfast';
}

function asHatKey(value: string | null | undefined): HatKey | null {
  return typeof value === 'string' && (HAT_KEYS as readonly string[]).includes(value)
    ? (value as HatKey)
    : null;
}

function asAccKey(value: string | null | undefined): AccKey | null {
  return typeof value === 'string' && (ACC_KEYS as readonly string[]).includes(value)
    ? (value as AccKey)
    : null;
}

interface TableSeatAvatar {
  species: MealTableSummary['host']['species'];
  colour: MealTableSummary['host']['colour'];
  hat?: string | null;
  acc?: string | null;
}

function foodZh(key: string): string {
  if (key === 'any') return '都可以';
  return CUISINES.find((cuisine) => cuisine.key === key)?.zh ?? key;
}

function mealDateTime(at: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
}

interface MealsHomeState {
  toast?: string;
}

function MealSlotTile({ slot }: { slot: MealSlot }) {
  const meta = MEAL_SLOT_META[slot];
  return (
    <span
      className="tile bm-meal-slot-tile"
      style={{ '--cat': meta.tint } as CSSProperties}
      aria-hidden="true"
    >
      <img className="fi" src={foodIconUrl(meta.foodKey)} alt="" draggable={false} />
    </span>
  );
}

function CuisineTile({ entry }: { entry: (typeof CUISINES)[number] }) {
  return (
    <span
      className="tile bm-meal-slot-tile"
      style={{ '--cat': `var(${entry.tint})` } as CSSProperties}
      aria-hidden="true"
    >
      <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
    </span>
  );
}

function HomeMealRow({ item, featured = false }: { item: MealListItem; featured?: boolean }) {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const detail = useQuery({
    ...trpc.meals.get.queryOptions({ id: item.id }),
    enabled: true,
    retry: false,
  });
  const state =
    item.state === 'choosing'
      ? '投票中'
      : item.state === 'decided'
        ? '已決定'
        : item.state === 'done'
          ? '成局'
          : item.state === 'expired'
            ? '已過期'
            : '已取消';
  const slot = inferMealSlot(item.meetAt, item.title);
  const isPublic = item.openToNearby ?? detail.data?.openToNearby ?? false;
  const members = (detail.data?.members ?? []).slice(0, 3);
  const optionCount = detail.data?.options.length ?? 0;
  const placeLabel =
    item.placeName ?? (optionCount > 0 ? `${optionCount} 家候選投票中` : '見面再決定餐廳');

  return (
    <button
      type="button"
      className={featured ? 'row bm-home-meal-card bm-mine-featured' : 'row bm-home-meal-card'}
      onClick={() => void navigate(`/meal?id=${encodeURIComponent(item.id)}`)}
    >
      {featured ? (
        <span className="bm-mine-ribbon">
          <span className="bm-mine-badge">
            <span className="bm-mine-dot" aria-hidden="true" />
            我的飯局
          </span>
          <span className="bm-mine-ribbon-side">
            {isPublic ? <span className="bm-meal-visibility">公開飯局</span> : null}
            <Tag
              variant={
                item.state === 'choosing'
                  ? 'coral'
                  : item.state === 'cancelled'
                    ? 'solid-coral'
                    : item.state === 'expired'
                      ? 'line'
                      : 'leaf'
              }
            >
              {state}
            </Tag>
          </span>
        </span>
      ) : null}
      <span className="bm-home-meal-head">
        <MealSlotTile slot={slot} />
        <span className="tx">
          <b>{item.title}</b>
          <small className="bm-home-meal-time">
            <Icon name="calendar" className="ic-s" />
            {mealDateTime(item.meetAt)}
          </small>
        </span>
        {featured ? null : (
          <span className="bm-home-meal-head-side">
            {isPublic ? <span className="bm-meal-visibility">公開飯局</span> : null}
            <Tag
              variant={
                item.state === 'choosing'
                  ? 'coral'
                  : item.state === 'cancelled'
                    ? 'solid-coral'
                    : item.state === 'expired'
                      ? 'line'
                      : 'leaf'
              }
            >
              {state}
            </Tag>
          </span>
        )}
      </span>
      <span className="bm-home-meal-meta">
        <span className="bm-home-meal-meta-row">
          <span className="bm-home-meal-meta-k">
            <Icon name="pin" className="ic-s" />
            集合地點
          </span>
          <span className="bm-home-meal-meta-v">{item.meetLabel}</span>
        </span>
        <span className="bm-home-meal-meta-row">
          <span className="bm-home-meal-meta-k">
            <Icon name="bowl" className="ic-s" />
            用餐店家
          </span>
          <span className="bm-home-meal-meta-v">{placeLabel}</span>
        </span>
      </span>
      <span className="bm-home-meal-foot">
        <span className="bm-home-meal-members" aria-label={`${item.joinedCount} 位成員`}>
          {members.length > 0 ? (
            <span className="bm-avatar-stack">
              {members.map((member) => (
                <Creature
                  key={member.ref}
                  species={member.species}
                  colour={member.colour}
                  hat={member.hat}
                  acc={member.acc}
                  size={22}
                />
              ))}
            </span>
          ) : null}
          <span>{item.joinedCount} 位成員</span>
        </span>
        <span className="bm-home-meal-cta">
          {featured ? '進入飯局' : '查看飯局'}
          <Icon name="chev" className="ic-s" />
        </span>
      </span>
    </button>
  );
}

function InviteCard({
  invite,
  pending,
  onRespond,
}: {
  invite: MealInviteItem;
  pending: boolean;
  onRespond: (action: 'accept' | 'decline') => void;
}) {
  const where = invite.placeName ?? invite.meetLabel;
  const note = invite.note === null ? null : `「${invite.note}」`;
  return (
    <div className="card st st-invite bm-meal-invite">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Creature
          species={invite.from.species}
          colour={invite.from.colour}
          hat={invite.from.hat}
          acc={invite.from.acc}
          size={40}
        />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b style={{ fontSize: 16 }}>{invite.from.name} 邀你</b>
          <small className="muted">
            {chatClock(invite.meetAt)} {where}
            {note === null ? '' : ` · ${note}`}
          </small>
        </span>
      </div>
      <div className="b2">
        <Button variant="ink" sm disabled={pending} onClick={() => onRespond('accept')}>
          好啊
        </Button>
        <Button variant="line" sm disabled={pending} onClick={() => onRespond('decline')}>
          這次不了
        </Button>
      </div>
    </div>
  );
}

function JoinableTableCard({ table, onOpen }: { table: MealTableSummary; onOpen: () => void }) {
  const explicitTitle = getTableTitle(table);
  const slot = inferMealSlot(table.meetAt, explicitTitle);
  const title = explicitTitle ?? MEAL_SLOT_META[slot].defaultTitle;
  const rawSeats: readonly TableSeatAvatar[] =
    table.seats && table.seats.length > 0 ? table.seats : [table.host];
  const seats = rawSeats.slice(0, 3);
  const spotsLeft = Math.max(0, table.capacity - table.joinedCount);
  const firstCuisine = table.cuisines?.[0];
  const cuisineEntry =
    firstCuisine === undefined ? undefined : CUISINES.find((entry) => entry.key === firstCuisine);

  return (
    <button type="button" className="row bm-home-meal-card bm-nearby-meal-card" onClick={onOpen}>
      <span className="bm-home-meal-head">
        {cuisineEntry !== undefined ? (
          <CuisineTile entry={cuisineEntry} />
        ) : (
          <MealSlotTile slot={slot} />
        )}
        <span className="tx">
          <b>{title}</b>
          <small className="bm-home-meal-time">
            <Icon name="calendar" className="ic-s" />
            {mealDateTime(table.meetAt)}
          </small>
        </span>
        <span className="bm-home-meal-head-side">
          <span className="bm-meal-visibility">公開飯局</span>
          <Tag variant={table.myStatus === 'requested' ? 'line' : 'leaf'}>
            {table.myStatus === 'requested' ? '已申請' : `剩 ${spotsLeft} 名額`}
          </Tag>
        </span>
      </span>
      <span className="bm-home-meal-meta">
        <span className="bm-home-meal-meta-row">
          <span className="bm-home-meal-meta-k">
            <Icon name="pin" className="ic-s" />
            集合地點
          </span>
          <span className="bm-home-meal-meta-v">{table.meetLabel}</span>
        </span>
        <span className="bm-home-meal-meta-row">
          <span className="bm-home-meal-meta-k">
            <Icon name="bowl" className="ic-s" />
            用餐店家
          </span>
          <span className="bm-home-meal-meta-v">{table.placeName ?? '見面再決定餐廳'}</span>
        </span>
      </span>
      <span className="bm-home-meal-foot">
        <span
          className="bm-home-meal-members"
          aria-label={`${table.joinedCount}/${table.capacity} 人`}
        >
          <span className="bm-avatar-stack">
            {seats.map((seat, idx) => (
              <Creature
                key={`${table.id}-seat-${idx}`}
                species={seat.species}
                colour={seat.colour}
                hat={asHatKey(seat.hat)}
                acc={asAccKey(seat.acc)}
                size={22}
              />
            ))}
          </span>
          <span className="bm-nearby-quota-inline">
            {table.joinedCount}/{table.capacity} 人 · {table.approvalRequired ? '需同意' : '直接加入'}
          </span>
        </span>
        <span
          className={
            table.myStatus === 'requested' ? 'bm-home-meal-cta requested' : 'bm-home-meal-cta'
          }
        >
          {table.myStatus === 'requested' ? '已申請' : '查看並加入'}
          <Icon name="chev" className="ic-s" />
        </span>
      </span>
    </button>
  );
}

function UnifiedMealFeed({
  activeItems,
  activeIsPending,
  activeIsError,
  onRetryActive,
  lat,
  lng,
  enabled,
  mySpecies,
  myColour,
}: {
  activeItems: MealListItem[];
  activeIsPending: boolean;
  activeIsError: boolean;
  onRetryActive: () => void;
  lat: number;
  lng: number;
  enabled: boolean;
  mySpecies: MealTableSummary['host']['species'];
  myColour: MealTableSummary['host']['colour'];
}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [selectedCuisines, setSelectedCuisines] = useState<CuisineKey[]>([]);
  const NEARBY_PAGE_SIZE = 5;
  const [nearbyPage, setNearbyPage] = useState(0);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  useEffect(() => {
    if (!filterSheetOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFilterSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filterSheetOpen]);
  const toggleCuisine = (key: CuisineKey) => {
    setSelectedCuisines((prev) =>
      prev.includes(key) ? prev.filter((prevKey) => prevKey !== key) : [...prev, key],
    );
    setNearbyPage(0);
  };
  const clearCuisines = () => {
    setSelectedCuisines([]);
    setNearbyPage(0);
  };
  const joinable = useQuery({
    ...trpc.meals.joinable.queryOptions({ lat, lng }),
    enabled,
    retry: false,
  });
  const openDm = useMutation(
    trpc.conversations.openDm.mutationOptions({
      onSuccess: (data) => void navigate(`/dm?id=${encodeURIComponent(data.conversationId)}`),
    }),
  );

  const tables = joinable.data?.tables ?? [];
  const intents = joinable.data?.friendIntents ?? [];
  const myMealIds = new Set(activeItems.map((item) => item.id));
  const nearbyTables = tables.filter((table) => !myMealIds.has(table.id));
  const filteredMine =
    selectedCuisines.length === 0
      ? activeItems
      : activeItems.filter((item) => myMealMatchesCuisines(item, selectedCuisines));
  const filteredTables =
    selectedCuisines.length === 0
      ? nearbyTables
      : nearbyTables.filter((table) => tableMatchesCuisines(table, selectedCuisines));
  const filteredIntents =
    selectedCuisines.length === 0
      ? intents
      : intents.filter(
          (intent) => intent.foodKey === 'any' || selectedCuisines.includes(intent.foodKey),
        );
  const totalFilteredCount = filteredMine.length + filteredTables.length + filteredIntents.length;
  const totalNearbyPages = Math.max(1, Math.ceil(filteredTables.length / NEARBY_PAGE_SIZE));
  const clampedPage = Math.min(nearbyPage, totalNearbyPages - 1);
  const visibleTables = filteredTables.slice(
    clampedPage * NEARBY_PAGE_SIZE,
    (clampedPage + 1) * NEARBY_PAGE_SIZE,
  );

  return (
    <>
      <div className="bm-mobile-filter-bar">
        <button
          type="button"
          className={selectedCuisines.length > 0 ? 'bm-filter-trigger active' : 'bm-filter-trigger'}
          aria-haspopup="dialog"
          aria-expanded={filterSheetOpen}
          onClick={() => setFilterSheetOpen(true)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <line x1="4" y1="7" x2="20" y2="7" />
            <circle cx="9" cy="7" r="2" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="15" cy="12" r="2" />
            <line x1="4" y1="17" x2="20" y2="17" />
            <circle cx="7" cy="17" r="2" />
          </svg>
          篩選
          {selectedCuisines.length > 0 ? (
            <span className="bm-filter-trigger-badge">{selectedCuisines.length}</span>
          ) : null}
        </button>
        {selectedCuisines.length > 0 ? (
          <>
            {CUISINES.filter((entry) => selectedCuisines.includes(entry.key)).map((entry) => (
              <button
                key={entry.key}
                type="button"
                className="bm-active-filter-chip"
                aria-label={`移除${entry.zh}篩選`}
                onClick={() => toggleCuisine(entry.key)}
              >
                <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
                {entry.zh}
                <Icon name="x" className="ic-s" />
              </button>
            ))}
            <button type="button" className="bm-filter-reset" onClick={clearCuisines}>
              重設
            </button>
          </>
        ) : null}
      </div>
      {filterSheetOpen ? (
        <div className="bm-filter-sheet-backdrop" onClick={() => setFilterSheetOpen(false)}>
          <div
            className="bm-filter-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="選擇料理類型"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bm-sheet-handle" aria-hidden="true" />
            <div className="bm-filter-sheet-head">
              <div className="bm-filter-sheet-title">
                <b>選擇料理類型</b>
                <small>可多選，一次看所有分類</small>
              </div>
              <button
                type="button"
                className="bm-filter-sheet-close"
                aria-label="關閉料理篩選"
                onClick={() => setFilterSheetOpen(false)}
              >
                <Icon name="x" className="ic-s" />
              </button>
            </div>
            <div className="bm-filter-sheet-grid">
              {CUISINES.map((entry) => {
                const selected = selectedCuisines.includes(entry.key);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    className={selected ? 'bm-cuisine-grid-tile selected' : 'bm-cuisine-grid-tile'}
                    aria-pressed={selected}
                    onClick={() => toggleCuisine(entry.key)}
                  >
                    {selected ? (
                      <span className="bm-cuisine-grid-check" aria-hidden="true">
                        <Icon name="check" className="ic-s" />
                      </span>
                    ) : null}
                    <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
                    <span>{entry.zh}</span>
                  </button>
                );
              })}
            </div>
            <div className="bm-filter-sheet-foot">
              <Button
                variant="line"
                disabled={selectedCuisines.length === 0}
                onClick={clearCuisines}
              >
                重設
              </Button>
              <Button variant="ink" onClick={() => setFilterSheetOpen(false)}>
                {`顯示 ${totalFilteredCount} 場飯局`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {activeIsError ? (
        <Tip>
          飯局載入失敗，請再試一次{' '}
          <button type="button" className="link" onClick={onRetryActive}>
            重試
          </button>
        </Tip>
      ) : null}
      {joinable.isError ? (
        <Tip>
          附近飯局載入失敗{' '}
          <button type="button" className="link" onClick={() => void joinable.refetch()}>
            重試
          </button>
        </Tip>
      ) : null}
      {activeIsPending && joinable.isPending ? <Tip>載入飯局中…</Tip> : null}
      {!activeIsPending &&
      !joinable.isPending &&
      !activeIsError &&
      !joinable.isError &&
      activeItems.length === 0 &&
      nearbyTables.length === 0 &&
      intents.length === 0 ? (
        <div className="card bm-meal-empty-hero">
          <Creature species={mySpecies} colour={myColour} size={58} />
          <b>目前附近還沒有飯局</b>
          <small className="muted">成為第一個開局的人，揪朋友或附近同好一起吃飯吧</small>
          <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
            <Icon name="plus" className="ic-s" />
            發起約飯
          </Button>
        </div>
      ) : null}
      {!activeIsPending &&
      !joinable.isPending &&
      !activeIsError &&
      !joinable.isError &&
      !(activeItems.length === 0 && nearbyTables.length === 0 && intents.length === 0) &&
      selectedCuisines.length > 0 &&
      filteredMine.length === 0 &&
      filteredTables.length === 0 &&
      filteredIntents.length === 0 ? (
        <div className="card bm-nearby-filter-empty">
          <span className="bm-nearby-empty-badge" aria-hidden="true">
            <img className="fi" src={foodIconUrl('open')} alt="" draggable={false} />
          </span>
          <span>沒有符合所選料理的飯局</span>
          <Button variant="line" sm onClick={clearCuisines}>
            顯示全部
          </Button>
        </div>
      ) : null}
      {filteredMine.length === 0 &&
      filteredTables.length === 0 &&
      filteredIntents.length === 0 ? null : (
        <div className="bm-unified-meal-list">
          {clampedPage === 0
            ? filteredMine.map((item) => <HomeMealRow key={item.id} item={item} featured />)
            : null}
          {visibleTables.map((table) => (
            <JoinableTableCard
              key={table.id}
              table={table}
              onOpen={() => void navigate(`/table?id=${encodeURIComponent(table.id)}`)}
            />
          ))}
          {filteredIntents.length > 0 ? (
            <div className="rows bm-meal-joinable">
              {filteredIntents.map((intent) => (
                <Row
                  key={intent.userId}
                  onClick={() => openDm.mutate({ userId: intent.userId })}
                  tile={
                    <Creature
                      species={intent.species}
                      colour={intent.colour}
                      hat={intent.hat}
                      acc={intent.acc}
                      size={44}
                    />
                  }
                  title={`${intent.name} 想吃${foodZh(intent.foodKey)} · 到 ${chatClock(intent.untilAt)}`}
                />
              ))}
            </div>
          ) : null}
          {totalNearbyPages > 1 ? (
            <div className="bm-list-pagination" role="group" aria-label="附近飯局換頁">
              <Button
                variant="line"
                sm
                disabled={clampedPage === 0}
                onClick={() => setNearbyPage(Math.max(0, clampedPage - 1))}
              >
                上一頁
              </Button>
              <span>
                第 {clampedPage + 1} / {totalNearbyPages} 頁
              </span>
              <Button
                variant="line"
                sm
                disabled={clampedPage >= totalNearbyPages - 1}
                onClick={() => setNearbyPage(Math.min(totalNearbyPages - 1, clampedPage + 1))}
              >
                下一頁
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}

export function MealsHomeScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const back = useBack('/meals-home');
  const location = useLocation();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const enabled = session.data != null && session.data.onboardingDone;
  const searchParams = new URLSearchParams(location.search);
  const requestedView = searchParams.get('view');
  const historyOnly = searchParams.get('scope') === 'history';
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const profileTown = me.data?.town
    ? { lat: me.data.town.centerLat, lng: me.data.town.centerLng }
    : null;
  const joinableOrigin = engine?.fix ?? profileTown ?? DEFAULT_MAP_CENTER;
  const [historyPageIndex, setHistoryPageIndex] = useState(0);

  useEffect(() => {
    if (requestedView === 'chat' || requestedView === 'chats' || requestedView === 'friends') {
      void navigate(`/chat-home?view=${requestedView === 'friends' ? 'friends' : 'chat'}`, {
        replace: true,
      });
    }
  }, [requestedView, navigate]);

  const invites = useQuery({
    ...trpc.meals.invitesForMe.queryOptions({}),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const respond = useMutation(
    trpc.meals.respondInvite.mutationOptions({
      onSuccess: (data, variables) => {
        void queryClient.invalidateQueries({ queryKey: trpc.meals.invitesForMe.queryKey() });
        void queryClient.invalidateQueries({ queryKey: trpc.meals.listMine.queryKey() });
        if (variables.action === 'accept') {
          void navigate(`/meal?id=${encodeURIComponent(data.mealId)}`);
        }
      },
      onError: (error) => setToast(error.message || '邀請回覆失敗，請再試一次'),
    }),
  );

  const initialToast = (location.state as MealsHomeState | null)?.toast ?? null;
  const [toast, setToast] = useState<string | null>(initialToast);
  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activeMeals = useQuery({
    ...trpc.meals.listMine.queryOptions({ scope: 'active', limit: 50 }),
    enabled: enabled && !historyOnly,
    retry: false,
  });
  const historyMeals = useInfiniteQuery(
    trpc.meals.listMine.infiniteQueryOptions(
      { scope: 'history', limit: 20 },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled: enabled && historyOnly,
        retry: false,
      },
    ),
  );
  const historyPages = historyMeals.data?.pages ?? [];
  const historyPageItems = historyPages[historyPageIndex]?.items ?? [];
  const activeItems = (activeMeals.data?.items ?? []).filter(
    (item) => item.state === 'choosing' || item.state === 'decided',
  );
  const canGoToNextHistoryPage =
    historyPageIndex < historyPages.length - 1 || historyMeals.hasNextPage === true;

  if (historyOnly) {
    return (
      <Page title="歷史飯局" tab onBack={back}>
        {historyMeals.isPending ? (
          <Tip>載入歷史飯局中…</Tip>
        ) : historyMeals.isError ? (
          <Tip>
            歷史飯局載入失敗{' '}
            <button type="button" className="link" onClick={() => void historyMeals.refetch()}>
              重試
            </button>
          </Tip>
        ) : historyPageItems.length === 0 ? (
          <div className="card bm-meal-empty">
            <span>目前沒有歷史飯局</span>
          </div>
        ) : (
          <div className="bm-home-meal-list">
            {historyPageItems.map((item) => (
              <HomeMealRow key={item.id} item={item} />
            ))}
          </div>
        )}
        {historyPages.length > 1 || historyMeals.hasNextPage ? (
          <div className="bm-list-pagination" role="group" aria-label="歷史飯局換頁">
            <Button
              variant="line"
              sm
              disabled={historyPageIndex === 0 || historyMeals.isFetchingNextPage}
              onClick={() => setHistoryPageIndex((page) => Math.max(0, page - 1))}
            >
              上一頁
            </Button>
            <span>第 {historyPageIndex + 1} 頁</span>
            <Button
              variant="line"
              sm
              disabled={!canGoToNextHistoryPage || historyMeals.isFetchingNextPage}
              onClick={() => {
                void (async () => {
                  if (historyPageIndex < historyPages.length - 1) {
                    setHistoryPageIndex((page) => page + 1);
                    return;
                  }
                  const result = await historyMeals.fetchNextPage();
                  if (result.data?.pages[historyPageIndex + 1] !== undefined) {
                    setHistoryPageIndex((page) => page + 1);
                  }
                })();
              }}
            >
              {historyMeals.isFetchingNextPage ? '載入中…' : '下一頁'}
            </Button>
          </div>
        ) : null}
      </Page>
    );
  }

  return (
    <Page header={false} tab>
      <div className="mh-top">
        <h1 className="big-t">約飯</h1>
        <div className="bm-mh-actions">
          <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
            <Icon name="plus" className="ic-s" />
            發起約飯
          </Button>
        </div>
      </div>
      <section className="bm-meals-tab">
        {invites.isPending ? <Tip>載入飯局邀請中…</Tip> : null}
        {invites.isError ? (
          <Tip>
            飯局邀請載入失敗{' '}
            <button type="button" className="link" onClick={() => void invites.refetch()}>
              重試
            </button>
          </Tip>
        ) : null}
        {(invites.data?.items ?? []).length === 0 ? null : (
          <>
            <div className="sec-t">飯局邀請</div>
            {(invites.data?.items ?? []).map((invite) => (
              <InviteCard
                key={invite.inviteId}
                invite={invite}
                pending={respond.isPending && respond.variables?.inviteId === invite.inviteId}
                onRespond={(action) => respond.mutate({ inviteId: invite.inviteId, action })}
              />
            ))}
          </>
        )}
        <UnifiedMealFeed
          activeItems={activeItems}
          activeIsPending={activeMeals.isPending}
          activeIsError={activeMeals.isError}
          onRetryActive={() => void activeMeals.refetch()}
          lat={joinableOrigin.lat}
          lng={joinableOrigin.lng}
          enabled={enabled && !historyOnly}
          mySpecies={me.data?.species ?? 'bun'}
          myColour={me.data?.colour ?? 'orig'}
        />
      </section>
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
