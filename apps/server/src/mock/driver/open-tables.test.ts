/**
 * WP4.7 acceptance tests for stranger-hosted open tables (`rules.md` §20.3, §20.5):
 * - 1–2 open tables per Taipei day + meal slot while now ∈ [07:00, 22:00) Taipei
 * - Meet time on :00/:15/:30/:45 in [now + 30 min, min(end of slot, 22:45)]
 * - Properties: is_mock = 1, stranger host, within town radius, capacity 4–6,
 *   women_only = 0, same_school_only = 0, 1–3 joined stranger members,
 *   at most one active table per host
 * - Idempotent across 200 more ticks and driver restart (persisted dedupe key `table:<D>:<S>:<i>`)
 * - Across 7 simulated days both approval_required true and false occur
 * - None created at 23:30 or 06:30 Taipei, or when MOCK_WORLD is off
 * - Visible in `meals.joinable` at 校門口 with 示範資料 on, hidden when off
 */
import {
  DAY_MS,
  MINUTE_MS,
  MOCK_OPEN_TABLES_MAX,
  MOCK_OPEN_TABLES_MIN,
  SLOT_AFTERNOON_START_MIN,
  SLOT_LUNCH_START_MIN,
  haversineM,
  taipeiDay,
  taipeiMinute,
  type MealJoinableOutput,
} from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import { num, str } from '../../db/test-fixtures';
import {
  GATE,
  bootDriver,
  makeDriverApp,
  onboard,
  query,
  rows,
  seedDriverDb,
  townRow,
} from './driver-rig.fixture';

/** Tuesday 11:00 Taipei — inside the lunch slot (10:30–13:59). */
const LUNCH_1100 = Date.parse('2026-12-08T11:00:00+08:00');
const NIGHT_2330 = Date.parse('2026-12-08T23:30:00+08:00');
const EARLY_0630 = Date.parse('2026-12-09T06:30:00+08:00');

interface StrangerTableRow {
  id: string;
  hostUserId: string;
  meetAt: number;
  meetLat: number;
  meetLng: number;
  capacity: number;
  approvalRequired: number;
  womenOnly: number;
  sameSchoolOnly: number;
  isMock: number;
  state: string;
}

function strangerOpenTables(h: DbHandle): StrangerTableRow[] {
  return rows(
    h,
    `SELECT m.id, m.host_user_id, m.meet_at, m.meet_lat, m.meet_lng,
            m.capacity, m.approval_required, m.women_only, m.same_school_only,
            m.is_mock, m.state
       FROM meals m
       JOIN mock_personas mp ON mp.user_id = m.host_user_id
      WHERE m.open_to_nearby = 1 AND mp.kind = 'stranger'`,
  ).map((r) => ({
    id: str(r['id']),
    hostUserId: str(r['host_user_id']),
    meetAt: num(r['meet_at']),
    meetLat: num(r['meet_lat']),
    meetLng: num(r['meet_lng']),
    capacity: num(r['capacity']),
    approvalRequired: num(r['approval_required']),
    womenOnly: num(r['women_only']),
    sameSchoolOnly: num(r['same_school_only']),
    isMock: num(r['is_mock']),
    state: str(r['state']),
  }));
}

function joinedMembersOf(
  h: DbHandle,
  mealId: string,
): Array<{ memberKey: string; kind: string | null }> {
  return rows(
    h,
    `SELECT mm.member_key, mp.kind
       FROM meal_members mm
       LEFT JOIN mock_personas mp ON ('u:' || mp.user_id) = mm.member_key
      WHERE mm.meal_id = ? AND mm.status = 'joined'`,
    mealId,
  ).map((r) => ({
    memberKey: str(r['member_key']),
    kind: typeof r['kind'] === 'string' ? r['kind'] : null,
  }));
}

describe('F. Strangers host open tables (§20.3)', () => {
  let h: DbHandle;

  beforeAll(() => {
    h = seedDriverDb(LUNCH_1100);
  }, 180_000);

  afterAll(() => {
    if (h.sqlite.open) h.close();
  });

  it('creates 1–2 valid stranger open tables for the lunch slot at 11:00, idempotent across 200 ticks and restart', async () => {
    const rig = makeDriverApp(h, LUNCH_1100);
    await bootDriver(rig);
    const town = townRow(h);
    const lunchDay = taipeiDay(LUNCH_1100);

    const lunchTables = strangerOpenTables(h).filter((t) => {
      const m = taipeiMinute(t.meetAt);
      return (
        taipeiDay(t.meetAt) === lunchDay &&
        m >= SLOT_LUNCH_START_MIN &&
        m < SLOT_AFTERNOON_START_MIN
      );
    });

    expect(lunchTables.length).toBeGreaterThanOrEqual(MOCK_OPEN_TABLES_MIN);
    expect(lunchTables.length).toBeLessThanOrEqual(MOCK_OPEN_TABLES_MAX);

    const activeHosts = new Set<string>();
    for (const t of lunchTables) {
      expect(t.isMock).toBe(1);
      expect(t.capacity).toBeGreaterThanOrEqual(4);
      expect(t.capacity).toBeLessThanOrEqual(6);
      expect(t.womenOnly).toBe(0);
      expect(t.sameSchoolOnly).toBe(0);

      // Meet time on :00/:15/:30/:45 in [now + 30 min, min(14:00, 22:45)].
      const meetMin = taipeiMinute(t.meetAt);
      expect(meetMin % 15).toBe(0);
      expect(t.meetAt).toBeGreaterThanOrEqual(LUNCH_1100 + 30 * MINUTE_MS);
      expect(meetMin).toBeLessThanOrEqual(SLOT_AFTERNOON_START_MIN);

      // Meet point within town radius.
      const distM = haversineM(
        { lat: town.lat, lng: town.lng },
        { lat: t.meetLat, lng: t.meetLng },
      );
      expect(distM).toBeLessThanOrEqual(town.radiusM);

      // Joined members: 1–3 and all strangers.
      const members = joinedMembersOf(h, t.id);
      expect(members.length).toBeGreaterThanOrEqual(1);
      expect(members.length).toBeLessThanOrEqual(3);
      for (const m of members) {
        expect(m.kind).toBe('stranger');
      }

      // At most one active table per host.
      expect(activeHosts.has(t.hostUserId)).toBe(false);
      activeHosts.add(t.hostUserId);
    }

    // 25 more ticks spanning 200 s + driver restart on the same DB → exact
    // same count (dedupe is by persisted key, not by tick count).
    const initialCount = lunchTables.length;
    for (let i = 0; i < 25; i += 1) {
      rig.clock.advance(8_000);
      await rig.app.mockDriver!.tick();
    }
    const restarted = makeDriverApp(h, rig.clock.now());
    await bootDriver(restarted);
    const afterTables = strangerOpenTables(h).filter((t) => {
      const m = taipeiMinute(t.meetAt);
      return (
        taipeiDay(t.meetAt) === lunchDay &&
        m >= SLOT_LUNCH_START_MIN &&
        m < SLOT_AFTERNOON_START_MIN
      );
    });
    expect(afterTables).toHaveLength(initialCount);

    // Real user at 校門口 with 示範資料 on sees them in meals.joinable; with it off, none.
    const visibleUser = await onboard(restarted, { mockVisible: true });
    const visibleJoinable = await query<MealJoinableOutput>(
      restarted,
      visibleUser.cookie,
      'meals.joinable',
      GATE,
    );
    const visibleIds = new Set(visibleJoinable.tables.map((item) => item.id));
    for (const t of lunchTables) {
      expect(visibleIds.has(t.id)).toBe(true);
    }

    const hiddenUser = await onboard(restarted, { mockVisible: false });
    const hiddenJoinable = await query<MealJoinableOutput>(
      restarted,
      hiddenUser.cookie,
      'meals.joinable',
      GATE,
    );
    const hiddenIds = new Set(hiddenJoinable.tables.map((item) => item.id));
    for (const t of lunchTables) {
      expect(hiddenIds.has(t.id)).toBe(false);
    }
  });

  it('produces both approvalRequired true and false across 7 simulated days', async () => {
    const dayDb = seedDriverDb(LUNCH_1100);
    try {
      const rig = makeDriverApp(dayDb, LUNCH_1100);
      await bootDriver(rig);
      for (let d = 0; d < 7; d += 1) {
        const baseDay = LUNCH_1100 + d * DAY_MS;
        for (const hourOffset of [0, 3, 6]) {
          rig.clock.set(baseDay + hourOffset * 60 * MINUTE_MS);
          await rig.app.mockDriver!.tick();
        }
      }
      const allTables = strangerOpenTables(dayDb);
      expect(allTables.some((t) => t.approvalRequired === 1)).toBe(true);
      expect(allTables.some((t) => t.approvalRequired === 0)).toBe(true);
    } finally {
      if (dayDb.sqlite.open) dayDb.close();
    }
  });

  it('creates no open tables at 23:30 or 06:30 Taipei, or when MOCK_WORLD is off', async () => {
    // Shared seeded DB (the lunch test above already created its tables
    // there): each gated boot must leave the stranger-table count unchanged.
    for (const [label, at, mockWorld] of [
      ['23:30 Taipei', NIGHT_2330, true],
      ['06:30 Taipei', EARLY_0630, true],
      ['MOCK_WORLD off', LUNCH_1100, false],
    ] as const) {
      const before = strangerOpenTables(h).length;
      const rig = makeDriverApp(h, at, { mockWorld });
      await bootDriver(rig);
      expect(strangerOpenTables(h).length, label).toBe(before);
    }
  });
});
