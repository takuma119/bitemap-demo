import {
  DWELL_MS,
  ENTER_FIX_SPAN_MS,
  STATS_NIGHTLY_MINUTE_OF_DAY,
  STATS_RECOMPUTE_MAX_MS,
  addDays,
  fixedClock,
  taipeiDay,
  taipeiTimeAt,
  type Clock,
} from '@bitemap/shared';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { createJobRunner } from '../jobs/runner';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import { seedBase } from '../seed/base';
import { MOCK_SEED, seedMock } from '../seed/mock';
import { TOWN } from '../../seed/town';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { createMutableClock, createVisitsRig } from '../visits/visits-rig.fixture';
import {
  STATS_NIGHTLY_JOB_KIND,
  recomputeTownStats,
  registerStatsJobs,
  scheduleNextStatsNightly,
} from './job';
import { computePlaceStats, type StatsVisit } from './revisit';

const BASE_NOW = Date.parse('2026-12-07T12:00:00+08:00');

interface DbPlaceStatsRow {
  place_id: string;
  visitors_180d: number;
  returners_180d: number;
  revisit_rate: number;
  score: number;
  stamps_7d: number;
  solo_share: number;
}

function loadCountedVisits(h: DbHandle, townId: string, includeMock: boolean): StatsVisit[] {
  const sql = includeMock
    ? `SELECT v.user_id, v.place_id, v.visit_day, v.counted_at, v.meal_id
         FROM visits v
         JOIN places p ON p.id = v.place_id
        WHERE p.town_id = ? AND v.status = 'counted' AND v.counted_at IS NOT NULL`
    : `SELECT v.user_id, v.place_id, v.visit_day, v.counted_at, v.meal_id
         FROM visits v
         JOIN places p ON p.id = v.place_id
        WHERE p.town_id = ? AND v.status = 'counted' AND v.counted_at IS NOT NULL AND v.is_mock = 0`;
  const rows = h.sqlite.prepare(sql).all(townId) as Array<{
    user_id: string;
    place_id: string;
    visit_day: string;
    counted_at: number;
    meal_id: string | null;
  }>;
  return rows.map((r) => ({
    userId: r.user_id,
    placeId: r.place_id,
    visitDay: r.visit_day,
    countedAt: r.counted_at,
    mealId: r.meal_id,
  }));
}

function loadTownPlaceIds(h: DbHandle, townId: string): string[] {
  const rows = h.sqlite
    .prepare('SELECT id FROM places WHERE town_id = ? ORDER BY id ASC')
    .all(townId) as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

function loadDbStats(h: DbHandle, townId: string): Map<string, DbPlaceStatsRow> {
  const rows = h.sqlite
    .prepare(
      `SELECT ps.place_id, ps.visitors_180d, ps.returners_180d, ps.revisit_rate,
              ps.score, ps.stamps_7d, ps.solo_share
         FROM place_stats ps
         JOIN places p ON p.id = ps.place_id
        WHERE p.town_id = ?`,
    )
    .all(townId) as DbPlaceStatsRow[];
  return new Map(rows.map((r) => [r.place_id, r]));
}

function insertCountedVisit(
  h: DbHandle,
  opts: {
    id: string;
    userId: string;
    placeId: string;
    countedAt: number;
    isMock: boolean;
    mealId?: string | null;
  },
): void {
  const arrivedAt = opts.countedAt - DWELL_MS;
  h.sqlite
    .prepare(
      `INSERT INTO visits (
        id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
        status, method, meal_id, comment_hidden, spoofed, is_mock, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'counted', 'auto', ?, 0, 0, ?, ?)`,
    )
    .run(
      opts.id,
      opts.userId,
      opts.placeId,
      taipeiDay(arrivedAt),
      arrivedAt,
      arrivedAt,
      opts.countedAt,
      opts.mealId ?? null,
      opts.isMock ? 1 : 0,
      opts.countedAt,
    );
}

function makePublicCaller(h: DbHandle, clock: Clock, mockWorld = true) {
  const hub = new EventHub({ clock });
  const ctx: Context = {
    h,
    hub,
    presence: new PresenceStore({ clock }),
    clock,
    userId: null,
    guest: null,
    ip: '127.0.0.1',
    mockWorld,
    req: {} as Context['req'],
    res: {} as Context['res'],
  };
  return appRouter.createCaller(ctx);
}

describe('stats job and recomputeTownStats (WP5.7)', () => {
  const handles: DbHandle[] = [];
  let sharedWorld: { h: DbHandle; townId: string } | null = null;

  function getSharedWorld(): { h: DbHandle; townId: string } {
    if (sharedWorld === null) {
      const h = createTestDb();
      handles.push(h);
      seedBase(h);
      seedMock(h, { now: BASE_NOW, seed: MOCK_SEED });
      const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };
      sharedWorld = { h, townId: town.id };
    }
    return sharedWorld;
  }

  afterAll(() => {
    for (const h of handles) h.close();
  });

  it('fixture helper smoke test: inserts a real user and counted visit on a fresh DB', () => {
    const h = createTestDb();
    handles.push(h);
    seedBase(h);
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };
    const userId = ids.next();
    createUserWithProfile(h.sqlite, { id: userId, phone_e164: '+886911110001' });
    const placeId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO places (
          id, town_id, name, category, lat, lng, source, hours_source, status,
          search_name, search_initials, is_mock, updated_at, created_at
        ) VALUES (?, ?, '測試拉麵', 'ramen', 24.957, 121.24, 'user', 'none', 'active',
          '測試拉麵', '', 0, ?, ?)`,
      )
      .run(placeId, town.id, BASE_NOW, BASE_NOW);
    insertCountedVisit(h, {
      id: ids.next(),
      userId,
      placeId,
      countedAt: BASE_NOW,
      isMock: false,
    });
    const row = h.sqlite.prepare('SELECT status FROM visits WHERE place_id = ?').get(placeId) as {
      status: string;
    };
    expect(row.status).toBe('counted');
  });

  it('full recompute matches computePlaceStats oracle with includeMock true and false', () => {
    const h = createTestDb();
    handles.push(h);
    seedBase(h);
    seedMock(h, { now: BASE_NOW, seed: MOCK_SEED });
    const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };
    const placeIds = loadTownPlaceIds(h, town.id);
    const ids = createRuntimeIds(fixedClock(BASE_NOW));

    // Add real counted visits so includeMock=false has non-trivial data.
    const realUser = ids.next();
    createUserWithProfile(h.sqlite, { id: realUser, phone_e164: '+886911110002' });
    const targetPlace = placeIds[0]!;
    insertCountedVisit(h, {
      id: ids.next(),
      userId: realUser,
      placeId: targetPlace,
      countedAt: BASE_NOW - 2 * 24 * 60 * 60_000,
      isMock: false,
    });
    insertCountedVisit(h, {
      id: ids.next(),
      userId: realUser,
      placeId: targetPlace,
      countedAt: BASE_NOW - 60_000,
      isMock: false,
    });

    // Clear place_stats so we prove recompute writes every row.
    h.sqlite.prepare('DELETE FROM place_stats').run();

    const resWithMock = recomputeTownStats(h, town.id, BASE_NOW, { includeMock: true });
    expect(resWithMock.places).toBe(placeIds.length);
    const oracleWithMock = computePlaceStats(
      loadCountedVisits(h, town.id, true),
      BASE_NOW,
      placeIds,
    );
    const dbWithMock = loadDbStats(h, town.id);
    expect(dbWithMock.size).toBe(placeIds.length);
    for (const pid of placeIds) {
      const exp = oracleWithMock.get(pid)!;
      const got = dbWithMock.get(pid)!;
      expect(got.visitors_180d).toBe(exp.visitors);
      expect(got.returners_180d).toBe(exp.returners);
      expect(got.revisit_rate).toBeCloseTo(exp.revisitRate ?? 0, 10);
      expect(got.score).toBeCloseTo(exp.score, 10);
      expect(got.stamps_7d).toBe(exp.stamps7d);
      expect(got.solo_share).toBeCloseTo(exp.soloShare ?? 0, 10);
    }

    const resRealOnly = recomputeTownStats(h, town.id, BASE_NOW, { includeMock: false });
    expect(resRealOnly.places).toBe(placeIds.length);
    const oracleRealOnly = computePlaceStats(
      loadCountedVisits(h, town.id, false),
      BASE_NOW,
      placeIds,
    );
    const dbRealOnly = loadDbStats(h, town.id);
    expect(dbRealOnly.size).toBe(placeIds.length);
    for (const pid of placeIds) {
      const exp = oracleRealOnly.get(pid)!;
      const got = dbRealOnly.get(pid)!;
      expect(got.visitors_180d).toBe(exp.visitors);
      expect(got.returners_180d).toBe(exp.returners);
      expect(got.revisit_rate).toBeCloseTo(exp.revisitRate ?? 0, 10);
      expect(got.score).toBeCloseTo(exp.score, 10);
      expect(got.stamps_7d).toBe(exp.stamps7d);
      expect(got.solo_share).toBeCloseTo(exp.soloShare ?? 0, 10);
    }
  });

  it('incremental update: counting a real visit via VisitService updates place_stats to match oracle', () => {
    const rig = createVisitsRig(BASE_NOW);
    try {
      const townId = rig.nextId();
      rig.h.sqlite
        .prepare(
          `INSERT INTO towns (
            id, slug, name, short, district_label, center_lat, center_lng, radius_m, created_at
          ) VALUES (?, 'test-town', '測試區', '測試', '桃園市測試區', 24.957, 121.24, 1500, ?)`,
        )
        .run(townId, BASE_NOW);
      const userId = rig.createUser();
      const place = rig.createPlace({ name: '即時統計麵店', isMock: false });
      rig.h.sqlite.prepare('UPDATE places SET town_id = ? WHERE id = ?').run(townId, place.id);

      // Drive a real visit through VisitService: 2 entering fixes separated by ENTER_FIX_SPAN_MS, then dwell.
      rig.service.onFix(
        userId,
        { lat: place.lat, lng: place.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      );
      rig.clock.advance(ENTER_FIX_SPAN_MS + 1_000);
      rig.service.onFix(
        userId,
        { lat: place.lat, lng: place.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      );
      rig.clock.advance(DWELL_MS + 1_000);
      rig.service.onFix(
        userId,
        { lat: place.lat, lng: place.lng, accuracy: 10, spoofed: false },
        null,
        rig.clock.now(),
      );

      const visits = rig.readVisits(userId);
      expect(visits.some((v) => v.place_id === place.id && v.status === 'counted')).toBe(true);

      const oracle = computePlaceStats(loadCountedVisits(rig.h, townId, true), rig.clock.now(), [
        place.id,
      ]).get(place.id)!;
      const got = loadDbStats(rig.h, townId).get(place.id);
      expect(got).toBeDefined();
      expect(got!.visitors_180d).toBe(oracle.visitors);
      expect(got!.returners_180d).toBe(oracle.returners);
      expect(got!.stamps_7d).toBe(oracle.stamps7d);
      expect(got!.score).toBeCloseTo(oracle.score, 10);
    } finally {
      rig.close();
    }
  });

  it('stats.nightly schedules before/at/after 04:00 Taipei, dedupes, runs and reschedules', async () => {
    const h = createTestDb();
    handles.push(h);
    seedBase(h);
    const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const placeId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO places (
          id, town_id, name, category, lat, lng, source, hours_source, status,
          search_name, search_initials, is_mock, updated_at, created_at
        ) VALUES (?, ?, '排程測試店', 'ramen', 24.957, 121.24, 'mock', 'none', 'active',
          '排程測試店', '', 1, ?, ?)`,
      )
      .run(placeId, town.id, BASE_NOW, BASE_NOW);

    // Before 04:00 -> today 04:00.
    const before4 = taipeiTimeAt('2026-12-07', STATS_NIGHTLY_MINUTE_OF_DAY - 15);
    const clock = createMutableClock(before4);
    const runner = createJobRunner({ h, clock, log: { warn: vi.fn() } });
    registerStatsJobs(runner, { h, clock, mockWorld: true });

    const job1 = scheduleNextStatsNightly(runner, before4);
    const job1Dup = scheduleNextStatsNightly(runner, before4 + 60_000);
    expect(job1Dup).toBe(job1);

    const expectedTodayRun = taipeiTimeAt('2026-12-07', STATS_NIGHTLY_MINUTE_OF_DAY);
    const row1 = h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key, status FROM jobs WHERE id = ?')
      .get(job1) as { kind: string; run_at: number; dedupe_key: string; status: string };
    expect(row1).toEqual({
      kind: STATS_NIGHTLY_JOB_KIND,
      run_at: expectedTodayRun,
      dedupe_key: `${STATS_NIGHTLY_JOB_KIND}:2026-12-07`,
      status: 'pending',
    });

    // At 04:00 -> schedules tomorrow 04:00.
    const jobAt4 = scheduleNextStatsNightly(runner, expectedTodayRun);
    const nextDay = addDays('2026-12-07', 1);
    const expectedTomorrowRun = taipeiTimeAt(nextDay, STATS_NIGHTLY_MINUTE_OF_DAY);
    const rowAt4 = h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key, status FROM jobs WHERE id = ?')
      .get(jobAt4) as { kind: string; run_at: number; dedupe_key: string; status: string };
    expect(rowAt4).toEqual({
      kind: STATS_NIGHTLY_JOB_KIND,
      run_at: expectedTomorrowRun,
      dedupe_key: `${STATS_NIGHTLY_JOB_KIND}:${nextDay}`,
      status: 'pending',
    });

    // Remove the manually scheduled tomorrow job so we verify the handler itself reschedules it.
    h.sqlite.prepare('DELETE FROM jobs WHERE id = ?').run(jobAt4);

    clock.set(expectedTodayRun);
    const ran = await runner.runDue();
    expect(ran).toBe(1);

    // place_stats was populated by the job handler.
    expect(loadDbStats(h, town.id).has(placeId)).toBe(true);

    // Next day's job was rescheduled by the handler.
    const rescheduled = h.sqlite
      .prepare('SELECT run_at, dedupe_key, status FROM jobs WHERE dedupe_key = ?')
      .get(`${STATS_NIGHTLY_JOB_KIND}:${nextDay}`) as
      { run_at: number; dedupe_key: string; status: string } | undefined;
    expect(rescheduled).toEqual({
      run_at: expectedTomorrowRun,
      dedupe_key: `${STATS_NIGHTLY_JOB_KIND}:${nextDay}`,
      status: 'pending',
    });
  });

  it('recomputeTownStats finishes within STATS_RECOMPUTE_MAX_MS on the full mock world', () => {
    const { h, townId } = getSharedWorld();
    const start = performance.now();
    recomputeTownStats(h, townId, BASE_NOW, { includeMock: true });
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(STATS_RECOMPUTE_MAX_MS);
  });

  it('places.picks stays in revisit mode after recomputeTownStats on the mock world', async () => {
    const { h, townId } = getSharedWorld();
    recomputeTownStats(h, townId, BASE_NOW, { includeMock: true });
    const caller = makePublicCaller(h, fixedClock(BASE_NOW), true);
    const picks = await caller.places.picks({ lat: TOWN.center.lat, lng: TOWN.center.lng });
    expect(picks.header).toBe('依再訪率');
  });
});
