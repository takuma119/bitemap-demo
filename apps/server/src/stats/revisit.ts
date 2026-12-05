/**
 * Revisit rates, place scores and rankings (§13). Every function is pure.
 */
import {
  COLD_START_MIN_PLACES,
  HOT_MIN_STAMPS,
  HOT_WINDOW_DAYS,
  LATE_MIN_WEEKDAYS,
  LATE_MINUTES_AFTER_2200,
  RANK_MIN_RETURNERS,
  REVISIT_DEFAULT_P0,
  REVISIT_MIN_VISITORS,
  REVISIT_PRIOR_VISITORS,
  REVISIT_WINDOW_DAYS,
  SOLO_SHARE_MIN,
  UNDER150_PRICE_MAX_NTD,
  WEEK_MINUTES,
  addDays,
  expandWeek,
  taipeiDay,
  type WeeklyHours,
} from '@bitemap/shared';

/** One counted visit as the pure stats functions see it. */
export interface StatsVisit {
  userId: string;
  placeId: string;
  visitDay: string;
  countedAt: number;
  mealId: string | null;
}

/** Aggregated 180-day statistics for one place. */
export interface PlaceStatsRow {
  placeId: string;
  visitors: number;
  returners: number;
  revisitRate: number | null;
  score: number;
  stamps7d: number;
  soloShare: number | null;
}

/** Per-place stats over the 180-day window ending on the Taipei day of `now`. */
export function computePlaceStats(
  visits: readonly StatsVisit[],
  now: number,
  placeIds?: readonly string[],
): Map<string, PlaceStatsRow> {
  const today = taipeiDay(now);
  const windowStart = addDays(today, -(REVISIT_WINDOW_DAYS - 1));
  const hotStart = addDays(today, -(HOT_WINDOW_DAYS - 1));

  const inWindow = visits.filter(
    (visit) => visit.visitDay >= windowStart && visit.visitDay <= today && visit.countedAt <= now,
  );

  const placeSet = new Set<string>();
  for (const visit of inWindow) placeSet.add(visit.placeId);
  for (const placeId of placeIds ?? []) placeSet.add(placeId);

  interface Raw {
    visitors: Set<string>;
    daysByUser: Map<string, Set<string>>;
    count: number;
    stamps7d: number;
    solo: number;
  }
  const raw = new Map<string, Raw>();
  for (const placeId of placeSet) {
    raw.set(placeId, {
      visitors: new Set(),
      daysByUser: new Map(),
      count: 0,
      stamps7d: 0,
      solo: 0,
    });
  }

  let totalVisitors = 0;
  let totalReturners = 0;
  for (const visit of inWindow) {
    const entry = raw.get(visit.placeId);
    if (entry === undefined) continue;
    entry.visitors.add(visit.userId);
    const days = entry.daysByUser.get(visit.userId) ?? new Set<string>();
    days.add(visit.visitDay);
    entry.daysByUser.set(visit.userId, days);
    entry.count += 1;
    if (visit.visitDay >= hotStart) entry.stamps7d += 1;
    if (visit.mealId === null) entry.solo += 1;
  }

  const returnersByPlace = new Map<string, number>();
  for (const [placeId, entry] of raw) {
    let returners = 0;
    for (const days of entry.daysByUser.values()) if (days.size >= 2) returners += 1;
    returnersByPlace.set(placeId, returners);
    totalVisitors += entry.visitors.size;
    totalReturners += returners;
  }
  const p0 = totalVisitors === 0 ? REVISIT_DEFAULT_P0 : totalReturners / totalVisitors;

  const result = new Map<string, PlaceStatsRow>();
  for (const [placeId, entry] of raw) {
    const visitors = entry.visitors.size;
    const returners = returnersByPlace.get(placeId) ?? 0;
    result.set(placeId, {
      placeId,
      visitors,
      returners,
      revisitRate: visitors === 0 ? null : returners / visitors,
      score: (returners + REVISIT_PRIOR_VISITORS * p0) / (visitors + REVISIT_PRIOR_VISITORS),
      stamps7d: entry.stamps7d,
      soloShare: entry.count === 0 ? null : entry.solo / entry.count,
    });
  }
  return result;
}

/** 「再訪 …%（… 人）」 or null below the visitor threshold. */
export function revisitLabel(row: Pick<PlaceStatsRow, 'visitors' | 'returners'>): string | null {
  if (row.visitors < REVISIT_MIN_VISITORS) return null;
  const percent = Math.round((100 * row.returners) / row.visitors);
  return `再訪 ${percent}%（${row.visitors} 人）`;
}

/** 店家榜 eligibility: at least RANK_MIN_RETURNERS returners. */
export function rankEligible(row: Pick<PlaceStatsRow, 'returners'>): boolean {
  return row.returners >= RANK_MIN_RETURNERS;
}

/** Number of weekdays open for ≥ 60 minutes in [22:00, 06:00). */
export function lateWeekdays(hours: WeeklyHours): number {
  if (hours === null) return 0;
  const bitmap = expandWeek(hours);
  let late = 0;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    let openMinutes = 0;
    for (let minute = 22 * 60; minute < 30 * 60; minute += 1) {
      const index = (weekday * 1440 + minute) % WEEK_MINUTES;
      if (bitmap[index] === 1) openMinutes += 1;
    }
    if (openMinutes >= LATE_MINUTES_AFTER_2200) late += 1;
  }
  return late;
}

/** Late-place predicate: at least LATE_MIN_WEEKDAYS late weekdays. */
export function isLatePlace(hours: WeeklyHours): boolean {
  return lateWeekdays(hours) >= LATE_MIN_WEEKDAYS;
}

/** rating × log10(1 + ratingCount); 0 with either input missing. */
export function coldStartScore(rating: number | null, ratingCount: number | null): number {
  if (rating === null || ratingCount === null) return 0;
  return rating * Math.log10(1 + ratingCount);
}

export type PlaceRankFilter = 'all' | 'hot' | 'solo' | 'under150' | 'late';

/** One candidate place for 店家榜. */
export interface RankInput {
  placeId: string;
  stats: PlaceStatsRow;
  priceMax: number | null;
  hours: WeeklyHours;
  rating: number | null;
  ratingCount: number | null;
}

function matchesFilter(input: RankInput, filter: PlaceRankFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'hot':
      return input.stats.stamps7d >= HOT_MIN_STAMPS;
    case 'solo':
      return input.stats.soloShare !== null && input.stats.soloShare >= SOLO_SHARE_MIN;
    case 'under150':
      return input.priceMax !== null && input.priceMax <= UNDER150_PRICE_MAX_NTD;
    case 'late':
      return isLatePlace(input.hours);
  }
}

function comparePlaceIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Ranked place ids, with the mode that produced them. */
export function rankPlaces(
  inputs: readonly RankInput[],
  filter: PlaceRankFilter,
): { mode: 'revisit' | 'cold'; placeIds: string[] } {
  const eligibleCount = inputs.filter((input) => rankEligible(input.stats)).length;
  if (eligibleCount < COLD_START_MIN_PLACES) {
    const rows = inputs
      .filter((input) => matchesFilter(input, filter))
      .sort(
        (a, b) =>
          coldStartScore(b.rating, b.ratingCount) - coldStartScore(a.rating, a.ratingCount) ||
          comparePlaceIds(a.placeId, b.placeId),
      );
    return { mode: 'cold', placeIds: rows.map((row) => row.placeId) };
  }

  const rows = inputs
    .filter((input) => rankEligible(input.stats) && matchesFilter(input, filter))
    .sort((a, b) => {
      if (filter === 'hot') {
        const byStamps = b.stats.stamps7d - a.stats.stamps7d;
        if (byStamps !== 0) return byStamps;
      }
      const byScore = b.stats.score - a.stats.score;
      if (byScore !== 0) return byScore;
      return comparePlaceIds(a.placeId, b.placeId);
    });
  return { mode: 'revisit', placeIds: rows.map((row) => row.placeId) };
}

/** 餐客榜 rows for the given users over the Taipei month of `now`. */
export function rankDiners(
  visits: readonly StatsVisit[],
  userIds: readonly string[],
  now: number,
): Array<{ userId: string; places: number; lastStampAt: number | null }> {
  const month = taipeiDay(now).slice(0, 7);
  const wanted = new Set(userIds);
  const byUser = new Map<string, { places: Set<string>; lastStampAt: number | null }>();
  for (const userId of userIds) byUser.set(userId, { places: new Set(), lastStampAt: null });

  for (const visit of visits) {
    if (!wanted.has(visit.userId)) continue;
    if (visit.countedAt > now) continue;
    if (!visit.visitDay.startsWith(`${month}-`)) continue;
    const entry = byUser.get(visit.userId);
    if (entry === undefined) continue;
    entry.places.add(visit.placeId);
    if (entry.lastStampAt === null || visit.countedAt > entry.lastStampAt) {
      entry.lastStampAt = visit.countedAt;
    }
  }

  const rows = [...byUser.entries()].map(([userId, entry]) => ({
    userId,
    places: entry.places.size,
    lastStampAt: entry.lastStampAt,
  }));
  rows.sort((a, b) => {
    if (a.places !== b.places) return b.places - a.places;
    if (a.lastStampAt === b.lastStampAt) return comparePlaceIds(a.userId, b.userId);
    if (a.lastStampAt === null) return 1;
    if (b.lastStampAt === null) return -1;
    return a.lastStampAt - b.lastStampAt;
  });
  return rows;
}
