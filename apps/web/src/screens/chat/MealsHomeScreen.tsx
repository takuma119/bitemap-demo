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
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Button, Creature, Icon, Page, Row, Tip, foodIconUrl } from '../../ui';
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

const CUISINE_KEY_SET = new Set<string>(CUISINES.map((entry) => entry.key));

function asCuisineKey(value: string | null | undefined): CuisineKey | null {
  return typeof value === 'string' && CUISINE_KEY_SET.has(value) ? (value as CuisineKey) : null;
}

function resolveTicketFoodKey(params: {
  placeCategory?: string | null;
  cuisines?: readonly string[];
  foodKeys?: readonly string[];
  placeName?: string | null;
  title?: string;
  meetAt: number;
}): CuisineKey {
  const byPlaceCat = asCuisineKey(params.placeCategory);
  if (byPlaceCat !== null) return byPlaceCat;
  for (const c of params.cuisines ?? []) {
    const valid = asCuisineKey(c);
    if (valid !== null) return valid;
  }
  for (const fk of params.foodKeys ?? []) {
    const valid = asCuisineKey(fk);
    if (valid !== null) return valid;
  }
  const text = `${params.placeName ?? ''} ${params.title ?? ''}`;
  for (const entry of CUISINES) {
    if (text.includes(entry.zh)) return entry.key;
  }
  const slot = inferMealSlot(params.meetAt, params.title);
  return asCuisineKey(MEAL_SLOT_META[slot].foodKey) ?? CUISINES[0]!.key;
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

function mealTimeOnly(at: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
}

function mealDateOnly(at: number): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

const TAIPEI_WEEKDAYS_ZH = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

function taipeiYmd(at: number): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  let y = 0;
  let m = 1;
  let d = 1;
  for (const part of parts) {
    if (part.type === 'year') y = Number(part.value);
    if (part.type === 'month') m = Number(part.value);
    if (part.type === 'day') d = Number(part.value);
  }
  return { y, m, d };
}

function mealStubDate(at: number, nowMs?: number): { rel?: string; md: string } {
  const now = nowMs ?? (Number(import.meta.env.VITE_FIXED_NOW_MS) || Date.now());
  const md = mealDateOnly(at);
  const target = taipeiYmd(at);
  const today = taipeiYmd(now);
  const diffDays = Math.round(
    (Date.UTC(target.y, target.m - 1, target.d) - Date.UTC(today.y, today.m - 1, today.d)) /
      86_400_000,
  );
  if (diffDays === 0) return { rel: '今天', md };
  if (diffDays === 1) return { rel: '明天', md };
  const weekday = new Date(Date.UTC(target.y, target.m - 1, target.d)).getUTCDay();
  return { rel: TAIPEI_WEEKDAYS_ZH[weekday], md };
}

function TicketCheckIcon() {
  return (
    <svg
      className="bm-ticket-check-ic"
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function dateTimeLabel(at: number): string {
  const date = mealStubDate(at);
  const time = mealTimeOnly(at);
  return date.rel !== undefined ? `${date.rel} ${date.md} · ${time}` : `${date.md} · ${time}`;
}

type SlotFilter = 'all' | 'lunch' | 'afternoon' | 'dinner';

type VoucherScope = 'mine' | 'others';

function slotFilterForMeet(meetAt: number, title?: string): Exclude<SlotFilter, 'all'> | null {
  const slot = inferMealSlot(meetAt, title);
  if (slot === 'lunch') return 'lunch';
  if (slot === 'afternoon_tea') return 'afternoon';
  if (slot === 'dinner') return 'dinner';
  return null;
}

function slotDividerLabel(meetAt: number, title?: string): string {
  const slot = inferMealSlot(meetAt, title);
  if (slot === 'breakfast') return '早餐時段';
  if (slot === 'brunch') return '早午餐時段';
  if (slot === 'lunch') return '午餐時段';
  if (slot === 'afternoon_tea') return '下午茶';
  return '晚餐時段';
}

type VoucherVariant = 'host' | 'joined' | 'public' | 'history';

interface TicketAvatar {
  key: string;
  species: MealTableSummary['host']['species'];
  colour: MealTableSummary['host']['colour'];
  hat: HatKey | null;
  acc: AccKey | null;
}

interface MealVoucherCardProps {
  variant: VoucherVariant;
  foodKey: string;
  primaryTitle: string;
  placeFacts: string | null;
  dateTimeText: string;
  meetLabel: string;
  hostLine: string | null;
  avatars: TicketAvatar[];
  overflowCount: number;
  emptySeatsToShow: number;
  memberSummary: string;
  memberAriaLabel: string;
  undecided: boolean;
  pendingRequests?: number;
  stampState?: string | null;
  spotsLeft?: number;
  requested?: boolean;
  onOpen: () => void;
}

function MealVoucherCard(props: MealVoucherCardProps) {
  const {
    variant,
    foodKey,
    primaryTitle,
    placeFacts,
    dateTimeText,
    meetLabel,
    hostLine,
    avatars,
    overflowCount,
    emptySeatsToShow,
    memberSummary,
    memberAriaLabel,
    undecided,
    pendingRequests = 0,
    stampState = null,
    spotsLeft = 0,
    requested = false,
    onOpen,
  } = props;
  const ctaClass = variant === 'public' && requested ? 'bm-voucher-cta is-muted' : 'bm-voucher-cta';
  return (
    <button type="button" className={`bm-voucher is-${variant}`} onClick={onOpen}>
      <span className="bm-voucher-main">
        <span className="bm-voucher-top">
          <span className="bm-voucher-head">
            <b className={undecided ? 'bm-voucher-title is-undecided' : 'bm-voucher-title'}>
              {primaryTitle}
            </b>
            {placeFacts ? <span className="bm-voucher-facts">{placeFacts}</span> : null}
          </span>
          <span className="bm-voucher-food" aria-hidden="true">
            <img className="fi" src={foodIconUrl(foodKey)} alt="" draggable={false} />
          </span>
        </span>
        <span className="bm-voucher-meta">
          <span className="bm-voucher-datetime">
            <Icon name="calendar" className="ic-s" />
            <span>{dateTimeText}</span>
          </span>
          <span className="bm-voucher-loc">
            <Icon name="pin" className="ic-s bm-voucher-pin" />
            <span>集合地點：{meetLabel}</span>
          </span>
          {hostLine ? <span className="bm-voucher-host">{hostLine}</span> : null}
        </span>
        <span className="bm-voucher-seats" aria-label={memberAriaLabel}>
          <span className="bm-voucher-seat-row">
            {avatars.slice(0, 3).map((av) => (
              <span key={av.key} className="bm-seat-filled">
                <Creature
                  species={av.species}
                  colour={av.colour}
                  hat={av.hat ?? null}
                  acc={av.acc ?? null}
                  size={22}
                />
              </span>
            ))}
            {overflowCount > 0 ? <span className="bm-voucher-more">+{overflowCount}</span> : null}
            {emptySeatsToShow > 0
              ? Array.from({ length: emptySeatsToShow }).map((_, i) => (
                  <span key={`empty-${i}`} className="bm-seat-empty" aria-hidden="true">
                    +
                  </span>
                ))
              : null}
          </span>
          <span className="bm-voucher-count">{memberSummary}</span>
        </span>
      </span>
      <span className="bm-voucher-stub">
        {variant === 'host' && pendingRequests > 0 ? (
          <span className="bm-voucher-req-badge">{pendingRequests} 待審</span>
        ) : null}
        {variant === 'host' ? (
          <span className="bm-voucher-stamp is-host">
            <TicketCheckIcon />
            <span>主揪</span>
            {stampState ? <span>{stampState}</span> : null}
          </span>
        ) : variant === 'joined' ? (
          <span className="bm-voucher-stamp is-joined">
            <TicketCheckIcon />
            {stampState ? <span>{stampState}</span> : null}
          </span>
        ) : variant === 'public' ? (
          requested ? (
            <span className="bm-voucher-quota is-muted">已申請</span>
          ) : spotsLeft > 0 ? (
            <span className="bm-voucher-quota">
              <span className="bm-voucher-quota-dot" aria-hidden="true" />剩 {spotsLeft} 席
            </span>
          ) : (
            <span className="bm-voucher-quota is-muted">已額滿</span>
          )
        ) : (
          <span className="bm-voucher-history-status">{stampState}</span>
        )}
        <span className={ctaClass}>
          進入
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3.5 7h7M7.5 3.5L11 7l-3.5 3.5" />
          </svg>
        </span>
      </span>
    </button>
  );
}

interface MealsHomeState {
  toast?: string;
}

function HomeMealRow({ item, featured = false }: { item: MealListItem; featured?: boolean }) {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const detail = useQuery({
    ...trpc.meals.get.queryOptions({ id: item.id }),
    enabled: true,
    retry: false,
  });
  const statusLabel =
    item.state === 'choosing'
      ? '投票中'
      : item.state === 'decided'
        ? '已決定'
        : item.state === 'done'
          ? '成局'
          : item.state === 'expired'
            ? '已過期'
            : '已取消';
  const place = detail.data?.place ?? null;
  const foodKey = resolveTicketFoodKey({
    placeCategory: place?.category,
    foodKeys: detail.data?.foodKeys,
    placeName: item.placeName ?? place?.name,
    title: item.title,
    meetAt: item.meetAt,
  });
  const optionCount = detail.data?.options.length ?? 0;
  const decidedPlaceName = item.placeName ?? place?.name ?? null;
  const primaryTitle =
    decidedPlaceName ??
    (optionCount > 0 ? (item.title.trim().length > 0 ? item.title : '共同選店') : '見面再決定');
  const hostMember = detail.data?.members.find((m) => m.role === 'host') ?? null;
  const hostLabel =
    detail.data?.me.role === 'host'
      ? '我發起'
      : hostMember !== null
        ? `${hostMember.name} 發起`
        : null;
  const placeFactsParts: string[] = [];
  if (place !== null) {
    placeFactsParts.push(foodZh(place.category));
    if (place.priceMin !== null && place.priceMax !== null) {
      placeFactsParts.push(`$${place.priceMin}–${place.priceMax}`);
    } else if (place.priceMin !== null) {
      placeFactsParts.push(`$${place.priceMin}+`);
    } else if (place.priceMax !== null) {
      placeFactsParts.push(`$${place.priceMax}`);
    }
    if (place.walkMinFromMeet > 0) {
      placeFactsParts.push(`步行 ${place.walkMinFromMeet} 分`);
    }
  } else if (optionCount > 0) {
    placeFactsParts.push(`${optionCount} 家候選餐廳`);
    const cuisineKey = detail.data?.foodKeys.find((key) => key !== 'any');
    if (cuisineKey !== undefined) {
      placeFactsParts.push(foodZh(cuisineKey));
    }
  }
  const placeFacts = placeFactsParts.length > 0 ? placeFactsParts.join(' · ') : null;
  const memberList = detail.data?.members ?? [];
  const avatars: TicketAvatar[] = memberList.slice(0, 3).map((m) => ({
    key: m.ref,
    species: m.species,
    colour: m.colour,
    hat: m.hat ?? null,
    acc: m.acc ?? null,
  }));
  const overflowCount =
    detail.data?.members !== undefined && item.joinedCount > 3
      ? Math.max(0, item.joinedCount - Math.min(3, memberList.length))
      : 0;

  const myRole = detail.data?.me.role ?? item.myRole;
  const variant: VoucherVariant = featured ? (myRole === 'host' ? 'host' : 'joined') : 'history';
  const stampState =
    item.state === 'choosing'
      ? '投票中'
      : item.state === 'decided'
        ? '已決定'
        : item.state === 'done'
          ? variant === 'host'
            ? '已成局'
            : variant === 'joined'
              ? '已入座'
              : '成局'
          : statusLabel;
  return (
    <MealVoucherCard
      variant={variant}
      foodKey={foodKey}
      primaryTitle={primaryTitle}
      placeFacts={placeFacts}
      dateTimeText={dateTimeLabel(item.meetAt)}
      meetLabel={item.meetLabel}
      hostLine={hostLabel}
      avatars={avatars}
      overflowCount={overflowCount}
      emptySeatsToShow={0}
      memberSummary={`${item.joinedCount} 人`}
      memberAriaLabel={`${item.joinedCount} 位成員`}
      undecided={primaryTitle === '見面再決定'}
      pendingRequests={detail.data?.requests.length ?? 0}
      stampState={stampState}
      onOpen={() => void navigate(`/meal?id=${encodeURIComponent(item.id)}`)}
    />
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
    <div className="card st st-invite bm-meal-invite bm-invite-voucher">
      <div className="bm-invite-voucher-top">
        <Creature
          species={invite.from.species}
          colour={invite.from.colour}
          hat={invite.from.hat}
          acc={invite.from.acc}
          size={24}
        />
        <span>
          <b>{invite.from.name}</b> 遞給你一張餐券
        </span>
      </div>
      <div className="bm-invite-voucher-body">
        <span className="bm-invite-voucher-main">
          <b>{where}</b>
          <span>{dateTimeLabel(invite.meetAt)}</span>
          {note === null ? null : <span className="bm-invite-voucher-note">{note}</span>}
        </span>
        <span className="bm-invite-voucher-stub">
          <Button variant="ink" sm disabled={pending} onClick={() => onRespond('accept')}>
            收下入座
          </Button>
          <button
            type="button"
            className="bm-invite-decline"
            disabled={pending}
            onClick={() => onRespond('decline')}
          >
            這次不了
          </button>
        </span>
      </div>
    </div>
  );
}

function JoinableTableCard({ table, onOpen }: { table: MealTableSummary; onOpen: () => void }) {
  const explicitTitle = getTableTitle(table);
  const foodKey = resolveTicketFoodKey({
    cuisines: table.cuisines,
    placeName: table.placeName,
    title: explicitTitle,
    meetAt: table.meetAt,
  });
  const spotsLeft = Math.max(0, table.capacity - table.joinedCount);
  const rawSeats: readonly TableSeatAvatar[] =
    table.seats && table.seats.length > 0 ? table.seats : [table.host];
  const avatars: TicketAvatar[] = rawSeats.slice(0, 3).map((seat, idx) => ({
    key: `${table.id}-seat-${idx}`,
    species: seat.species,
    colour: seat.colour,
    hat: asHatKey(seat.hat),
    acc: asAccKey(seat.acc),
  }));
  const overflowCount = Math.max(0, table.joinedCount - Math.min(3, rawSeats.length));
  const candidateCount = table.candidatePlaceIds?.length ?? 0;
  const primaryTitle =
    table.placeName ?? (candidateCount > 0 ? (explicitTitle ?? '共同選店') : '見面再決定');
  const cuisineNames = (table.cuisines ?? []).map((key) => foodZh(key));
  const placeFacts = cuisineNames.length > 0 ? cuisineNames.join(' · ') : null;
  const requested = table.myStatus === 'requested';

  return (
    <MealVoucherCard
      variant="public"
      foodKey={foodKey}
      primaryTitle={primaryTitle}
      placeFacts={placeFacts}
      dateTimeText={dateTimeLabel(table.meetAt)}
      meetLabel={table.meetLabel}
      hostLine={`${table.host.name} 發起`}
      avatars={avatars}
      overflowCount={overflowCount}
      emptySeatsToShow={spotsLeft > 0 ? Math.min(2, spotsLeft) : 0}
      memberSummary={`${table.joinedCount}/${table.capacity} 人`}
      memberAriaLabel={`${table.joinedCount}/${table.capacity} 人`}
      undecided={primaryTitle === '見面再決定'}
      spotsLeft={spotsLeft}
      requested={requested}
      onOpen={onOpen}
    />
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
  invitesSlot,
}: {
  activeItems: MealListItem[];
  activeIsPending: boolean;
  activeIsError: boolean;
  onRetryActive: () => void;
  lat: number;
  lng: number;
  enabled: boolean;
  invitesSlot?: ReactNode;
}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const [selectedCuisines, setSelectedCuisines] = useState<CuisineKey[]>([]);
  const NEARBY_PAGE_SIZE = 5;
  const [nearbyPage, setNearbyPage] = useState(0);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<SlotFilter>('all');
  const [instantJoinOnly, setInstantJoinOnly] = useState(false);
  const [voucherScope, setVoucherScope] = useState<VoucherScope>('mine');
  const sectionRef = useRef<HTMLElement>(null);
  const selectScope = (scope: VoucherScope) => {
    setVoucherScope(scope);
    setNearbyPage(0);
  };
  const switchToOthers = useCallback(() => {
    setVoucherScope('others');
    setNearbyPage(0);
    const scroller = sectionRef.current?.closest('.pg-sc');
    if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!filterSheetOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFilterSheetOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filterSheetOpen]);

  useEffect(() => {
    if (voucherScope !== 'mine') return undefined;
    const scroller = sectionRef.current?.closest('.pg-sc') as HTMLElement | null;
    if (!scroller) return undefined;
    let startY = 0;
    let startedAtBottom = false;
    const isAtBottom = () =>
      scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 12;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY > 24 && isAtBottom()) switchToOthers();
    };
    const onTouchStart = (event: TouchEvent) => {
      startY = event.touches[0]?.clientY ?? 0;
      startedAtBottom = isAtBottom();
    };
    const onTouchEnd = (event: TouchEvent) => {
      const endY = event.changedTouches[0]?.clientY ?? startY;
      if (startedAtBottom && startY - endY > 45) switchToOthers();
    };
    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchend', onTouchEnd);
    };
  }, [voucherScope, switchToOthers]);
  const toggleCuisine = (key: CuisineKey) => {
    setSelectedCuisines((prev) =>
      prev.includes(key) ? prev.filter((prevKey) => prevKey !== key) : [...prev, key],
    );
    setNearbyPage(0);
  };
  const clearFilters = () => {
    setSelectedCuisines([]);
    setSelectedSlot('all');
    setInstantJoinOnly(false);
    setNearbyPage(0);
  };
  const selectSlot = (slot: SlotFilter) => {
    setSelectedSlot(slot);
    setNearbyPage(0);
  };
  const toggleInstantJoin = () => {
    setInstantJoinOnly((prev) => !prev);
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
  const activeFilterCount =
    selectedCuisines.length + (selectedSlot !== 'all' ? 1 : 0) + (instantJoinOnly ? 1 : 0);
  const filteredMine = activeItems.filter(
    (item) =>
      myMealMatchesCuisines(item, selectedCuisines) &&
      (selectedSlot === 'all' || slotFilterForMeet(item.meetAt, item.title) === selectedSlot),
  );
  const filteredTables = nearbyTables.filter(
    (table) =>
      tableMatchesCuisines(table, selectedCuisines) &&
      (selectedSlot === 'all' ||
        slotFilterForMeet(table.meetAt, getTableTitle(table)) === selectedSlot) &&
      (!instantJoinOnly || !table.approvalRequired),
  );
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
  const slotGroups: { label: string; tables: MealTableSummary[] }[] = [];
  for (const table of visibleTables) {
    const label = slotDividerLabel(table.meetAt, getTableTitle(table));
    const group = slotGroups.find((entry) => entry.label === label);
    if (group !== undefined) {
      group.tables.push(table);
    } else {
      slotGroups.push({ label, tables: [table] });
    }
  }
  const showSlotDividers = slotGroups.length >= 2;
  const slotChipLabel =
    selectedSlot === 'lunch' ? '午餐' : selectedSlot === 'afternoon' ? '下午茶' : '晚餐';

  return (
    <>
      <div className="mh-top">
        <div className="bm-mh-title-group">
          <h1 className="big-t">約飯</h1>
          <button
            type="button"
            className={activeFilterCount > 0 ? 'bm-filter-trigger active' : 'bm-filter-trigger'}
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
            {activeFilterCount > 0 ? (
              <span className="bm-filter-trigger-badge">{activeFilterCount}</span>
            ) : null}
          </button>
        </div>
        <div className="bm-mh-actions">
          <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
            <Icon name="plus" className="ic-s" />
            發起約飯
          </Button>
        </div>
      </div>
      <div className="bm-voucher-scope-bar" role="tablist" aria-label="餐券分類">
        <button
          type="button"
          role="tab"
          aria-selected={voucherScope === 'mine'}
          className={voucherScope === 'mine' ? 'bm-voucher-scope-btn on' : 'bm-voucher-scope-btn'}
          onClick={() => selectScope('mine')}
        >
          我的餐券
          {filteredMine.length > 0 ? (
            <span className="bm-voucher-scope-count">{filteredMine.length}</span>
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={voucherScope === 'others'}
          className={voucherScope === 'others' ? 'bm-voucher-scope-btn on' : 'bm-voucher-scope-btn'}
          onClick={() => selectScope('others')}
        >
          附近餐券
          {filteredTables.length + filteredIntents.length > 0 ? (
            <span className="bm-voucher-scope-count">
              {filteredTables.length + filteredIntents.length}
            </span>
          ) : null}
        </button>
      </div>
      {activeFilterCount > 0 ? (
        <div className="bm-active-filter-row">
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
          {selectedSlot !== 'all' ? (
            <button
              type="button"
              className="bm-active-filter-chip"
              aria-label={`移除${slotChipLabel}篩選`}
              onClick={() => selectSlot('all')}
            >
              {slotChipLabel}
              <Icon name="x" className="ic-s" />
            </button>
          ) : null}
          {instantJoinOnly ? (
            <button
              type="button"
              className="bm-active-filter-chip"
              aria-label="移除直接入座篩選"
              onClick={toggleInstantJoin}
            >
              直接入座
              <Icon name="x" className="ic-s" />
            </button>
          ) : null}
          <button type="button" className="bm-filter-reset" onClick={clearFilters}>
            重設
          </button>
        </div>
      ) : null}
      <section className="bm-meals-tab" ref={sectionRef}>
        {voucherScope !== 'others' ? invitesSlot : null}
        {filterSheetOpen
          ? createPortal(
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
                  <div className="bm-filter-sheet-body">
                    <div className="bm-filter-section-label">用餐時段</div>
                    <div className="bm-filter-pill-row">
                      {(
                        [
                          ['all', '全部'],
                          ['lunch', '午餐'],
                          ['afternoon', '下午茶'],
                          ['dinner', '晚餐'],
                        ] as [SlotFilter, string][]
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={
                            selectedSlot === value ? 'bm-filter-pill selected' : 'bm-filter-pill'
                          }
                          aria-pressed={selectedSlot === value}
                          onClick={() => selectSlot(value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="bm-filter-section-label">入座條件</div>
                    <div className="bm-filter-pill-row">
                      <button
                        type="button"
                        className={instantJoinOnly ? 'bm-filter-pill selected' : 'bm-filter-pill'}
                        aria-pressed={instantJoinOnly}
                        onClick={toggleInstantJoin}
                      >
                        直接入座（免審核）
                      </button>
                    </div>
                    <div className="bm-filter-section-label">料理類型</div>
                    <div className="bm-filter-sheet-grid">
                      {CUISINES.map((entry) => {
                        const selected = selectedCuisines.includes(entry.key);
                        return (
                          <button
                            key={entry.key}
                            type="button"
                            className={
                              selected ? 'bm-cuisine-grid-tile selected' : 'bm-cuisine-grid-tile'
                            }
                            aria-pressed={selected}
                            onClick={() => toggleCuisine(entry.key)}
                          >
                            {selected ? (
                              <span className="bm-cuisine-grid-check" aria-hidden="true">
                                <Icon name="check" className="ic-s" />
                              </span>
                            ) : null}
                            <img
                              className="fi"
                              src={foodIconUrl(entry.key)}
                              alt=""
                              draggable={false}
                            />
                            <span>{entry.zh}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="bm-filter-sheet-foot">
                    <Button
                      variant="line"
                      disabled={activeFilterCount === 0}
                      onClick={clearFilters}
                    >
                      重設
                    </Button>
                    <Button variant="ink" onClick={() => setFilterSheetOpen(false)}>
                      {`顯示 ${totalFilteredCount} 張餐券`}
                    </Button>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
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
        {voucherScope === 'mine' &&
        !activeIsPending &&
        !joinable.isPending &&
        !activeIsError &&
        !joinable.isError &&
        filteredMine.length === 0 ? (
          <div className="card bm-meal-empty-hero">
            <b>目前沒有我的餐券</b>
            <Button variant="coral" sm onClick={() => void navigate('/meal-new')}>
              <Icon name="plus" className="ic-s" />
              發起約飯
            </Button>
          </div>
        ) : null}
        {voucherScope === 'others' &&
        !activeIsPending &&
        !joinable.isPending &&
        !activeIsError &&
        !joinable.isError &&
        filteredTables.length === 0 &&
        filteredIntents.length === 0 ? (
          <div className="card bm-meal-empty-hero">
            <b>附近暫時沒有餐券</b>
          </div>
        ) : null}
        {voucherScope === 'mine' && filteredMine.length === 0 ? null : voucherScope === 'others' &&
          filteredTables.length === 0 &&
          filteredIntents.length === 0 ? null : (
          <div className="bm-unified-meal-list">
            {voucherScope === 'mine' && filteredMine.length > 0 ? (
              <>
                {filteredMine.map((item) => (
                  <HomeMealRow key={item.id} item={item} featured />
                ))}
              </>
            ) : null}
            {voucherScope === 'others' ? (
              <>
                {showSlotDividers
                  ? slotGroups.map((group) => (
                      <div key={group.label} className="bm-slot-group">
                        <div className="bm-slot-divider">{group.label}</div>
                        {group.tables.map((table) => (
                          <JoinableTableCard
                            key={table.id}
                            table={table}
                            onOpen={() =>
                              void navigate(`/table?id=${encodeURIComponent(table.id)}`)
                            }
                          />
                        ))}
                      </div>
                    ))
                  : visibleTables.map((table) => (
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
              </>
            ) : null}
            {voucherScope === 'others' && totalNearbyPages > 1 ? (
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
        {voucherScope === 'mine' ? (
          <button type="button" className="bm-scope-next-cue" onClick={switchToOthers}>
            <span>繼續往下滑查看附近餐券</span>
            <Icon name="chev" className="ic-s bm-scope-next-ic" />
          </button>
        ) : null}
      </section>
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
      <UnifiedMealFeed
        activeItems={activeItems}
        activeIsPending={activeMeals.isPending}
        activeIsError={activeMeals.isError}
        onRetryActive={() => void activeMeals.refetch()}
        lat={joinableOrigin.lat}
        lng={joinableOrigin.lng}
        enabled={enabled && !historyOnly}
        invitesSlot={
          <>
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
                <div className="sec-t">
                  飯局邀請
                  {(invites.data?.items ?? []).length > 1
                    ? ` (${(invites.data?.items ?? []).length})`
                    : ''}
                </div>
                {(invites.data?.items ?? []).length > 1 ? (
                  <div className="bm-invite-carousel">
                    {(invites.data?.items ?? []).map((invite) => (
                      <InviteCard
                        key={invite.inviteId}
                        invite={invite}
                        pending={
                          respond.isPending && respond.variables?.inviteId === invite.inviteId
                        }
                        onRespond={(action) =>
                          respond.mutate({ inviteId: invite.inviteId, action })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  (invites.data?.items ?? []).map((invite) => (
                    <InviteCard
                      key={invite.inviteId}
                      invite={invite}
                      pending={respond.isPending && respond.variables?.inviteId === invite.inviteId}
                      onRespond={(action) => respond.mutate({ inviteId: invite.inviteId, action })}
                    />
                  ))
                )}
              </>
            )}
          </>
        }
      />
      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}
