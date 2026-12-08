import {
  COLD_START_MIN_PLACES,
  DWELL_MS,
  RANK_MIN_RETURNERS,
  RANK_PLACES_LIMIT,
  REVISIT_MIN_VISITORS,
  addDays,
  fixedClock,
  taipeiDay,
  taipeiTimeAt,
  type Clock,
  type WeeklyHours,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { createUserWithProfile } from '../../db/test-fixtures';
import { createRuntimeIds } from '../../ids';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { recomputeTownStats } from '../../stats/job';
import {
  computePlaceStats,
  rankDiners,
  rankPlaces,
  type PlaceRankFilter,
  type RankInput,
  type StatsVisit,
} from '../../stats/revisit';
import type { Context } from '../context';
import { appRouter } from '../root';

const BASE_NOW = Date.parse('2026-12-07T12:00:00+08:00');
const FILTERS: readonly PlaceRankFilter[] = ['all', 'hot', 'solo', 'under150', 'late'];

function makeCaller(h: DbHandle, clock: Clock, userId: string | null, mockWorld = true) {
  const hub = new EventHub({ clock });
  const ctx: Context = {
    h,
    hub,
    presence: new PresenceStore({ clock }),
    clock,
    userId,
    guest: null,
    ip: '127.0.0.1',
    mockWorld,
    req: {} as Context['req'],
    res: {} as Context['res'],
  };
  return appRouter.createCaller(ctx);
}

function loadRankInputs(h: DbHandle, townId: string): RankInput[] {
  const placeRows = h.sqlite
    .prepare(
      `SELECT p.id, p.price_max, p.rating, p.rating_count,
              ps.visitors_180d, ps.returners_180d, ps.revisit_rate,
              ps.score, ps.stamps_7d, ps.solo_share
         FROM places p
         JOIN place_stats ps ON ps.place_id = p.id
        WHERE p.town_id = ? AND p.status = 'active'`,
    )
    .all(townId) as Array<{
    id: string;
    price_max: number | null;
    rating: number | null;
    rating_count: number | null;
    visitors_180d: number;
    returners_180d: number;
    revisit_rate: number;
    score: number;
    stamps_7d: number;
    solo_share: number;
  }>;

  const hoursRows = h.sqlite
    .prepare(
      `SELECT ph.place_id, ph.weekday, ph.open_min, ph.close_min
         FROM place_hours ph
         JOIN places p ON p.id = ph.place_id
        WHERE p.town_id = ? AND p.status = 'active'`,
    )
    .all(townId) as Array<{
    place_id: string;
    weekday: number;
    open_min: number;
    close_min: number;
  }>;

  const hoursByPlace = new Map<
    string,
    Array<{ weekday: number; openMin: number; closeMin: number }>
  >();
  for (const row of hoursRows) {
    const list = hoursByPlace.get(row.place_id) ?? [];
    list.push({ weekday: row.weekday, openMin: row.open_min, closeMin: row.close_min });
    hoursByPlace.set(row.place_id, list);
  }

  return placeRows.map((p) => {
    const hoursList = hoursByPlace.get(p.id);
    const hours: WeeklyHours = hoursList !== undefined && hoursList.length > 0 ? hoursList : null;
    return {
      placeId: p.id,
      priceMax: p.price_max,
      rating: p.rating,
      ratingCount: p.rating_count,
      hours,
      stats: {
        placeId: p.id,
        visitors: p.visitors_180d,
        returners: p.returners_180d,
        revisitRate: p.visitors_180d === 0 ? null : p.revisit_rate,
        score: p.score,
        stamps7d: p.stamps_7d,
        soloShare: p.visitors_180d === 0 ? null : p.solo_share,
      },
    };
  });
}

function insertVisit(
  h: DbHandle,
  opts: {
    id: string;
    userId: string;
    placeId: string;
    countedAt: number;
    isMock?: boolean;
  },
): void {
  const arrivedAt = opts.countedAt - DWELL_MS;
  h.sqlite
    .prepare(
      `INSERT INTO visits (
        id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
        status, method, meal_id, comment_hidden, spoofed, is_mock, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'counted', 'auto', NULL, 0, 0, ?, ?)`,
    )
    .run(
      opts.id,
      opts.userId,
      opts.placeId,
      taipeiDay(arrivedAt),
      arrivedAt,
      arrivedAt,
      opts.countedAt,
      opts.isMock ? 1 : 0,
      opts.countedAt,
    );
}

function addFriendship(h: DbHandle, a: string, b: string, now: number): void {
  const [low, high] = a < b ? [a, b] : [b, a];
  h.sqlite
    .prepare(
      `INSERT INTO friendships (user_low, user_high, source, created_at)
       VALUES (?, ?, 'request', ?)`,
    )
    .run(low, high, now);
}

describe('rank tRPC router (WP5.7)', () => {
  const handles: DbHandle[] = [];

  afterAll(() => {
    for (const h of handles) h.close();
  });

  it('rank.places matches rankPlaces oracle across all filters, works publicly, and 404s unknown town', async () => {
    const h = createTestDb();
    handles.push(h);
    seedBase(h);
    seedMock(h, { now: BASE_NOW, seed: MOCK_SEED });
    const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };

    const caller = makeCaller(h, fixedClock(BASE_NOW), null, true);
    const inputs = loadRankInputs(h, town.id);

    for (const filter of FILTERS) {
      const expected = rankPlaces(inputs, filter);
      const got = await caller.rank.places({ townId: town.id, filter });

      expect(got.mode).toBe(expected.mode);
      expect(got.items.length).toBeLessThanOrEqual(RANK_PLACES_LIMIT);
      expect(got.items.map((item) => item.placeId)).toEqual(
        expected.placeIds.slice(0, RANK_PLACES_LIMIT),
      );
      expect(got.items.map((item) => item.rank)).toEqual(got.items.map((_, index) => index + 1));
      for (const item of got.items) {
        if (item.visitors < REVISIT_MIN_VISITORS) {
          expect(item.revisitRate).toBeNull();
        } else {
          expect(item.revisitRate).not.toBeNull();
        }
      }
    }

    const unknownTownId = createRuntimeIds(fixedClock(BASE_NOW)).next();
    await expect(
      caller.rank.places({ townId: unknownTownId, filter: 'hot' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' } satisfies Partial<TRPCError>);
  });

  it('cold-start switch: 4 eligible -> cold; 9 returners does not count; 5th eligible -> revisit', async () => {
    const h = createTestDb();
    handles.push(h);
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const townId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO towns (
          id, slug, name, short, district_label, center_lat, center_lng, radius_m, created_at
        ) VALUES (?, 'cold-town', '冷啟動區', '冷啟動', '桃園市冷啟動區', 24.957, 121.24, 1500, ?)`,
      )
      .run(townId, BASE_NOW);

    // Create 12 users to produce returners.
    const userIds: string[] = [];
    for (let i = 0; i < RANK_MIN_RETURNERS + 2; i += 1) {
      const uid = ids.next();
      createUserWithProfile(h.sqlite, {
        id: uid,
        phone_e164: `+8869222200${String(i).padStart(2, '0')}`,
      });
      userIds.push(uid);
    }

    // Create 5 places with distinct ratings so cold-start order is unambiguous.
    const placeIds: string[] = [];
    const ratings = [
      { rating: 4.9, count: 200 },
      { rating: 4.5, count: 100 },
      { rating: 4.2, count: 50 },
      { rating: 3.8, count: 20 },
      { rating: 3.2, count: 10 },
    ];
    for (let i = 0; i < COLD_START_MIN_PLACES; i += 1) {
      const pid = ids.next();
      const r = ratings[i]!;
      h.sqlite
        .prepare(
          `INSERT INTO places (
            id, town_id, name, category, lat, lng, rating, rating_count, rating_source,
            source, hours_source, status, search_name, search_initials, is_mock,
            updated_at, created_at
          ) VALUES (?, ?, ?, 'ramen', 24.957, 121.24, ?, ?, 'mock', 'user', 'none', 'active',
            ?, '', 0, ?, ?)`,
        )
        .run(
          pid,
          townId,
          `冷啟動店${i + 1}`,
          r.rating,
          r.count,
          `冷啟動店${i + 1}`,
          BASE_NOW,
          BASE_NOW,
        );
      placeIds.push(pid);
    }

    // Give places 0..3 exactly RANK_MIN_RETURNERS (10) returners each, and place 4 only 9 returners.
    const day1 = taipeiTimeAt(addDays(taipeiDay(BASE_NOW), -3), 12 * 60);
    const day2 = taipeiTimeAt(addDays(taipeiDay(BASE_NOW), -2), 12 * 60);
    for (let p = 0; p < 4; p += 1) {
      for (let u = 0; u < RANK_MIN_RETURNERS; u += 1) {
        insertVisit(h, {
          id: ids.next(),
          userId: userIds[u]!,
          placeId: placeIds[p]!,
          countedAt: day1,
        });
        insertVisit(h, {
          id: ids.next(),
          userId: userIds[u]!,
          placeId: placeIds[p]!,
          countedAt: day2,
        });
      }
    }
    for (let u = 0; u < RANK_MIN_RETURNERS - 1; u += 1) {
      insertVisit(h, {
        id: ids.next(),
        userId: userIds[u]!,
        placeId: placeIds[4]!,
        countedAt: day1,
      });
      insertVisit(h, {
        id: ids.next(),
        userId: userIds[u]!,
        placeId: placeIds[4]!,
        countedAt: day2,
      });
    }

    recomputeTownStats(h, townId, BASE_NOW, { includeMock: true });
    const caller = makeCaller(h, fixedClock(BASE_NOW), null, true);

    const coldRes = await caller.rank.places({ townId, filter: 'all' });
    const coldOracle = rankPlaces(loadRankInputs(h, townId), 'all');
    expect(coldOracle.mode).toBe('cold');
    expect(coldRes.mode).toBe('cold');
    expect(coldRes.items.map((x) => x.placeId)).toEqual(coldOracle.placeIds);

    // Add the 10th returner to place 4 -> now 5 eligible places -> switches to revisit mode.
    const tenthUser = userIds[RANK_MIN_RETURNERS - 1]!;
    insertVisit(h, { id: ids.next(), userId: tenthUser, placeId: placeIds[4]!, countedAt: day1 });
    insertVisit(h, { id: ids.next(), userId: tenthUser, placeId: placeIds[4]!, countedAt: day2 });
    recomputeTownStats(h, townId, BASE_NOW, { includeMock: true });

    const revisitRes = await caller.rank.places({ townId, filter: 'all' });
    const revisitOracle = rankPlaces(loadRankInputs(h, townId), 'all');
    expect(revisitOracle.mode).toBe('revisit');
    expect(revisitRes.mode).toBe('revisit');
    expect(revisitRes.items.map((x) => x.placeId)).toEqual(revisitOracle.placeIds);
  });

  it('rank.friends: month boundary, ties, zero-stamp last, mock visibility, and blocks match rankDiners oracle', async () => {
    const h = createTestDb();
    handles.push(h);
    const ids = createRuntimeIds(fixedClock(BASE_NOW));

    const townId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO towns (
          id, slug, name, short, district_label, center_lat, center_lng, radius_m, created_at
        ) VALUES (?, 'friends-town', '餐客區', '餐客', '桃園市餐客區', 24.957, 121.24, 1500, ?)`,
      )
      .run(townId, BASE_NOW);

    const placeIds = [ids.next(), ids.next(), ids.next()];
    for (let i = 0; i < placeIds.length; i += 1) {
      h.sqlite
        .prepare(
          `INSERT INTO places (
            id, town_id, name, category, lat, lng, source, hours_source, status,
            search_name, search_initials, is_mock, updated_at, created_at
          ) VALUES (?, ?, ?, 'ramen', 24.957, 121.24, 'user', 'none', 'active',
            ?, '', 0, ?, ?)`,
        )
        .run(placeIds[i]!, townId, `餐客店${i + 1}`, `餐客店${i + 1}`, BASE_NOW, BASE_NOW);
    }

    const me = ids.next();
    const friendA = ids.next();
    const friendB = ids.next();
    const mockFriend = ids.next();
    const blockedByMe = ids.next();
    const blockedMe = ids.next();

    createUserWithProfile(h.sqlite, { id: me, phone_e164: '+886933330001' });
    createUserWithProfile(h.sqlite, { id: friendA, phone_e164: '+886933330002' });
    createUserWithProfile(h.sqlite, { id: friendB, phone_e164: '+886933330003' });
    createUserWithProfile(h.sqlite, { id: mockFriend, phone_e164: '+886933330004', is_mock: 1 });
    createUserWithProfile(h.sqlite, { id: blockedByMe, phone_e164: '+886933330005' });
    createUserWithProfile(h.sqlite, { id: blockedMe, phone_e164: '+886933330006' });

    for (const f of [friendA, friendB, mockFriend, blockedByMe, blockedMe]) {
      addFriendship(h, me, f, BASE_NOW - 10_000);
    }
    h.sqlite
      .prepare('INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .run(me, blockedByMe, BASE_NOW - 5_000);
    h.sqlite
      .prepare('INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .run(blockedMe, me, BASE_NOW - 5_000);

    // Month boundary in Taipei: Dec 2026 starts at 2026-12-01T00:00:00+08:00.
    const firstMsThisMonth = Date.parse('2026-12-01T00:00:00+08:00');
    const lastMsLastMonth = firstMsThisMonth - 1;

    // friendA: 1 visit at last ms of last month (excluded) + 1 visit at first ms of this month + DWELL_MS (included, earlier).
    insertVisit(h, {
      id: ids.next(),
      userId: friendA,
      placeId: placeIds[0]!,
      countedAt: lastMsLastMonth,
    });
    insertVisit(h, {
      id: ids.next(),
      userId: friendA,
      placeId: placeIds[1]!,
      countedAt: firstMsThisMonth + DWELL_MS,
    });

    // me: 1 distinct place this month, later than friendA -> ties at 1 place, friendA wins on earlier lastStampAt.
    insertVisit(h, {
      id: ids.next(),
      userId: me,
      placeId: placeIds[0]!,
      countedAt: firstMsThisMonth + DWELL_MS + 60_000,
    });

    // mockFriend: 2 distinct places this month -> ranks #1 when mock visible.
    insertVisit(h, {
      id: ids.next(),
      userId: mockFriend,
      placeId: placeIds[0]!,
      countedAt: firstMsThisMonth + DWELL_MS + 120_000,
      isMock: true,
    });
    insertVisit(h, {
      id: ids.next(),
      userId: mockFriend,
      placeId: placeIds[1]!,
      countedAt: firstMsThisMonth + DWELL_MS + 180_000,
      isMock: true,
    });

    // friendB: 0 stamps this month -> ranked last.
    // blockedByMe and blockedMe: visits that must never appear.
    insertVisit(h, {
      id: ids.next(),
      userId: blockedByMe,
      placeId: placeIds[2]!,
      countedAt: firstMsThisMonth + DWELL_MS + 240_000,
    });
    insertVisit(h, {
      id: ids.next(),
      userId: blockedMe,
      placeId: placeIds[2]!,
      countedAt: firstMsThisMonth + DWELL_MS + 300_000,
    });

    const allVisits = h.sqlite
      .prepare(
        `SELECT user_id, place_id, visit_day, counted_at, meal_id
           FROM visits WHERE status = 'counted' AND counted_at IS NOT NULL`,
      )
      .all() as Array<{
      user_id: string;
      place_id: string;
      visit_day: string;
      counted_at: number;
      meal_id: string | null;
    }>;
    const statsVisits: StatsVisit[] = allVisits.map((v) => ({
      userId: v.user_id,
      placeId: v.place_id,
      visitDay: v.visit_day,
      countedAt: v.counted_at,
      mealId: v.meal_id,
    }));

    const caller = makeCaller(h, fixedClock(BASE_NOW), me, true);
    const withMock = await caller.rank.friends();
    const expectedWithMock = rankDiners(statsVisits, [me, friendA, friendB, mockFriend], BASE_NOW);

    expect(
      withMock.items.map((x) => ({
        userId: x.userId,
        places: x.places,
        lastStampAt: x.lastStampAt,
      })),
    ).toEqual(expectedWithMock);
    expect(withMock.items.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(withMock.items.find((x) => x.userId === me)?.isMe).toBe(true);
    expect(withMock.items.filter((x) => x.userId !== me).every((x) => !x.isMe)).toBe(true);
    expect(withMock.items.some((x) => x.userId === blockedByMe || x.userId === blockedMe)).toBe(
      false,
    );

    // Turn 示範資料 off -> mockFriend disappears.
    h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(me);
    const withoutMock = await caller.rank.friends();
    const expectedWithoutMock = rankDiners(statsVisits, [me, friendA, friendB], BASE_NOW);
    expect(
      withoutMock.items.map((x) => ({
        userId: x.userId,
        places: x.places,
        lastStampAt: x.lastStampAt,
      })),
    ).toEqual(expectedWithoutMock);
    expect(withoutMock.items.some((x) => x.userId === mockFriend)).toBe(false);
  });

  it('computePlaceStats helper sanity: rank.friends rejects unauthenticated callers', async () => {
    const h = createTestDb();
    handles.push(h);
    const anon = makeCaller(h, fixedClock(BASE_NOW), null, true);
    await expect(anon.rank.friends()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    } satisfies Partial<TRPCError>);
    // Keep computePlaceStats import exercised as a sanity check.
    expect(computePlaceStats([], BASE_NOW, []).size).toBe(0);
  });
});
