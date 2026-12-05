/**
 * Revisit rates, place scores and rankings (§13).
 *
 * The implementation lands in WP2.1; this module currently only states the
 * interface the acceptance tests are written against. Every function is pure.
 */
import type { WeeklyHours } from '@bitemap/shared';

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
  void visits;
  void now;
  void placeIds;
  throw new Error('not implemented');
}

/** 「再訪 …%（… 人）」 or null below the visitor threshold. */
export function revisitLabel(row: Pick<PlaceStatsRow, 'visitors' | 'returners'>): string | null {
  void row;
  throw new Error('not implemented');
}

/** 店家榜 eligibility: at least RANK_MIN_RETURNERS returners. */
export function rankEligible(row: Pick<PlaceStatsRow, 'returners'>): boolean {
  void row;
  throw new Error('not implemented');
}

/** Number of weekdays open for ≥ 60 minutes in [22:00, 06:00). */
export function lateWeekdays(hours: WeeklyHours): number {
  void hours;
  throw new Error('not implemented');
}

/** Late-place predicate: at least LATE_MIN_WEEKDAYS late weekdays. */
export function isLatePlace(hours: WeeklyHours): boolean {
  void hours;
  throw new Error('not implemented');
}

/** rating × log10(1 + ratingCount); 0 with either input missing. */
export function coldStartScore(rating: number | null, ratingCount: number | null): number {
  void rating;
  void ratingCount;
  throw new Error('not implemented');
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

/** Ranked place ids, with the mode that produced them. */
export function rankPlaces(
  inputs: readonly RankInput[],
  filter: PlaceRankFilter,
): { mode: 'revisit' | 'cold'; placeIds: string[] } {
  void inputs;
  void filter;
  throw new Error('not implemented');
}

/** 餐客榜 rows for the given users over the Taipei month of `now`. */
export function rankDiners(
  visits: readonly StatsVisit[],
  userIds: readonly string[],
  now: number,
): Array<{ userId: string; places: number; lastStampAt: number | null }> {
  void visits;
  void userIds;
  void now;
  throw new Error('not implemented');
}
