import {
  DWELL_MS,
  MOCK_UPKEEP_MAX_BACKFILL_DAYS,
  MOCK_UPKEEP_MINUTE_OF_DAY,
  addDays,
  createIdFactory,
  expandWeek,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  taipeiWeekday,
  type Clock,
  type HoursInterval,
  type Rng,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';
import { MOCK_SEED } from '../seed/mock';
import { recomputeTownStats } from '../stats/job';
import { hashString, mixSeed } from './driver/movement';

export const MOCK_UPKEEP_JOB_KIND = 'mock.upkeep';

export interface MockUpkeepJobDeps {
  h: DbHandle;
  clock: Clock;
  seed?: number;
  scheduleOnBoot?: boolean;
}

interface UpkeepPersona {
  userId: string;
  visitsPerWeek: number;
  loyalty: number;
  activeHours: [number, number];
  cuisineWeights: Record<string, number>;
}

interface UpkeepPlace {
  id: string;
  category: string;
  bitmap: Uint8Array | null;
}

function inActiveHours(minute: number, [startMin, endMin]: [number, number]): boolean {
  return startMin <= endMin
    ? minute >= startMin && minute < endMin
    : minute >= startMin || minute < endMin;
}

function validMinutesFor(
  place: UpkeepPlace,
  activeHours: [number, number],
  day: string,
  weekday: number,
  now: number,
): number[] {
  const out: number[] = [];
  const base = taipeiTimeAt(day, 0);
  const maxMinute = Math.min(1439, Math.floor((now - DWELL_MS - base) / 60_000));
  if (maxMinute < 0) return out;
  for (let m = 0; m <= maxMinute; m += 1) {
    if (!inActiveHours(m, activeHours)) continue;
    if (place.bitmap !== null && place.bitmap[weekday * 1440 + m] !== 1) continue;
    out.push(m);
  }
  return out;
}

function pickWeightedPlace(
  candidates: readonly UpkeepPlace[],
  weights: Readonly<Record<string, number>>,
  rng: Rng,
): UpkeepPlace | null {
  if (candidates.length === 0) return null;
  let total = 0;
  for (const place of candidates) {
    const w = weights[place.category];
    total += typeof w === 'number' && w > 0 ? w : 1;
  }
  let roll = rng() * total;
  for (const place of candidates) {
    const w = weights[place.category];
    roll -= typeof w === 'number' && w > 0 ? w : 1;
    if (roll <= 0) return place;
  }
  return candidates[candidates.length - 1] ?? null;
}

/** Adds counted history visits for each missing Taipei day up to yesterday (§20.3). */
export function runMockUpkeep(
  h: DbHandle,
  opts: { now: number; seed?: number },
): { days: string[]; visits: number } {
  const { now } = opts;
  const seed = opts.seed ?? MOCK_SEED;
  const today = taipeiDay(now);
  const yesterday = addDays(today, -1);

  const lastRow = h.sqlite
    .prepare(
      `SELECT MAX(visit_day) AS last_day
         FROM visits
        WHERE is_mock = 1 AND status = 'counted'`,
    )
    .get() as { last_day: string | null } | undefined;
  const lastDay = lastRow?.last_day ?? null;

  const minStart = addDays(yesterday, -(MOCK_UPKEEP_MAX_BACKFILL_DAYS - 1));
  const rawStart = lastDay === null ? yesterday : addDays(lastDay, 1);
  const startDay = rawStart > minStart ? rawStart : minStart;

  if (startDay > yesterday) {
    return { days: [], visits: 0 };
  }

  const days: string[] = [];
  for (let d = startDay; d <= yesterday; d = addDays(d, 1)) {
    days.push(d);
  }

  const personaRows = h.sqlite
    .prepare(
      `SELECT user_id, habits
         FROM mock_personas
        WHERE kind != 'stranger'
        ORDER BY user_id ASC`,
    )
    .all() as Array<{ user_id: string; habits: string }>;

  const personas: UpkeepPersona[] = personaRows.map((row) => {
    const parsed = JSON.parse(row.habits) as {
      visitsPerWeek?: number;
      loyalty?: number;
      activeHours?: [number, number];
      cuisineWeights?: Record<string, number>;
    };
    return {
      userId: row.user_id,
      visitsPerWeek: typeof parsed.visitsPerWeek === 'number' ? parsed.visitsPerWeek : 3,
      loyalty: typeof parsed.loyalty === 'number' ? parsed.loyalty : 0.5,
      activeHours: Array.isArray(parsed.activeHours) ? parsed.activeHours : [7 * 60, 22 * 60],
      cuisineWeights: parsed.cuisineWeights ?? {},
    };
  });

  const placeRows = h.sqlite
    .prepare(
      `SELECT id, category
         FROM places
        WHERE status = 'active'
        ORDER BY id ASC`,
    )
    .all() as Array<{ id: string; category: string }>;

  const hoursRows = h.sqlite
    .prepare('SELECT place_id, weekday, open_min, close_min FROM place_hours')
    .all() as Array<{ place_id: string; weekday: number; open_min: number; close_min: number }>;

  const hoursGrouped = new Map<string, HoursInterval[]>();
  for (const r of hoursRows) {
    const list = hoursGrouped.get(r.place_id) ?? [];
    list.push({ weekday: r.weekday, openMin: r.open_min, closeMin: r.close_min });
    hoursGrouped.set(r.place_id, list);
  }

  const activePlaces: UpkeepPlace[] = placeRows.map((p) => {
    const list = hoursGrouped.get(p.id);
    return {
      id: p.id,
      category: p.category,
      bitmap: list !== undefined && list.length > 0 ? expandWeek(list) : null,
    };
  });
  const placeById = new Map(activePlaces.map((p) => [p.id, p]));

  const knownRows = h.sqlite
    .prepare(
      `SELECT DISTINCT user_id, place_id
         FROM visits
        WHERE is_mock = 1 AND status = 'counted'
        ORDER BY user_id ASC, place_id ASC`,
    )
    .all() as Array<{ user_id: string; place_id: string }>;

  const knownByPersona = new Map<string, string[]>();
  const knownSetByPersona = new Map<string, Set<string>>();
  for (const r of knownRows) {
    if (!placeById.has(r.place_id)) continue;
    let list = knownByPersona.get(r.user_id);
    let set = knownSetByPersona.get(r.user_id);
    if (list === undefined || set === undefined) {
      list = [];
      set = new Set();
      knownByPersona.set(r.user_id, list);
      knownSetByPersona.set(r.user_id, set);
    }
    if (!set.has(r.place_id)) {
      set.add(r.place_id);
      list.push(r.place_id);
    }
  }

  interface PendingVisit {
    id: string;
    userId: string;
    placeId: string;
    visitDay: string;
    arrivedAt: number;
    countedAt: number;
  }

  const pending: PendingVisit[] = [];

  for (const day of days) {
    const weekday = taipeiWeekday(taipeiTimeAt(day, 12 * 60));
    for (const persona of personas) {
      const rng = mulberry32(mixSeed(seed, hashString(persona.userId), hashString(day)));
      const prob = Math.min(1, persona.visitsPerWeek / 7);
      if (rng() >= prob) continue;

      const knownIds = knownByPersona.get(persona.userId) ?? [];
      let chosen: UpkeepPlace | null = null;
      let chosenMinutes: number[] = [];

      if (knownIds.length > 0 && rng() < persona.loyalty) {
        const knownOpen: Array<{ place: UpkeepPlace; minutes: number[] }> = [];
        for (const pid of knownIds) {
          const place = placeById.get(pid);
          if (place === undefined) continue;
          const mins = validMinutesFor(place, persona.activeHours, day, weekday, now);
          if (mins.length > 0) knownOpen.push({ place, minutes: mins });
        }
        if (knownOpen.length > 0) {
          const pick = knownOpen[Math.floor(rng() * knownOpen.length)];
          if (pick !== undefined) {
            chosen = pick.place;
            chosenMinutes = pick.minutes;
          }
        }
      }

      if (chosen === null) {
        const openPlaces: UpkeepPlace[] = [];
        const minsByPlace = new Map<string, number[]>();
        for (const place of activePlaces) {
          const mins = validMinutesFor(place, persona.activeHours, day, weekday, now);
          if (mins.length > 0) {
            openPlaces.push(place);
            minsByPlace.set(place.id, mins);
          }
        }
        const pick = pickWeightedPlace(openPlaces, persona.cuisineWeights, rng);
        if (pick !== null) {
          chosen = pick;
          chosenMinutes = minsByPlace.get(pick.id) ?? [];
        }
      }

      if (chosen === null || chosenMinutes.length === 0) continue;

      const minute = chosenMinutes[Math.floor(rng() * chosenMinutes.length)];
      if (minute === undefined) continue;
      const arrivedAt = taipeiTimeAt(day, minute);
      const countedAt = arrivedAt + DWELL_MS;
      const visitId = createIdFactory(fixedClock(arrivedAt), rng).next();

      pending.push({
        id: visitId,
        userId: persona.userId,
        placeId: chosen.id,
        visitDay: day,
        arrivedAt,
        countedAt,
      });

      let set = knownSetByPersona.get(persona.userId);
      let list = knownByPersona.get(persona.userId);
      if (set === undefined || list === undefined) {
        set = new Set();
        list = [];
        knownSetByPersona.set(persona.userId, set);
        knownByPersona.set(persona.userId, list);
      }
      if (!set.has(chosen.id)) {
        set.add(chosen.id);
        list.push(chosen.id);
      }
    }
  }

  if (pending.length > 0) {
    const insertVisit = h.sqlite.prepare(
      `INSERT INTO visits (
         id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
         status, method, meal_id, comment_hidden, spoofed, is_mock, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'counted', 'auto', NULL, 0, 0, 1, ?)`,
    );
    const writeAll = h.sqlite.transaction(() => {
      for (const v of pending) {
        insertVisit.run(
          v.id,
          v.userId,
          v.placeId,
          v.visitDay,
          v.arrivedAt,
          v.arrivedAt,
          v.countedAt,
          v.arrivedAt,
        );
      }
    });
    writeAll();
  }

  return { days, visits: pending.length };
}

export function scheduleNextMockUpkeep(runner: JobRunner, now: number): string {
  const today = taipeiDay(now);
  const todayAtRun = taipeiTimeAt(today, MOCK_UPKEEP_MINUTE_OF_DAY);
  const targetDay = now < todayAtRun ? today : addDays(today, 1);
  const runAt = taipeiTimeAt(targetDay, MOCK_UPKEEP_MINUTE_OF_DAY);

  return runner.schedule(
    MOCK_UPKEEP_JOB_KIND,
    runAt,
    { day: targetDay },
    { dedupeKey: `${MOCK_UPKEEP_JOB_KIND}:${targetDay}` },
  );
}

export function registerMockUpkeepJob(runner: JobRunner, deps: MockUpkeepJobDeps): void {
  runner.register(MOCK_UPKEEP_JOB_KIND, (_payload, info) => {
    runMockUpkeep(deps.h, { now: info.now, seed: deps.seed });
    const towns = deps.h.sqlite.prepare('SELECT id FROM towns').all() as Array<{ id: string }>;
    for (const town of towns) {
      recomputeTownStats(deps.h, town.id, info.now, { includeMock: true });
    }
    scheduleNextMockUpkeep(runner, info.now);
  });

  if (deps.scheduleOnBoot) {
    runner.onBoot(() => {
      scheduleNextMockUpkeep(runner, deps.clock.now());
    });
  }
}
