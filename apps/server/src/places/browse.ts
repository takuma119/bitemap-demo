/**
 * Shared DB helpers for the map-browse procedures (WP2.4): extras per place,
 * §15.1 social lines, place summaries and today's picks.
 */
import {
  CROWD_TAG_KEYS,
  CROWD_TAG_MIN_VOTES,
  COLD_START_MIN_PLACES,
  DAY_MS,
  REVISIT_MIN_VISITORS,
  SLOT_AFTERNOON_START_MIN,
  SLOT_BREAKFAST_START_MIN,
  SLOT_DINNER_START_MIN,
  SLOT_LATE_NIGHT_START_MIN,
  SLOT_LUNCH_START_MIN,
  TODAY_PICKS_LIMIT,
  TODAY_PICKS_WALK_NORM_MIN,
  TODAY_PICKS_WEIGHT_RATING,
  TODAY_PICKS_WEIGHT_REVISIT,
  TODAY_PICKS_WEIGHT_WALK,
  WEEK_MINUTES,
  addDays,
  expandWeek,
  formatHHMM,
  openState,
  taipeiDay,
  taipeiDayStart,
  taipeiMinute,
  taipeiWeekday,
  walkMinutes,
  type CuisineKey,
  type HoursInterval,
  type PlaceSummary,
  type WeeklyHours,
} from '@bitemap/shared';
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';

import type { DbHandle } from '../db';
import {
  blocks,
  friendships,
  intents,
  mealMembers,
  meals,
  placeHours,
  placeStats,
  placeTagVotes,
  places,
  profiles,
  users,
  visits,
} from '../db/schema';
import { demoScenarioEnabled } from '../demo/dwell';
import { coldStartScore } from '../stats/revisit';
import { matchesPlaceFilters, openRank, type TagVoteCounts } from './filters';
import { stageDemoHoursForPlace, stageDemoOpenState } from './stage-demo';

/** The columns of a place the browse API needs. */
export interface PlaceRow {
  id: string;
  townId: string | null;
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
  address: string | null;
  priceMin: number | null;
  priceMax: number | null;
  source: 'mock' | 'user' | 'admin';
  createdBy: string | null;
  rating: number | null;
  ratingCount: number | null;
  hoursCheckedAt: number | null;
  status: 'active' | 'closed' | 'hidden' | 'deleted';
  /** The creator's note; becomes the why line (§21.1). */
  why: string | null;
  createdAt: number;
}

export interface StatsRow {
  visitors: number;
  revisitRate: number;
  score: number;
  soloShare: number;
}

/** Hours, stats and tag-vote counts for one place. */
export interface PlaceExtras {
  /** `null` = unknown hours (no weekly rows). */
  hours: WeeklyHours;
  stats: StatsRow | undefined;
  tagVotes: TagVoteCounts;
}

export type ExtrasById = Map<string, PlaceExtras>;

/** The public place columns, for `select(...)` at the call sites. */
export const PLACE_COLUMNS = {
  id: places.id,
  townId: places.townId,
  name: places.name,
  category: places.category,
  lat: places.lat,
  lng: places.lng,
  address: places.address,
  priceMin: places.priceMin,
  priceMax: places.priceMax,
  source: places.source,
  createdBy: places.createdBy,
  rating: places.rating,
  ratingCount: places.ratingCount,
  hoursCheckedAt: places.hoursCheckedAt,
  status: places.status,
  why: places.why,
  createdAt: places.createdAt,
} as const;

/** Loads hours, stats and tag votes for a page's places in a few queries. */
export function loadPlaceExtras(h: DbHandle, ids: readonly string[]): ExtrasById {
  const byId: ExtrasById = new Map();
  if (ids.length === 0) return byId;

  for (const id of ids) {
    byId.set(id, { hours: null, stats: undefined, tagVotes: {} });
  }

  const hourRows = h.db
    .select({
      placeId: placeHours.placeId,
      weekday: placeHours.weekday,
      openMin: placeHours.openMin,
      closeMin: placeHours.closeMin,
    })
    .from(placeHours)
    .where(inArray(placeHours.placeId, [...ids]))
    .all();
  const hoursByPlace = new Map<string, HoursInterval[]>();
  for (const row of hourRows) {
    const list = hoursByPlace.get(row.placeId) ?? [];
    list.push({ weekday: row.weekday, openMin: row.openMin, closeMin: row.closeMin });
    hoursByPlace.set(row.placeId, list);
  }

  const statRows = h.db
    .select({
      placeId: placeStats.placeId,
      visitors: placeStats.visitors180d,
      revisitRate: placeStats.revisitRate,
      score: placeStats.score,
      soloShare: placeStats.soloShare,
    })
    .from(placeStats)
    .where(inArray(placeStats.placeId, [...ids]))
    .all();
  const statsByPlace = new Map<string, StatsRow>();
  for (const row of statRows) {
    statsByPlace.set(row.placeId, {
      visitors: row.visitors,
      revisitRate: row.revisitRate,
      score: row.score,
      soloShare: row.soloShare,
    });
  }

  const voteRows = h.db
    .select({ placeId: placeTagVotes.placeId, tagKey: placeTagVotes.tagKey })
    .from(placeTagVotes)
    .where(inArray(placeTagVotes.placeId, [...ids]))
    .all();
  const votesByPlace = new Map<string, Record<string, number>>();
  for (const row of voteRows) {
    const counts = votesByPlace.get(row.placeId) ?? {};
    counts[row.tagKey] = (counts[row.tagKey] ?? 0) + 1;
    votesByPlace.set(row.placeId, counts);
  }

  for (const [id, entry] of byId) {
    entry.hours = hoursByPlace.get(id) ?? null;
    entry.stats = statsByPlace.get(id);
    entry.tagVotes = votesByPlace.get(id) ?? {};
  }

  // Stage-demo rehearsal guard: hero shops report all-day hours so every
  // caller above (summaries, filters, map open state) sees them open.
  if (demoScenarioEnabled()) {
    const nameRows = h.db
      .select({ id: places.id, name: places.name })
      .from(places)
      .where(inArray(places.id, [...ids]))
      .all();
    for (const row of nameRows) {
      const entry = byId.get(row.id);
      if (entry !== undefined) {
        entry.hours = stageDemoHoursForPlace(row.name, entry.hours);
      }
    }
  }
  return byId;
}

/** `HH:MM`, with an end exactly at midnight shown as 24:00 (as v5 does). */
function closeLabel(minute: number): string {
  const text = formatHHMM(minute);
  return text === '00:00' ? '24:00' : text;
}

/** The place fields a caller of `summarisePlace` needs. */
export interface SummarySource {
  place: PlaceRow;
  extras: PlaceExtras;
  distanceM: number;
}

function topTagOf(
  tagVotes: TagVoteCounts,
): { key: (typeof CROWD_TAG_KEYS)[number]; votes: number } | null {
  let bestKey: (typeof CROWD_TAG_KEYS)[number] | null = null;
  let bestVotes = 0;
  for (const key of CROWD_TAG_KEYS) {
    const votes = tagVotes[key] ?? 0;
    if (votes > bestVotes) {
      bestKey = key;
      bestVotes = votes;
    }
  }
  return bestKey === null || bestVotes < CROWD_TAG_MIN_VOTES
    ? null
    : { key: bestKey, votes: bestVotes };
}

/** Builds the `PlaceSummary` wire shape for one place. */
export function summarisePlace(
  source: SummarySource,
  now: number,
  social: string | null,
): PlaceSummary {
  const { place, extras, distanceM } = source;
  const state = stageDemoOpenState(place.name, extras.hours, now);
  const open = state?.open ?? null;
  const closesAt =
    state !== null && state.open && state.closesAt !== null
      ? closeLabel(taipeiMinute(state.closesAt))
      : null;
  const opensNext =
    state !== null && !state.open && state.opensAt !== null
      ? closeLabel(taipeiMinute(state.opensAt))
      : null;
  const stats = extras.stats;
  const revisit =
    stats !== undefined && stats.visitors >= REVISIT_MIN_VISITORS
      ? { rate: stats.revisitRate, visitors: stats.visitors }
      : null;

  return {
    id: place.id,
    name: place.name,
    category: place.category,
    lat: place.lat,
    lng: place.lng,
    open,
    closesAt,
    opensNext,
    walkMin: walkMinutes(distanceM),
    distanceM,
    priceMin: place.priceMin,
    priceMax: place.priceMax,
    revisit,
    rating: place.rating,
    ratingCount: place.ratingCount,
    topTag: topTagOf(extras.tagVotes),
    social,
    score: stats?.score ?? 0,
  };
}

/** The §15.1 order bucket for one place at `now`. */
export function placeOpenRank(extras: PlaceExtras, now: number): number {
  return openRank(openState(extras.hours, now));
}

/** A place the filters run over, plus its loaded extras. */
export function filterableOf(place: PlaceRow, extras: PlaceExtras) {
  return {
    category: place.category,
    priceMax: place.priceMax,
    hours: extras.hours,
    soloShare: extras.stats?.soloShare ?? null,
    tagVotes: extras.tagVotes,
  };
}

/** Uses the shared predicate with the place's loaded data. */
export function placeMatches(
  place: PlaceRow,
  extras: PlaceExtras,
  filters: Parameters<typeof matchesPlaceFilters>[1],
  now: number,
  distanceM: number,
): boolean {
  return matchesPlaceFilters(filterableOf(place, extras), filters, now, distanceM);
}

// ---------------------------------------------------------------------------
// Social lines
// ---------------------------------------------------------------------------

/** Everything the social line needs about the viewer and their relations. */
export interface ViewerSocial {
  viewerId: string;
  friendIds: Set<string>;
  friendNames: Map<string, string>;
  blockedIds: Set<string>;
  mockVisible: boolean;
}

/** Loads the viewer's friends, their names, blocks and 示範資料 switch. */
export function loadViewerSocial(h: DbHandle, viewerId: string): ViewerSocial {
  const profile = h.db
    .select({ mockVisible: profiles.mockVisible })
    .from(profiles)
    .where(eq(profiles.userId, viewerId))
    .get();
  const mockVisible = profile?.mockVisible ?? true;

  const friendshipRows = h.db
    .select({ low: friendships.userLow, high: friendships.userHigh })
    .from(friendships)
    .where(or(eq(friendships.userLow, viewerId), eq(friendships.userHigh, viewerId)))
    .all();
  const blockRows = h.db
    .select({ blocker: blocks.blockerId, blocked: blocks.blockedId })
    .from(blocks)
    .where(or(eq(blocks.blockerId, viewerId), eq(blocks.blockedId, viewerId)))
    .all();
  const blockedIds = new Set(
    blockRows.map((row) => (row.blocker === viewerId ? row.blocked : row.blocker)),
  );

  let friendIds = friendshipRows.map((row) => (row.low === viewerId ? row.high : row.low));
  friendIds = friendIds.filter((id) => !blockedIds.has(id));
  if (!mockVisible && friendIds.length > 0) {
    const mockRows = h.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, friendIds), eq(users.isMock, true)))
      .all();
    const mockIds = new Set(mockRows.map((row) => row.id));
    friendIds = friendIds.filter((id) => !mockIds.has(id));
  }

  const friendNames = new Map<string, string>();
  if (friendIds.length > 0) {
    const nameRows = h.db
      .select({ userId: profiles.userId, displayName: profiles.displayName })
      .from(profiles)
      .where(inArray(profiles.userId, friendIds))
      .all();
    for (const row of nameRows) friendNames.set(row.userId, row.displayName);
  }

  return {
    viewerId,
    friendIds: new Set(friendIds),
    friendNames,
    blockedIds,
    mockVisible,
  };
}

/** One place's social parts before joining. */
interface SocialParts {
  friendName: string | null;
  count: number | null;
  countKind: 'meal' | 'intent' | null;
  mealMinute: number | null;
}

function emptyParts(): SocialParts {
  return { friendName: null, count: null, countKind: null, mealMinute: null };
}

function joinParts(parts: SocialParts): string | null {
  const list: string[] = [];
  if (parts.friendName !== null) list.push(`${parts.friendName} 上週來過`);
  if (parts.count !== null && parts.countKind === 'meal' && parts.mealMinute !== null) {
    list.push(`${parts.count} 人想約飯 ${formatHHMM(parts.mealMinute)}`);
  } else if (parts.count !== null && parts.countKind === 'intent') {
    list.push(`附近 ${parts.count} 人想約飯`);
  }
  return list.length === 0 ? null : list.join(' · ');
}

/** The place fields the social query needs. */
export interface SocialPlace {
  id: string;
  category: CuisineKey;
  townId: string | null;
}

/**
 * Computes each place's social line with a handful of set-based queries.
 * Anonymous viewers (`social === null`) get no lines.
 */
export function loadSocialLines(
  h: DbHandle,
  social: ViewerSocial | null,
  socialPlaces: readonly SocialPlace[],
  now: number,
): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (const place of socialPlaces) result.set(place.id, null);
  if (social === null || socialPlaces.length === 0) return result;

  const ids = socialPlaces.map((place) => place.id);
  const partsById = new Map<string, SocialParts>();
  for (const place of socialPlaces) partsById.set(place.id, emptyParts());

  const today = taipeiDay(now);
  const weekStart = addDays(today, -6);
  const dayEnd = taipeiDayStart(now) + DAY_MS;
  const friendIds = [...social.friendIds];

  // 「{friend} 上週來過」: the latest counted visit by an eligible friend.
  if (friendIds.length > 0) {
    const visitRows = h.db
      .select({
        placeId: visits.placeId,
        userId: visits.userId,
        countedAt: visits.countedAt,
        visitDay: visits.visitDay,
      })
      .from(visits)
      .where(
        and(
          inArray(visits.placeId, ids),
          inArray(visits.userId, friendIds),
          eq(visits.status, 'counted'),
          isNotNull(visits.countedAt),
          gte(visits.visitDay, weekStart),
          lte(visits.visitDay, today),
          lte(visits.countedAt, now),
        ),
      )
      .all();
    const latest = new Map<string, { userId: string; countedAt: number }>();
    for (const row of visitRows) {
      if (row.countedAt === null) continue;
      const current = latest.get(row.placeId);
      if (
        current === undefined ||
        row.countedAt > current.countedAt ||
        (row.countedAt === current.countedAt && row.userId < current.userId)
      ) {
        latest.set(row.placeId, { userId: row.userId, countedAt: row.countedAt });
      }
    }
    for (const [placeId, entry] of latest) {
      const parts = partsById.get(placeId);
      if (parts === undefined) continue;
      parts.friendName = social.friendNames.get(entry.userId) ?? null;
    }
  }

  // Visible meals today: hosted by a friend, joined by me, or an open table.
  const mealRows = h.db
    .select({
      id: meals.id,
      placeId: meals.placeId,
      hostUserId: meals.hostUserId,
      meetAt: meals.meetAt,
      openToNearby: meals.openToNearby,
      state: meals.state,
      isMock: meals.isMock,
    })
    .from(meals)
    .where(
      and(
        inArray(meals.placeId, ids),
        gte(meals.meetAt, now),
        lte(meals.meetAt, dayEnd),
        inArray(meals.state, ['choosing', 'decided']),
        isNotNull(meals.placeId),
      ),
    )
    .all();

  if (mealRows.length > 0) {
    const mealIds = mealRows.map((row) => row.id);
    const hostIds = [...new Set(mealRows.map((row) => row.hostUserId))];
    const mockHosts = new Set<string>();
    if (!social.mockVisible) {
      const mockRows = h.db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, hostIds), eq(users.isMock, true)))
        .all();
      for (const row of mockRows) mockHosts.add(row.id);
    }
    const memberRows = h.db
      .select({
        mealId: mealMembers.mealId,
        userId: mealMembers.userId,
        status: mealMembers.status,
      })
      .from(mealMembers)
      .where(inArray(mealMembers.mealId, mealIds))
      .all();
    const joinedByMeal = new Map<string, number>();
    const myMeals = new Set<string>();
    for (const row of memberRows) {
      if (row.status !== 'joined') continue;
      joinedByMeal.set(row.mealId, (joinedByMeal.get(row.mealId) ?? 0) + 1);
      if (row.userId === social.viewerId) myMeals.add(row.mealId);
    }

    const earliest = new Map<string, { meetAt: number; id: string; joined: number }>();
    for (const row of mealRows) {
      if (row.placeId === null) continue;
      if (social.blockedIds.has(row.hostUserId)) continue;
      if (mockHosts.has(row.hostUserId)) continue;
      // Starter-pack and other `is_mock` meals can be hosted by a real user.
      if (!social.mockVisible && row.isMock) continue;
      const visible =
        row.openToNearby || social.friendIds.has(row.hostUserId) || myMeals.has(row.id);
      if (!visible) continue;
      const current = earliest.get(row.placeId);
      if (
        current === undefined ||
        row.meetAt < current.meetAt ||
        (row.meetAt === current.meetAt && row.id < current.id)
      ) {
        earliest.set(row.placeId, {
          meetAt: row.meetAt,
          id: row.id,
          joined: joinedByMeal.get(row.id) ?? 0,
        });
      }
    }
    for (const [placeId, entry] of earliest) {
      const parts = partsById.get(placeId);
      if (parts === undefined) continue;
      parts.count = entry.joined;
      parts.countKind = 'meal';
      parts.mealMinute = taipeiMinute(entry.meetAt);
    }
  }

  // Fallback: active intents in the place's town for its cuisine.
  const categories = [...new Set(socialPlaces.map((place) => place.category))];
  const townByCategory = new Map<string, Set<string>>();
  for (const place of socialPlaces) {
    if (place.townId === null) continue;
    const key = place.category;
    const set = townByCategory.get(key) ?? new Set<string>();
    set.add(place.townId);
    townByCategory.set(key, set);
  }
  if (categories.length > 0) {
    const intentRows = h.db
      .select({
        userId: intents.userId,
        foodKey: intents.foodKey,
        audience: intents.audience,
        townId: profiles.townId,
        isMock: users.isMock,
      })
      .from(intents)
      .innerJoin(profiles, eq(profiles.userId, intents.userId))
      .innerJoin(users, eq(users.id, intents.userId))
      .where(
        and(
          isNull(intents.endedAt),
          gt(intents.untilAt, now),
          inArray(intents.foodKey, categories),
        ),
      )
      .all();
    const counts = new Map<string, Set<string>>();
    for (const row of intentRows) {
      if (row.userId === social.viewerId) continue;
      if (social.blockedIds.has(row.userId)) continue;
      if (!social.mockVisible && row.isMock) continue;
      if (row.townId === null) continue;
      const towns = townByCategory.get(row.foodKey);
      if (towns === undefined || !towns.has(row.townId)) continue;
      const allowedAudience = row.audience === 'nearby' || social.friendIds.has(row.userId);
      if (!allowedAudience) continue;
      const key = `${row.townId}|${row.foodKey}`;
      const set = counts.get(key) ?? new Set<string>();
      set.add(row.userId);
      counts.set(key, set);
    }
    for (const place of socialPlaces) {
      const parts = partsById.get(place.id);
      if (parts === undefined || parts.count !== null) continue;
      if (place.townId === null) continue;
      const n = counts.get(`${place.townId}|${place.category}`)?.size ?? 0;
      if (n >= 1) {
        parts.count = n;
        parts.countKind = 'intent';
      }
    }
  }

  for (const [placeId, parts] of partsById) result.set(placeId, joinParts(parts));
  return result;
}

// ---------------------------------------------------------------------------
// Today's picks
// ---------------------------------------------------------------------------

export type PicksSlot = 'breakfast' | 'lunch' | 'afternoon' | 'dinner' | 'late';

export interface SlotInfo {
  slot: PicksSlot;
  slotZh: string;
  /** The slot's end as a minute offset from today's midnight (may exceed 1440). */
  endMin: number;
}

const SLOT_LABELS: Record<PicksSlot, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  afternoon: '下午',
  dinner: '晚餐',
  late: '宵夜',
};

/** The §15 slot containing a Taipei minute. */
export function slotForMinute(minute: number): SlotInfo {
  if (minute >= SLOT_BREAKFAST_START_MIN && minute < SLOT_LUNCH_START_MIN) {
    return { slot: 'breakfast', slotZh: SLOT_LABELS.breakfast, endMin: SLOT_LUNCH_START_MIN };
  }
  if (minute >= SLOT_LUNCH_START_MIN && minute < SLOT_AFTERNOON_START_MIN) {
    return { slot: 'lunch', slotZh: SLOT_LABELS.lunch, endMin: SLOT_AFTERNOON_START_MIN };
  }
  if (minute >= SLOT_AFTERNOON_START_MIN && minute < SLOT_DINNER_START_MIN) {
    return { slot: 'afternoon', slotZh: SLOT_LABELS.afternoon, endMin: SLOT_DINNER_START_MIN };
  }
  if (minute >= SLOT_DINNER_START_MIN && minute < SLOT_LATE_NIGHT_START_MIN) {
    return { slot: 'dinner', slotZh: SLOT_LABELS.dinner, endMin: SLOT_LATE_NIGHT_START_MIN };
  }
  return {
    slot: 'late',
    slotZh: SLOT_LABELS.late,
    endMin:
      minute >= SLOT_LATE_NIGHT_START_MIN
        ? 24 * 60 + SLOT_BREAKFAST_START_MIN
        : SLOT_BREAKFAST_START_MIN,
  };
}

/** True when the hours cover any minute of `[fromMin, toMin)` today. */
export function openInMinuteRange(
  hours: WeeklyHours,
  now: number,
  fromMin: number,
  toMin: number,
): boolean {
  if (hours === null) return false;
  const bitmap = expandWeek(hours);
  const base = taipeiWeekday(now) * 1440 + fromMin;
  const span = toMin - fromMin;
  for (let offset = 0; offset < span; offset += 1) {
    if (bitmap[(base + offset) % WEEK_MINUTES] === 1) return true;
  }
  return false;
}

/** §15 ranks candidates and returns at most `TODAY_PICKS_LIMIT` distinct cuisines. */
export interface PickCandidate {
  source: SummarySource;
  rating: number | null;
  ratingCount: number | null;
}

export function rankPickCandidates(candidates: readonly PickCandidate[]): {
  picked: Array<{ candidate: PickCandidate; score: number }>;
  cold: boolean;
} {
  const eligibleCount = candidates.length;
  const cold = eligibleCount < COLD_START_MIN_PLACES;
  const maxCold =
    cold && candidates.length > 0
      ? Math.max(
          ...candidates.map((candidate) => coldStartScore(candidate.rating, candidate.ratingCount)),
        )
      : 0;

  const ranked = candidates.map((candidate) => {
    const distance = candidate.source.distanceM;
    const stats = candidate.source.extras.stats;
    const revisit = cold
      ? maxCold > 0
        ? coldStartScore(candidate.rating, candidate.ratingCount) / maxCold
        : 0
      : (stats?.score ?? 0);
    const rating = candidate.rating === null ? 0 : candidate.rating / 5;
    const walk = Math.min(1, walkMinutes(distance) / TODAY_PICKS_WALK_NORM_MIN);
    const score =
      revisit * TODAY_PICKS_WEIGHT_REVISIT +
      rating * TODAY_PICKS_WEIGHT_RATING -
      walk * TODAY_PICKS_WEIGHT_WALK;
    return { candidate, score, id: candidate.source.place.id };
  });
  ranked.sort((a, b) => (a.score === b.score ? (a.id < b.id ? -1 : 1) : b.score - a.score));

  const picked: Array<{ candidate: PickCandidate; score: number }> = [];
  const cuisines = new Set<CuisineKey>();
  for (const entry of ranked) {
    if (cuisines.has(entry.candidate.source.place.category)) continue;
    cuisines.add(entry.candidate.source.place.category);
    picked.push(entry);
    if (picked.length >= TODAY_PICKS_LIMIT) break;
  }
  return { picked, cold };
}

/** The §15 hint for one picked place. */
export function pickHint(
  h: DbHandle,
  social: ViewerSocial | null,
  place: PickCandidate,
  now: number,
): string {
  const dayEnd = taipeiDayStart(now) + DAY_MS;
  const meal = h.db
    .select({
      meetAt: meals.meetAt,
      hostUserId: meals.hostUserId,
      openToNearby: meals.openToNearby,
      isMock: meals.isMock,
      id: meals.id,
    })
    .from(meals)
    .where(
      and(
        eq(meals.placeId, place.source.place.id),
        gte(meals.meetAt, now),
        lte(meals.meetAt, dayEnd),
        inArray(meals.state, ['choosing', 'decided']),
      ),
    )
    .orderBy(asc(meals.meetAt), asc(meals.id))
    .all();
  if (meal.length > 0) {
    const hostIds = [...new Set(meal.map((row) => row.hostUserId))];
    const mockHosts = new Set<string>();
    if (social !== null && !social.mockVisible) {
      const mockRows = h.db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, hostIds), eq(users.isMock, true)))
        .all();
      for (const row of mockRows) mockHosts.add(row.id);
    }
    const mealIds = meal.map((row) => row.id);
    const myMeals = new Set<string>();
    if (social !== null) {
      const mine = h.db
        .select({ mealId: mealMembers.mealId })
        .from(mealMembers)
        .where(
          and(
            inArray(mealMembers.mealId, mealIds),
            eq(mealMembers.userId, social.viewerId),
            eq(mealMembers.status, 'joined'),
          ),
        )
        .all();
      for (const row of mine) myMeals.add(row.mealId);
    }
    for (const row of meal) {
      if (mockHosts.has(row.hostUserId)) continue;
      if (social !== null && !social.mockVisible && row.isMock) continue;
      if (social !== null && social.blockedIds.has(row.hostUserId)) continue;
      const visible =
        row.openToNearby ||
        (social !== null && (social.friendIds.has(row.hostUserId) || myMeals.has(row.id)));
      if (visible) return formatHHMM(taipeiMinute(row.meetAt));
    }
  }

  if (openInMinuteRange(place.source.extras.hours, now, 21 * 60, 24 * 60)) return '今晚';
  return '今天';
}

/** Taipei whole days between a past instant and `now`. */
export function taipeiDaysBetween(from: number, now: number): number {
  return Math.max(0, Math.round((taipeiDayStart(now) - taipeiDayStart(from)) / DAY_MS));
}

/** The `/media/` URL for a stored photo path. */
export function photoUrl(path: string): string {
  return `/media/${path}`;
}
