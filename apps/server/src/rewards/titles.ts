import {
  TITLE_WINDOW_DAYS,
  addDays,
  computeTitle,
  haversineM,
  taipeiDay,
  taipeiTimeAt,
  type Clock,
  type TitleKey,
  type TitleStamp,
} from '@bitemap/shared';
import { and, eq, gte, lte } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { places, profiles, townZones, users, visits } from '../db/schema';
import type { JobRunner } from '../jobs/runner';
import type { Tx } from './ledger';

export const TITLES_NIGHTLY_JOB_KIND = 'titles.nightly';

const NIGHTLY_MINUTE_OF_DAY = 4 * 60 + 5;
const NIGHT_MARKET_ZONE_NAME = '夜市一帶';

export interface TitlesNightlyJobDeps {
  h: DbHandle;
  clock: Clock;
}

export function refreshTitleInTx(tx: Tx, userId: string, now: number): TitleKey {
  const today = taipeiDay(now);
  const windowStart = addDays(today, -(TITLE_WINDOW_DAYS - 1));

  const nightMarketZones = tx
    .select({
      townId: townZones.townId,
      centerLat: townZones.centerLat,
      centerLng: townZones.centerLng,
      radiusM: townZones.radiusM,
    })
    .from(townZones)
    .where(eq(townZones.name, NIGHT_MARKET_ZONE_NAME))
    .all();

  const rows = tx
    .select({
      visitDay: visits.visitDay,
      arrivedAt: visits.arrivedAt,
      category: places.category,
      lat: places.lat,
      lng: places.lng,
      townId: places.townId,
    })
    .from(visits)
    .innerJoin(places, eq(places.id, visits.placeId))
    .where(
      and(
        eq(visits.userId, userId),
        eq(visits.status, 'counted'),
        gte(visits.visitDay, windowStart),
        lte(visits.visitDay, today),
      ),
    )
    .all();

  const stamps: TitleStamp[] = rows.map((row) => {
    const inNightMarket = nightMarketZones.some(
      (z) =>
        (row.townId === null || z.townId === row.townId) &&
        haversineM({ lat: row.lat, lng: row.lng }, { lat: z.centerLat, lng: z.centerLng }) <=
          z.radiusM,
    );
    return {
      visitDay: row.visitDay,
      arrivedAt: row.arrivedAt,
      category: row.category,
      inNightMarket,
    };
  });

  const nextTitle = computeTitle(stamps, now);
  const current = tx
    .select({ titleKey: profiles.titleKey })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();

  if (current !== undefined && current.titleKey !== nextTitle) {
    tx.update(profiles)
      .set({ titleKey: nextTitle, updatedAt: Math.trunc(now) })
      .where(eq(profiles.userId, userId))
      .run();
  }

  return nextTitle;
}

export function refreshRecentUserTitles(h: DbHandle, now: number): number {
  const today = taipeiDay(now);
  const lookbackStart = addDays(today, -TITLE_WINDOW_DAYS);

  const userRows = h.db
    .selectDistinct({ userId: visits.userId })
    .from(visits)
    .innerJoin(users, eq(users.id, visits.userId))
    .where(
      and(
        eq(visits.status, 'counted'),
        eq(users.isMock, false),
        gte(visits.visitDay, lookbackStart),
      ),
    )
    .all();

  let refreshed = 0;
  h.db.transaction(
    (tx) => {
      for (const row of userRows) {
        refreshTitleInTx(tx, row.userId, now);
        refreshed += 1;
      }
    },
    { behavior: 'immediate' },
  );

  return refreshed;
}

export function scheduleNextTitlesNightly(runner: JobRunner, now: number): string {
  const today = taipeiDay(now);
  const todayAtRun = taipeiTimeAt(today, NIGHTLY_MINUTE_OF_DAY);
  const targetDay = now < todayAtRun ? today : addDays(today, 1);
  const runAt = taipeiTimeAt(targetDay, NIGHTLY_MINUTE_OF_DAY);

  return runner.schedule(
    TITLES_NIGHTLY_JOB_KIND,
    runAt,
    { day: targetDay },
    { dedupeKey: `${TITLES_NIGHTLY_JOB_KIND}:${targetDay}` },
  );
}

export function registerTitlesNightlyJob(runner: JobRunner, deps: TitlesNightlyJobDeps): void {
  runner.register(TITLES_NIGHTLY_JOB_KIND, (_payload, info) => {
    refreshRecentUserTitles(deps.h, info.now);
    scheduleNextTitlesNightly(runner, info.now);
  });

  runner.onBoot(() => {
    scheduleNextTitlesNightly(runner, deps.clock.now());
  });
}
