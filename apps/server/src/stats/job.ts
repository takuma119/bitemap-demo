import {
  STATS_NIGHTLY_MINUTE_OF_DAY,
  addDays,
  taipeiDay,
  taipeiTimeAt,
  type Clock,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';
import { computePlaceStats, type StatsVisit } from './revisit';

export const STATS_NIGHTLY_JOB_KIND = 'stats.nightly';

export interface StatsJobDeps {
  h: DbHandle;
  clock: Clock;
  mockWorld: boolean;
  log?: { info?(obj: unknown, msg?: string): void; warn?(obj: unknown, msg?: string): void };
}

/** Full recompute of place_stats for every place of the town (upsert one row per place). */
export function recomputeTownStats(
  h: DbHandle,
  townId: string,
  now: number,
  opts: { includeMock: boolean },
): { places: number } {
  const placeRows = h.sqlite
    .prepare('SELECT id FROM places WHERE town_id = ?')
    .all(townId) as Array<{ id: string }>;
  const placeIds = placeRows.map((row) => row.id);
  if (placeIds.length === 0) return { places: 0 };

  const visitSql = opts.includeMock
    ? `SELECT v.user_id, v.place_id, v.visit_day, v.counted_at, v.meal_id
         FROM visits v
         JOIN places p ON p.id = v.place_id
        WHERE p.town_id = ? AND v.status = 'counted' AND v.counted_at IS NOT NULL AND v.counted_at <= ?`
    : `SELECT v.user_id, v.place_id, v.visit_day, v.counted_at, v.meal_id
         FROM visits v
         JOIN places p ON p.id = v.place_id
        WHERE p.town_id = ? AND v.status = 'counted' AND v.counted_at IS NOT NULL AND v.counted_at <= ? AND v.is_mock = 0`;

  const visitRows = h.sqlite.prepare(visitSql).all(townId, now) as Array<{
    user_id: string;
    place_id: string;
    visit_day: string;
    counted_at: number;
    meal_id: string | null;
  }>;

  const visits: StatsVisit[] = visitRows.map((r) => ({
    userId: r.user_id,
    placeId: r.place_id,
    visitDay: r.visit_day,
    countedAt: r.counted_at,
    mealId: r.meal_id,
  }));

  const stats = computePlaceStats(visits, now, placeIds);

  const upsert = h.sqlite.prepare(
    `INSERT INTO place_stats (
       place_id, visitors_180d, returners_180d, revisit_rate,
       score, stamps_7d, solo_share, updated_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(place_id) DO UPDATE SET
       visitors_180d = excluded.visitors_180d,
       returners_180d = excluded.returners_180d,
       revisit_rate = excluded.revisit_rate,
       score = excluded.score,
       stamps_7d = excluded.stamps_7d,
       solo_share = excluded.solo_share,
       updated_at = excluded.updated_at`,
  );

  const writeAll = h.sqlite.transaction(() => {
    for (const row of stats.values()) {
      upsert.run(
        row.placeId,
        row.visitors,
        row.returners,
        row.revisitRate ?? 0,
        row.score,
        row.stamps7d,
        row.soloShare ?? 0,
        now,
        now,
      );
    }
  });
  writeAll();

  return { places: placeIds.length };
}

export function scheduleNextStatsNightly(runner: JobRunner, now: number): string {
  const today = taipeiDay(now);
  const todayAt4 = taipeiTimeAt(today, STATS_NIGHTLY_MINUTE_OF_DAY);
  const targetDay = now < todayAt4 ? today : addDays(today, 1);
  const runAt = taipeiTimeAt(targetDay, STATS_NIGHTLY_MINUTE_OF_DAY);

  return runner.schedule(
    STATS_NIGHTLY_JOB_KIND,
    runAt,
    { day: targetDay },
    { dedupeKey: `${STATS_NIGHTLY_JOB_KIND}:${targetDay}` },
  );
}

export function registerStatsJobs(runner: JobRunner, deps: StatsJobDeps): void {
  runner.register(STATS_NIGHTLY_JOB_KIND, (_payload, info) => {
    const towns = deps.h.sqlite.prepare('SELECT id FROM towns').all() as Array<{ id: string }>;
    for (const town of towns) {
      recomputeTownStats(deps.h, town.id, info.now, { includeMock: deps.mockWorld });
    }
    scheduleNextStatsNightly(runner, info.now);
  });

  runner.onBoot(() => {
    scheduleNextStatsNightly(runner, deps.clock.now());
  });
}
