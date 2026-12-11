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
const MORNING_SAMPLE_END = Date.parse('2026-12-08T09:00:00+08:00');
const LUNCH_START = Date.parse('2026-12-08T11:30:00+08:00');
const LUNCH_END = Date.parse('2026-12-08T12:30:00+08:00');
const EVENING_BOUNDARY = Date.parse('2026-12-08T22:40:00+08:00');
const LATE_END = Date.parse('2026-12-08T23:05:00+08:00');
const NIGHT_MORNING = Date.parse('2026-12-09T06:50:00+08:00');
const MORNING_BOUNDARY_END = Date.parse('2026-12-09T07:05:00+08:00');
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

    // Sample two daytime windows (breakfast and lunch slots) plus the
    // creation boundaries, instead of ticking the whole day minute by
    // minute: intent top-up and expiry are time-based, so clock jumps
    // between windows exercise the same paths.
    const samples: number[] = [];
    const sampleWindow = (at: number): void => {
      if (at % 60_000 !== 0) return;
      if (taipeiMinute(at) % 5 !== 0) return;
      samples.push(at);
      const active = activeStrangerIntentCount(h, at);
      expect(active).toBeGreaterThanOrEqual(MOCK_ACTIVE_INTENTS_MIN);
      expect(active).toBeLessThanOrEqual(MOCK_ACTIVE_INTENTS_MAX);
    };
    await tickFor(rig, START, START + 30 * 60_000, 60_000);
    await tickFor(rig, START + 30 * 60_000, MORNING_SAMPLE_END, 60_000, sampleWindow);
    // One jump tick lands at LUNCH_START and refills expired morning intents.
    await tickFor(rig, MORNING_SAMPLE_END, LUNCH_START, LUNCH_START - MORNING_SAMPLE_END);
    await tickFor(rig, LUNCH_START, LUNCH_END, 60_000, sampleWindow);
    // Every five minutes 08:05–09:00 and 11:35–12:30.
    expect(samples).toHaveLength(24);

    // Boundary ticks: intents may be created up to 22:45, never after, and
    // never before 07:00 (checked over every created row below).
    await tickFor(rig, LUNCH_END, EVENING_BOUNDARY, EVENING_BOUNDARY - LUNCH_END);
    await tickFor(rig, EVENING_BOUNDARY, LATE_END, 60_000);
    await tickFor(rig, LATE_END, NIGHT_MORNING, NIGHT_MORNING - LATE_END);
    await tickFor(rig, NIGHT_MORNING, MORNING_BOUNDARY_END, 60_000);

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
  }, 60_000);
});
