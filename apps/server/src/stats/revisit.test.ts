import {
  WEEK_MINUTES,
  addDays,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  type HoursInterval,
  type WeeklyHours,
} from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  coldStartScore,
  computePlaceStats,
  isLatePlace,
  lateWeekdays,
  rankDiners,
  rankEligible,
  rankPlaces,
  revisitLabel,
  type PlaceRankFilter,
  type PlaceStatsRow,
  type RankInput,
  type StatsVisit,
} from './revisit';

const DAY_MS = 86_400_000;
const NOW = taipeiTimeAt('2026-12-07', 12 * 60 + 8);
const TODAY = taipeiDay(NOW);

function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

interface ReferenceRow {
  placeId: string;
  visitors: number;
  returners: number;
  revisitRate: number | null;
  score: number;
  stamps7d: number;
  soloShare: number | null;
}

/** Brute-force §13 stats, independent of the implementation. */
function referenceStats(
  visits: readonly StatsVisit[],
  now: number,
  placeIds?: readonly string[],
): Map<string, ReferenceRow> {
  const today = taipeiDay(now);
  const windowStart = addDays(today, -179);
  const hotStart = addDays(today, -6);
  const inWindow = visits.filter(
    (visit) => visit.visitDay >= windowStart && visit.visitDay <= today && visit.countedAt <= now,
  );

  const placeSet = new Set<string>();
  for (const visit of inWindow) placeSet.add(visit.placeId);
  for (const placeId of placeIds ?? []) placeSet.add(placeId);

  const perPlace = new Map<string, StatsVisit[]>();
  for (const placeId of placeSet) perPlace.set(placeId, []);
  for (const visit of inWindow) perPlace.get(visit.placeId)?.push(visit);

  const raw = new Map<
    string,
    {
      visitors: Set<string>;
      daysByUser: Map<string, Set<string>>;
      stamps7d: number;
      solo: number;
    }
  >();
  let totalVisitors = 0;
  let totalReturners = 0;
  for (const [placeId, placeVisits] of perPlace) {
    const visitors = new Set<string>();
    const daysByUser = new Map<string, Set<string>>();
    let stamps7d = 0;
    let solo = 0;
    for (const visit of placeVisits) {
      visitors.add(visit.userId);
      const days = daysByUser.get(visit.userId) ?? new Set<string>();
      days.add(visit.visitDay);
      daysByUser.set(visit.userId, days);
      if (visit.visitDay >= hotStart) stamps7d += 1;
      if (visit.mealId === null) solo += 1;
    }
    let returners = 0;
    for (const days of daysByUser.values()) {
      if (days.size >= 2) returners += 1;
    }
    totalVisitors += visitors.size;
    totalReturners += returners;
    raw.set(placeId, { visitors, daysByUser, stamps7d, solo });
  }
  const p0 = totalVisitors === 0 ? 0.5 : totalReturners / totalVisitors;

  const result = new Map<string, ReferenceRow>();
  for (const [placeId, entry] of raw) {
    const visitors = entry.visitors.size;
    let returners = 0;
    for (const days of entry.daysByUser.values()) {
      if (days.size >= 2) returners += 1;
    }
    const count = perPlace.get(placeId)?.length ?? 0;
    result.set(placeId, {
      placeId,
      visitors,
      returners,
      revisitRate: visitors === 0 ? null : returners / visitors,
      score: (returners + 10 * p0) / (visitors + 10),
      stamps7d: entry.stamps7d,
      soloShare: count === 0 ? null : entry.solo / count,
    });
  }
  return result;
}

function expectStatsEqual(actual: PlaceStatsRow, expected: ReferenceRow): void {
  expect(actual.placeId).toBe(expected.placeId);
  expect(actual.visitors).toBe(expected.visitors);
  expect(actual.returners).toBe(expected.returners);
  expect(actual.stamps7d).toBe(expected.stamps7d);
  if (expected.revisitRate === null) expect(actual.revisitRate).toBeNull();
  else {
    expect(actual.revisitRate).not.toBeNull();
    expect(actual.revisitRate ?? Number.NaN).toBeCloseTo(expected.revisitRate, 12);
  }
  if (expected.soloShare === null) expect(actual.soloShare).toBeNull();
  else {
    expect(actual.soloShare).not.toBeNull();
    expect(actual.soloShare ?? Number.NaN).toBeCloseTo(expected.soloShare, 12);
  }
  expect(actual.score).toBeCloseTo(expected.score, 12);
}

function randomIntervals(rng: () => number): HoursInterval[] {
  const count = Math.floor(rng() * 7);
  const intervals: HoursInterval[] = [];
  for (let index = 0; index < count; index += 1) {
    const weekday = Math.floor(rng() * 7);
    const openMin = Math.floor(rng() * 1440);
    const closeMin = openMin + 1 + Math.floor(rng() * (2880 - openMin));
    intervals.push({ weekday, openMin, closeMin });
  }
  return intervals;
}

/** Reference open bitmap built without the hours module under test. */
function referenceBitmap(hours: readonly HoursInterval[]): Uint8Array {
  const bitmap = new Uint8Array(WEEK_MINUTES);
  for (const interval of hours) {
    for (let minute = interval.openMin; minute < interval.closeMin; minute += 1) {
      bitmap[mod(interval.weekday * 1440 + minute, WEEK_MINUTES)] = 1;
    }
  }
  return bitmap;
}

function referenceLateWeekdays(hours: WeeklyHours): number {
  if (hours === null) return 0;
  const bitmap = referenceBitmap(hours);
  let lateWeekdays = 0;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    let openMinutes = 0;
    for (let minute = 22 * 60; minute < 30 * 60; minute += 1) {
      if ((bitmap[mod(weekday * 1440 + minute, WEEK_MINUTES)] ?? 0) === 1) openMinutes += 1;
    }
    if (openMinutes >= 60) lateWeekdays += 1;
  }
  return lateWeekdays;
}

function comparePlaceIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function predicate(input: RankInput, filter: PlaceRankFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'hot':
      return input.stats.stamps7d >= 3;
    case 'solo':
      return input.stats.soloShare !== null && input.stats.soloShare >= 0.5;
    case 'under150':
      return input.priceMax !== null && input.priceMax <= 150;
    case 'late':
      return isLatePlaceReference(input.hours);
  }
}

function isLatePlaceReference(hours: WeeklyHours): boolean {
  return referenceLateWeekdays(hours) >= 3;
}

function referenceColdStart(rating: number | null, ratingCount: number | null): number {
  if (rating === null || ratingCount === null) return 0;
  return rating * Math.log10(1 + ratingCount);
}

function referenceRank(
  inputs: readonly RankInput[],
  filter: PlaceRankFilter,
): { mode: 'revisit' | 'cold'; placeIds: string[] } {
  const eligibleCount = inputs.filter((input) => input.stats.returners >= 10).length;
  if (eligibleCount < 5) {
    const rows = inputs
      .filter((input) => predicate(input, filter))
      .sort(
        (a, b) =>
          referenceColdStart(b.rating, b.ratingCount) -
            referenceColdStart(a.rating, a.ratingCount) || comparePlaceIds(a.placeId, b.placeId),
      );
    return { mode: 'cold', placeIds: rows.map((row) => row.placeId) };
  }
  const rows = inputs
    .filter((input) => input.stats.returners >= 10 && predicate(input, filter))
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

function statsRow(placeId: string, overrides: Partial<PlaceStatsRow> = {}): PlaceStatsRow {
  return {
    placeId,
    visitors: 10,
    returners: 5,
    revisitRate: 0.5,
    score: 0.5,
    stamps7d: 0,
    soloShare: 0.5,
    ...overrides,
  };
}

function makeInput(
  placeId: string,
  overrides: Partial<Omit<RankInput, 'placeId'>> = {},
): RankInput {
  return {
    placeId,
    stats: statsRow(placeId),
    priceMax: null,
    hours: null,
    rating: null,
    ratingCount: null,
    ...overrides,
  };
}

describe('revisit stats', () => {
  it('matches a brute-force reference over random visit sets', () => {
    const rng = mulberry32(0x72657669);
    for (let iteration = 0; iteration < 300; iteration += 1) {
      const visits: StatsVisit[] = [];
      const count = Math.floor(rng() * 301);
      for (let index = 0; index < count; index += 1) {
        const day = addDays(TODAY, -200 + Math.floor(rng() * 201));
        const countedAt =
          rng() < 0.1
            ? NOW + 1 + Math.floor(rng() * DAY_MS)
            : NOW - Math.floor(rng() * 220 * DAY_MS);
        visits.push({
          userId: `u${Math.floor(rng() * 40)}`,
          placeId: `p${Math.floor(rng() * 20)}`,
          visitDay: day,
          countedAt,
          mealId: rng() < 0.5 ? null : `m${Math.floor(rng() * 5)}`,
        });
      }
      const actual = computePlaceStats(visits, NOW);
      const expected = referenceStats(visits, NOW);
      expect(actual.size).toBe(expected.size);
      for (const [placeId, expectedRow] of expected) {
        const actualRow = actual.get(placeId);
        expect(actualRow).toBeDefined();
        if (actualRow === undefined) continue;
        expectStatsEqual(actualRow, expectedRow);
      }
    }
  }, 30_000);

  it('applies the 180-day and 7-day window edges exactly', () => {
    const dayIn = addDays(TODAY, -179);
    const dayOut = addDays(TODAY, -180);
    const hotIn = addDays(TODAY, -6);
    const hotOut = addDays(TODAY, -7);
    const visits: StatsVisit[] = [
      { userId: 'u1', placeId: 'in', visitDay: dayIn, countedAt: NOW - 1, mealId: null },
      { userId: 'u2', placeId: 'out', visitDay: dayOut, countedAt: NOW - 1, mealId: null },
      { userId: 'u1', placeId: 'hot', visitDay: hotIn, countedAt: NOW - 1, mealId: null },
      { userId: 'u2', placeId: 'hot', visitDay: hotOut, countedAt: NOW - 1, mealId: null },
      { userId: 'u1', placeId: 'future', visitDay: TODAY, countedAt: NOW + 1, mealId: null },
    ];
    const stats = computePlaceStats(visits, NOW);
    expect(stats.get('in')?.visitors).toBe(1);
    expect(stats.get('out')).toBeUndefined();
    expect(stats.get('future')).toBeUndefined();
    expect(stats.get('hot')?.visitors).toBe(2);
    expect(stats.get('hot')?.stamps7d).toBe(1);
  });

  it('labels only from 10 visitors and ranks only from 10 returners', () => {
    expect(revisitLabel({ visitors: 9, returners: 5 })).toBeNull();
    expect(revisitLabel({ visitors: 10, returners: 5 })).toBe('再訪 50%（10 人）');
    expect(revisitLabel({ visitors: 10, returners: 0 })).toBe('再訪 0%（10 人）');
    expect(revisitLabel({ visitors: 12, returners: 11 })).toBe('再訪 92%（12 人）');
    expect(rankEligible({ returners: 9 })).toBe(false);
    expect(rankEligible({ returners: 10 })).toBe(true);
  });

  it('uses p0 = 0.5 when there is no data', () => {
    const stats = computePlaceStats([], NOW, ['a']);
    expect(stats.size).toBe(1);
    const row = stats.get('a');
    expect(row).toBeDefined();
    if (row === undefined) return;
    expect(row.visitors).toBe(0);
    expect(row.returners).toBe(0);
    expect(row.revisitRate).toBeNull();
    expect(row.soloShare).toBeNull();
    expect(row.stamps7d).toBe(0);
    expect(row.score).toBe(0.5);
  });

  it('computes cold-start scores from ratings', () => {
    expect(coldStartScore(null, 100)).toBe(0);
    expect(coldStartScore(4.5, null)).toBe(0);
    expect(coldStartScore(null, null)).toBe(0);
    expect(coldStartScore(4.5, 0)).toBeCloseTo(0, 12);
    expect(coldStartScore(4.5, 99)).toBeCloseTo(4.5 * Math.log10(100), 12);
    expect(coldStartScore(4.5, 1999)).toBeCloseTo(4.5 * Math.log10(2000), 12);
  });

  it('counts late weekdays against a bitmap reference', () => {
    const rng = mulberry32(0x6c617465);
    expect(lateWeekdays(null)).toBe(0);
    expect(isLatePlace(null)).toBe(false);
    expect(lateWeekdays([])).toBe(0);
    for (let iteration = 0; iteration < 200; iteration += 1) {
      const hours = randomIntervals(rng);
      const expected = referenceLateWeekdays(hours);
      expect(lateWeekdays(hours)).toBe(expected);
      expect(isLatePlace(hours)).toBe(expected >= 3);
    }
  });

  it('ranks places in revisit mode at exactly 5 eligible places', () => {
    const rng = mulberry32(0x72616e6b);
    const filters: PlaceRankFilter[] = ['all', 'hot', 'solo', 'under150', 'late'];
    const inputs: RankInput[] = [];
    for (let index = 0; index < 12; index += 1) {
      const placeId = `p${index.toString().padStart(2, '0')}`;
      const eligible = index < 5;
      inputs.push(
        makeInput(placeId, {
          stats: statsRow(placeId, {
            returners: eligible ? 10 + index : index,
            visitors: 20 + index,
            score: ((index * 7) % 11) / 11,
            stamps7d: index % 5,
            soloShare: index % 3 === 0 ? null : (index % 4) / 4,
          }),
          priceMax: index % 3 === 0 ? null : 100 + index * 10,
          hours: randomIntervals(rng),
          rating: 3.6 + (index % 7) / 10,
          ratingCount: index % 4 === 0 ? null : 50 + index * 100,
        }),
      );
    }
    for (const filter of filters) {
      expect(rankPlaces(inputs, filter)).toEqual(referenceRank(inputs, filter));
      expect(rankPlaces(inputs, filter).mode).toBe('revisit');
    }
  });

  it('falls back to cold-start ranking with 4 eligible places and ignores the filter for the count', () => {
    const rng = mulberry32(0x636f6c64);
    const filters: PlaceRankFilter[] = ['all', 'hot', 'solo', 'under150', 'late'];
    const inputs: RankInput[] = [];
    for (let index = 0; index < 12; index += 1) {
      const placeId = `p${index.toString().padStart(2, '0')}`;
      const eligible = index < 4;
      inputs.push(
        makeInput(placeId, {
          stats: statsRow(placeId, {
            returners: eligible ? 10 + index : index % 10,
            visitors: 20 + index,
            score: ((index * 5) % 9) / 9,
            stamps7d: index % 4,
            soloShare: index % 2 === 0 ? 0.6 : null,
          }),
          priceMax: index % 4 === 0 ? null : 120 + index * 10,
          hours: randomIntervals(rng),
          rating: index % 3 === 0 ? null : 3.6 + (index % 6) / 5,
          ratingCount: index % 5 === 0 ? null : 500 + index * 3,
        }),
      );
    }
    for (const filter of filters) {
      const ranked = rankPlaces(inputs, filter);
      expect(ranked.mode).toBe('cold');
      expect(ranked).toEqual(referenceRank(inputs, filter));
    }
  });

  it('ranks diners across a Taipei month boundary and breaks ties by earlier stamp', () => {
    const now = taipeiTimeAt('2026-12-01', 10);
    const visits: StatsVisit[] = [
      {
        userId: 'u1',
        placeId: 'p1',
        visitDay: '2026-11-30',
        countedAt: taipeiTimeAt('2026-11-30', 23 * 60 + 30),
        mealId: null,
      },
      {
        userId: 'u1',
        placeId: 'p2',
        visitDay: '2026-12-01',
        countedAt: now,
        mealId: null,
      },
      {
        userId: 'u1',
        placeId: 'p1',
        visitDay: '2026-12-01',
        countedAt: now - 1000,
        mealId: null,
      },
      {
        userId: 'u2',
        placeId: 'p2',
        visitDay: '2026-12-01',
        countedAt: now - 5000,
        mealId: null,
      },
      {
        userId: 'u2',
        placeId: 'p3',
        visitDay: '2026-12-01',
        countedAt: now - 6000,
        mealId: null,
      },
      {
        userId: 'u4',
        placeId: 'p2',
        visitDay: '2026-12-01',
        countedAt: now - 5000,
        mealId: null,
      },
      {
        userId: 'u3',
        placeId: 'p1',
        visitDay: '2026-12-01',
        countedAt: now + 1,
        mealId: null,
      },
      {
        userId: 'u5',
        placeId: 'p1',
        visitDay: '2026-12-01',
        countedAt: now - 200,
        mealId: null,
      },
      {
        userId: 'u6',
        placeId: 'p1',
        visitDay: '2026-12-01',
        countedAt: now - 100,
        mealId: null,
      },
    ];
    expect(rankDiners(visits, ['u1', 'u2', 'u4', 'u3', 'u6', 'u5'], now)).toEqual([
      { userId: 'u2', places: 2, lastStampAt: now - 5000 },
      { userId: 'u1', places: 2, lastStampAt: now },
      { userId: 'u4', places: 1, lastStampAt: now - 5000 },
      { userId: 'u5', places: 1, lastStampAt: now - 200 },
      { userId: 'u6', places: 1, lastStampAt: now - 100 },
      { userId: 'u3', places: 0, lastStampAt: null },
    ]);
  });

  it('keeps diner place counts distinct within the month', () => {
    const now = taipeiTimeAt('2026-12-15', 12 * 60);
    const visits: StatsVisit[] = [
      {
        userId: 'u1',
        placeId: 'p1',
        visitDay: '2026-12-02',
        countedAt: now - 2 * DAY_MS,
        mealId: null,
      },
      {
        userId: 'u1',
        placeId: 'p1',
        visitDay: '2026-12-14',
        countedAt: now - DAY_MS,
        mealId: null,
      },
      {
        userId: 'u1',
        placeId: 'p2',
        visitDay: '2026-11-30',
        countedAt: now - 3 * DAY_MS,
        mealId: null,
      },
    ];
    expect(rankDiners(visits, ['u1'], now)).toEqual([
      { userId: 'u1', places: 1, lastStampAt: now - DAY_MS },
    ]);
  });

  it('treats the 60-minute late boundary exactly', () => {
    const fiftyNine = referenceLateWeekdays([
      { weekday: 0, openMin: 22 * 60, closeMin: 22 * 60 + 59 },
    ]);
    expect(fiftyNine).toBe(0);
    expect(lateWeekdays([{ weekday: 0, openMin: 22 * 60, closeMin: 22 * 60 + 59 }])).toBe(0);
    expect(lateWeekdays([{ weekday: 0, openMin: 22 * 60, closeMin: 22 * 60 + 60 }])).toBe(1);
    expect(
      lateWeekdays([
        { weekday: 0, openMin: 22 * 60, closeMin: 22 * 60 + 60 },
        { weekday: 1, openMin: 22 * 60, closeMin: 22 * 60 + 60 },
      ]),
    ).toBe(2);
  });

  it('counts a late place across past-midnight intervals', () => {
    const hours: HoursInterval[] = [
      { weekday: 0, openMin: 22 * 60, closeMin: 24 * 60 },
      { weekday: 1, openMin: 0, closeMin: 2 * 60 },
    ];
    expect(lateWeekdays(hours)).toBe(1);
    expect(lateWeekdays(hours)).toBe(referenceLateWeekdays(hours));
  });
});
