import {
  DWELL_MS,
  MOCK_UPKEEP_MAX_BACKFILL_DAYS,
  MOCK_UPKEEP_MINUTE_OF_DAY,
  addDays,
  expandWeek,
  fixedClock,
  taipeiDay,
  taipeiMinute,
  taipeiTimeAt,
  taipeiWeekday,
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
import { recomputeTownStats } from '../stats/job';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { createMutableClock } from '../visits/visits-rig.fixture';
import { MOCK_UPKEEP_JOB_KIND, runMockUpkeep, scheduleNextMockUpkeep } from './upkeep';

const SEED_NOW = Date.parse('2026-12-07T12:00:00+08:00');

interface VisitRow {
  id: string;
  user_id: string;
  place_id: string;
  visit_day: string;
  arrived_at: number;
  pressed_at: number | null;
  counted_at: number | null;
  status: string;
  method: string | null;
  meal_id: string | null;
  is_mock: number;
  created_at: number;
}

function makePublicCaller(h: DbHandle, clock: Clock) {
  const hub = new EventHub({ clock });
  const ctx: Context = {
    h,
    hub,
    presence: new PresenceStore({ clock }),
    clock,
    userId: null,
    guest: null,
    ip: '127.0.0.1',
    mockWorld: true,
    req: {} as Context['req'],
    res: {} as Context['res'],
  };
  return appRouter.createCaller(ctx);
}

function readVisitsAfter(h: DbHandle, minDay: string): VisitRow[] {
  return h.sqlite
    .prepare(
      `SELECT id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
              status, method, meal_id, is_mock, created_at
         FROM visits
        WHERE visit_day >= ?
        ORDER BY visit_day ASC, user_id ASC, place_id ASC, id ASC`,
    )
    .all(minDay) as VisitRow[];
}

describe('nightly mock upkeep (WP5.7)', () => {
  const handles: DbHandle[] = [];

  function makeSeededWorld(now = SEED_NOW): { h: DbHandle; townId: string } {
    const h = createTestDb();
    handles.push(h);
    seedBase(h);
    seedMock(h, { now, seed: MOCK_SEED });
    const town = h.sqlite.prepare('SELECT id FROM towns LIMIT 1').get() as { id: string };
    return { h, townId: town.id };
  }

  afterAll(() => {
    for (const h of handles) h.close();
  });

  it('determinism: two fresh worlds with the same seed and now produce identical upkeep rows', () => {
    const w1 = makeSeededWorld(SEED_NOW);
    const w2 = makeSeededWorld(SEED_NOW);
    const upkeepNow = taipeiTimeAt(addDays(taipeiDay(SEED_NOW), 3), 4 * 60 + 30);

    const r1 = runMockUpkeep(w1.h, { now: upkeepNow, seed: MOCK_SEED });
    const r2 = runMockUpkeep(w2.h, { now: upkeepNow, seed: MOCK_SEED });

    expect(r1).toEqual(r2);
    expect(r1.visits).toBeGreaterThan(0);
    const firstFillDay = r1.days[0]!;
    expect(readVisitsAfter(w1.h, firstFillDay)).toEqual(readVisitsAfter(w2.h, firstFillDay));
  });

  it('idempotency: running upkeep a second time at the same now adds 0 visits', () => {
    const { h } = makeSeededWorld(SEED_NOW);
    const upkeepNow = taipeiTimeAt(addDays(taipeiDay(SEED_NOW), 2), 4 * 60 + 30);

    const first = runMockUpkeep(h, { now: upkeepNow, seed: MOCK_SEED });
    expect(first.visits).toBeGreaterThan(0);
    const second = runMockUpkeep(h, { now: upkeepNow, seed: MOCK_SEED });
    expect(second.days).toEqual([]);
    expect(second.visits).toBe(0);
  });

  it('invariants: every new visit satisfies day range, hours, activeHours, uniqueness, and persona kind', () => {
    const { h } = makeSeededWorld(SEED_NOW);
    // Add a real user to verify upkeep never generates visits for real users.
    const realUserId = createRuntimeIds(fixedClock(SEED_NOW)).next();
    createUserWithProfile(h.sqlite, { id: realUserId, phone_e164: '+886944440001' });

    const beforeIds = new Set(
      (h.sqlite.prepare('SELECT id FROM visits').all() as Array<{ id: string }>).map((r) => r.id),
    );
    const upkeepNow = taipeiTimeAt(addDays(taipeiDay(SEED_NOW), 3), 4 * 60 + 30);
    const today = taipeiDay(upkeepNow);
    const yesterday = addDays(today, -1);

    const res = runMockUpkeep(h, { now: upkeepNow, seed: MOCK_SEED });
    expect(res.visits).toBeGreaterThan(0);
    expect(res.days.every((d) => d <= yesterday && d < today)).toBe(true);

    const allVisits = h.sqlite
      .prepare(
        `SELECT id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
                status, method, meal_id, is_mock, created_at
           FROM visits`,
      )
      .all() as VisitRow[];
    const added = allVisits.filter((v) => !beforeIds.has(v.id));
    expect(added.length).toBe(res.visits);

    const personaMap = new Map(
      (
        h.sqlite.prepare('SELECT user_id, kind, habits FROM mock_personas').all() as Array<{
          user_id: string;
          kind: string;
          habits: string;
        }>
      ).map((p) => [
        p.user_id,
        {
          kind: p.kind,
          habits: JSON.parse(p.habits) as { activeHours: [number, number] },
        },
      ]),
    );

    const hoursByPlace = new Map<string, Uint8Array>();
    const hoursRows = h.sqlite
      .prepare('SELECT place_id, weekday, open_min, close_min FROM place_hours')
      .all() as Array<{ place_id: string; weekday: number; open_min: number; close_min: number }>;
    const grouped = new Map<
      string,
      Array<{ weekday: number; openMin: number; closeMin: number }>
    >();
    for (const r of hoursRows) {
      const list = grouped.get(r.place_id) ?? [];
      list.push({ weekday: r.weekday, openMin: r.open_min, closeMin: r.close_min });
      grouped.set(r.place_id, list);
    }
    for (const [pid, list] of grouped) {
      hoursByPlace.set(pid, expandWeek(list));
    }

    const daySet = new Set(res.days);
    const seenTriple = new Set<string>();
    for (const v of added) {
      expect(daySet.has(v.visit_day)).toBe(true);
      expect(v.visit_day).not.toBe(today);
      expect(v.status).toBe('counted');
      expect(v.method).toBe('auto');
      expect(v.is_mock).toBe(1);
      expect(v.meal_id).toBeNull();
      expect(v.counted_at).toBe(v.arrived_at + DWELL_MS);
      expect(v.counted_at!).toBeLessThanOrEqual(upkeepNow);
      expect(v.visit_day).toBe(taipeiDay(v.arrived_at));

      // Unique per (user, place, day).
      const key = `${v.user_id}:${v.place_id}:${v.visit_day}`;
      expect(seenTriple.has(key)).toBe(false);
      seenTriple.add(key);

      // Only allowed personas (never real users or map strangers).
      expect(v.user_id).not.toBe(realUserId);
      const persona = personaMap.get(v.user_id);
      expect(persona).toBeDefined();
      expect(persona!.kind).not.toBe('stranger');

      // Arrival minute inside activeHours and place open hours that weekday.
      const arrMin = taipeiMinute(v.arrived_at);
      const [startMin, endMin] = persona!.habits.activeHours;
      const inActive =
        startMin <= endMin
          ? arrMin >= startMin && arrMin < endMin
          : arrMin >= startMin || arrMin < endMin;
      expect(inActive).toBe(true);

      const bitmap = hoursByPlace.get(v.place_id);
      if (bitmap !== undefined) {
        const wd = taipeiWeekday(v.arrived_at);
        expect(bitmap[wd * 1440 + arrMin]).toBe(1);
      }
    }
  });

  it('backfill cap: last mock visit 12 days ago fills only the last MOCK_UPKEEP_MAX_BACKFILL_DAYS days', () => {
    const { h } = makeSeededWorld(SEED_NOW);
    const upkeepNow = taipeiTimeAt(addDays(taipeiDay(SEED_NOW), 12), 4 * 60 + 30);
    const yesterday = addDays(taipeiDay(upkeepNow), -1);

    const res = runMockUpkeep(h, { now: upkeepNow, seed: MOCK_SEED });
    expect(res.days.length).toBe(MOCK_UPKEEP_MAX_BACKFILL_DAYS);
    expect(res.days[0]).toBe(addDays(yesterday, -(MOCK_UPKEEP_MAX_BACKFILL_DAYS - 1)));
    expect(res.days[res.days.length - 1]).toBe(yesterday);
  });

  it('acceptance: 10 days of upkeep keeps rank.places(hot) >= 5, while control without upkeep drops to 0', async () => {
    const withUpkeep = makeSeededWorld(SEED_NOW);
    const control = makeSeededWorld(SEED_NOW);

    let day10Now = SEED_NOW;
    for (let d = 1; d <= 10; d += 1) {
      day10Now = taipeiTimeAt(addDays(taipeiDay(SEED_NOW), d), 4 * 60 + 30);
      runMockUpkeep(withUpkeep.h, { now: day10Now, seed: MOCK_SEED });
      recomputeTownStats(withUpkeep.h, withUpkeep.townId, day10Now, { includeMock: true });
    }
    recomputeTownStats(control.h, control.townId, day10Now, { includeMock: true });

    const hotWithUpkeep = await makePublicCaller(withUpkeep.h, fixedClock(day10Now)).rank.places({
      townId: withUpkeep.townId,
      filter: 'hot',
    });
    const hotControl = await makePublicCaller(control.h, fixedClock(day10Now)).rank.places({
      townId: control.townId,
      filter: 'hot',
    });

    expect(hotWithUpkeep.items.length).toBeGreaterThanOrEqual(5);
    expect(hotControl.items.length).toBe(0);
  });

  it('scheduleNextMockUpkeep schedules at 03:50 Taipei with dedupe key mock.upkeep:<day>', () => {
    const h = createTestDb();
    handles.push(h);
    const before = taipeiTimeAt('2026-12-07', MOCK_UPKEEP_MINUTE_OF_DAY - 10);
    const clock = createMutableClock(before);
    const runner = createJobRunner({ h, clock, log: { warn: vi.fn() } });

    const job1 = scheduleNextMockUpkeep(runner, before);
    const job1Dup = scheduleNextMockUpkeep(runner, before + 60_000);
    expect(job1Dup).toBe(job1);

    const expectedToday = taipeiTimeAt('2026-12-07', MOCK_UPKEEP_MINUTE_OF_DAY);
    const row1 = h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key, status FROM jobs WHERE id = ?')
      .get(job1) as { kind: string; run_at: number; dedupe_key: string; status: string };
    expect(row1).toEqual({
      kind: MOCK_UPKEEP_JOB_KIND,
      run_at: expectedToday,
      dedupe_key: `${MOCK_UPKEEP_JOB_KIND}:2026-12-07`,
      status: 'pending',
    });

    const jobAfter = scheduleNextMockUpkeep(runner, expectedToday);
    const nextDay = addDays('2026-12-07', 1);
    const rowAfter = h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key, status FROM jobs WHERE id = ?')
      .get(jobAfter) as { kind: string; run_at: number; dedupe_key: string; status: string };
    expect(rowAfter).toEqual({
      kind: MOCK_UPKEEP_JOB_KIND,
      run_at: taipeiTimeAt(nextDay, MOCK_UPKEEP_MINUTE_OF_DAY),
      dedupe_key: `${MOCK_UPKEEP_JOB_KIND}:${nextDay}`,
      status: 'pending',
    });
  });
});
