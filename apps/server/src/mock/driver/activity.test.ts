/**
 * §20.3/§20.5 activity acceptance tests: strangers hold 4–8 active intents in
 * the daytime, each one on the real §7 grid (45–120 min ahead, nearby, 1–3
 * seats, a food the slot allows), none outside 07:00–22:45, and the driver
 * never ends a real user's intent.
 */
import {
  MOCK_ACTIVE_INTENTS_MAX,
  MOCK_ACTIVE_INTENTS_MIN,
  MOCK_INTENT_FOODS_BY_SLOT,
  MOCK_INTENT_LEAD_MAX_MS,
  MOCK_INTENT_LEAD_MIN_MS,
  isValidIntentUntil,
  taipeiMinute,
} from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import { num, str } from '../../db/test-fixtures';
import { slotForMinute } from '../../places/browse';
import {
  activeStrangerIntentCount,
  addIntent,
  addUser,
  bootDriver,
  makeDriverApp,
  row,
  rows,
  seedDriverDb,
  tickFor,
  type DriverRig,
} from './driver-rig.fixture';

const START = Date.parse('2026-12-08T07:30:00+08:00');
const NOON_END = Date.parse('2026-12-08T22:00:00+08:00');
const LATE_END = Date.parse('2026-12-08T23:30:00+08:00');
const NIGHT_START = Date.parse('2026-12-09T05:00:00+08:00');
const NIGHT_END = Date.parse('2026-12-09T07:00:00+08:00');
const DAY_START_MIN = 7 * 60;
const LAST_INTENT_MIN = 22 * 60 + 45;

let h: DbHandle;
const rigs: DriverRig[] = [];

beforeAll(() => {
  h = seedDriverDb();
}, 180_000);

afterAll(() => {
  if (h.sqlite.open) h.close();
});

function newRig(startMs: number): DriverRig {
  const rig = makeDriverApp(h, startMs);
  rigs.push(rig);
  return rig;
}

describe('§20.3 stranger intents', () => {
  it('keeps 4–8 active intents in the daytime and only valid ones', async () => {
    const rig = newRig(START);
    const realUser = addUser(h, { displayName: '真實約飯者' });
    const realIntent = addIntent(h, realUser, {
      foodKey: 'curry',
      untilAt: START + 6 * 3_600_000,
      at: START - 60_000,
    });

    await bootDriver(rig);

    const samples: number[] = [];
    await tickFor(rig, START, NOON_END, 30_000, (at) => {
      if (at % 60_000 !== 0) return;
      const minute = taipeiMinute(at);
      if (minute < 8 * 60 || minute > 20 * 60 + 30 || minute % 5 !== 0) return;
      samples.push(at);
      const active = activeStrangerIntentCount(h, at);
      expect(active).toBeGreaterThanOrEqual(MOCK_ACTIVE_INTENTS_MIN);
      expect(active).toBeLessThanOrEqual(MOCK_ACTIVE_INTENTS_MAX);
    });
    // Every five minutes from 08:00 through 20:30.
    expect(samples).toHaveLength(151);

    // Boundary ticks: intents may be created up to 22:45, never after.
    await tickFor(rig, NOON_END, LATE_END, 30_000);
    rig.clock.set(NIGHT_START);
    await tickFor(rig, NIGHT_START, NIGHT_END, 30_000);

    const created = rows(
      h,
      `SELECT i.*
         FROM intents i
         JOIN mock_personas m ON m.user_id = i.user_id
        WHERE m.kind = 'stranger'`,
    );
    expect(created.length).toBeGreaterThan(0);

    for (const createdIntent of created) {
      const createdAt = num(createdIntent['created_at']);
      const untilAt = num(createdIntent['until_at']);
      const seats = num(createdIntent['seats']);
      const audience = str(createdIntent['audience']);
      const food = str(createdIntent['food_key']);
      const lead = untilAt - createdAt;

      expect(audience).toBe('nearby');
      expect(seats).toBeGreaterThanOrEqual(1);
      expect(seats).toBeLessThanOrEqual(3);
      expect(isValidIntentUntil(createdAt, untilAt)).toBe(true);
      expect(lead).toBeGreaterThanOrEqual(MOCK_INTENT_LEAD_MIN_MS);
      expect(lead).toBeLessThanOrEqual(MOCK_INTENT_LEAD_MAX_MS);

      const minute = taipeiMinute(createdAt);
      expect(minute).toBeGreaterThanOrEqual(DAY_START_MIN);
      expect(minute).toBeLessThanOrEqual(LAST_INTENT_MIN);

      const slot = slotForMinute(minute).slot;
      const allowed: readonly string[] = MOCK_INTENT_FOODS_BY_SLOT[slot];
      expect(allowed).toContain(food);
    }

    // A real user's active intent survives every driver step untouched.
    const realRow = row(h, 'SELECT ended_at, until_at FROM intents WHERE id = ?', realIntent);
    expect(realRow['ended_at']).toBeNull();
    expect(num(realRow['until_at'])).toBe(START + 6 * 3_600_000);
  }, 240_000);
});
