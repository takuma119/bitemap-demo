/**
 * §20.3/§20.5 movement acceptance tests: only the 30 map strangers write
 * presence fixes, at most one per `MOCK_FIX_INTERVAL_MS`, at walking speed,
 * inside the town, with pauses, never at night, and as a pure function of
 * (seed, persona, time) so restarts and clock jumps agree.
 */
import {
  MOCK_FIX_INTERVAL_MS,
  MOCK_PAUSE_MAX_MS,
  MOCK_PAUSE_MIN_MS,
  MOCK_STRANGER_COUNT,
  haversineM,
  taipeiMinute,
} from '@bitemap/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../../db';
import {
  NOW,
  addUser,
  bootDriver,
  capturePresence,
  enterFix,
  makeDriverApp,
  personas,
  seedDriverDb,
  signIn,
  snapshot,
  tickFor,
  townRow,
  type DriverRig,
  type RecordedFix,
} from './driver-rig.fixture';

const DAY = '2026-12-08';
const MORNING = Date.parse(`${DAY}T09:00:00+08:00`);
const MORNING_END = Date.parse(`${DAY}T10:30:00+08:00`);
const NIGHT_START = Date.parse('2026-12-07T22:30:00+08:00');
const NIGHT_END = Date.parse('2026-12-08T07:30:00+08:00');
/** Tick step for the walking-speed window: 30 s still resolves 5–30 min pauses. */
const WALK_STEP_MS = 30_000;

let h: DbHandle;
let strangerIds: string[];
let nonStrangerIds: string[];
let town: ReturnType<typeof townRow>;

const rigs: DriverRig[] = [];
const restores: Array<() => void> = [];

beforeAll(() => {
  h = seedDriverDb();
  const strangers = personas(h, 'stranger');
  expect(strangers).toHaveLength(MOCK_STRANGER_COUNT);
  strangerIds = strangers.map((persona) => persona.userId);
  nonStrangerIds = [...personas(h, 'friend'), ...personas(h, 'history')].map(
    (persona) => persona.userId,
  );
  town = townRow(h);
}, 180_000);

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  // The apps are in-memory `inject` instances with no listening socket; the
  // stub's `stop()` throws, so teardown only drops them (the DB is shared).
  rigs.splice(0);
});

afterAll(() => {
  if (h.sqlite.open) h.close();
});

function newRig(startMs: number): DriverRig {
  const rig = makeDriverApp(h, startMs);
  rigs.push(rig);
  return rig;
}

function byUser(fixes: readonly RecordedFix[]): Map<string, RecordedFix[]> {
  const map = new Map<string, RecordedFix[]>();
  for (const fix of fixes) {
    const list = map.get(fix.userId) ?? [];
    list.push(fix);
    map.set(fix.userId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.receivedAt - b.receivedAt);
  return map;
}

function inWindow(fixes: readonly RecordedFix[], from: number, to: number): RecordedFix[] {
  return fixes.filter((fix) => fix.receivedAt >= from && fix.receivedAt <= to);
}

describe('§20.3 movement', () => {
  it('records fixes only for the 30 map strangers', async () => {
    const rig = newRig(NOW);
    const cap = capturePresence(rig.clock);
    restores.push(() => cap.restore());

    await bootDriver(rig);
    await tickFor(rig, NOW, NOW + 2 * 60_000, MOCK_FIX_INTERVAL_MS);

    expect(cap.fixes.length).toBeGreaterThan(0);
    const strangerSet = new Set(strangerIds);
    for (const fix of cap.fixes) expect(strangerSet.has(fix.userId)).toBe(true);

    // Sanity: the seed really has non-strangers that could have been moved.
    expect(nonStrangerIds.length).toBeGreaterThan(0);
    const recorded = new Set(cap.fixes.map((fix) => fix.userId));
    for (const id of nonStrangerIds) expect(recorded.has(id)).toBe(false);
  }, 60_000);

  it('sends at most one fix per stranger per MOCK_FIX_INTERVAL_MS', async () => {
    const rig = newRig(NOW);
    const cap = capturePresence(rig.clock);
    restores.push(() => cap.restore());

    await bootDriver(rig);
    // 1 s ticks over 2 minutes: sub-interval ticks must not record a second fix.
    await tickFor(rig, NOW, NOW + 2 * 60_000, 1_000);

    expect(cap.fixes.length).toBeGreaterThan(0);
    for (const fixes of byUser(cap.fixes).values()) {
      for (let index = 1; index < fixes.length; index += 1) {
        const previous = fixes[index - 1]!;
        const current = fixes[index]!;
        expect(current.receivedAt - previous.receivedAt).toBeGreaterThanOrEqual(
          MOCK_FIX_INTERVAL_MS,
        );
      }
    }
  }, 60_000);

  it('walks at most 1.6 m/s, stays in town, and pauses 5–30 minutes', async () => {
    const rig = newRig(MORNING);
    const cap = capturePresence(rig.clock);
    restores.push(() => cap.restore());

    await bootDriver(rig);
    await tickFor(rig, MORNING, MORNING_END, WALK_STEP_MS);

    const fixes = inWindow(cap.fixes, MORNING, MORNING_END);
    expect(fixes.length).toBeGreaterThanOrEqual(strangerIds.length);

    for (const fix of fixes) {
      expect(haversineM(fix, town)).toBeLessThanOrEqual(town.radiusM + 50);
    }

    for (const personFixes of byUser(fixes).values()) {
      // Speed between consecutive fixes.
      for (let index = 1; index < personFixes.length; index += 1) {
        const previous = personFixes[index - 1]!;
        const current = personFixes[index]!;
        const deltaMs = current.receivedAt - previous.receivedAt;
        expect(deltaMs).toBeGreaterThan(0);
        const speed = haversineM(previous, current) / (deltaMs / 1_000);
        expect(speed).toBeLessThanOrEqual(1.6);
      }

      // Stationary runs: identical consecutive positions.
      const runs: Array<{ start: number; end: number }> = [];
      let runStart = 0;
      for (let index = 1; index < personFixes.length; index += 1) {
        const previous = personFixes[index - 1]!;
        const current = personFixes[index]!;
        if (previous.lat === current.lat && previous.lng === current.lng) continue;
        runs.push({ start: runStart, end: index - 1 });
        runStart = index;
      }
      runs.push({ start: runStart, end: personFixes.length - 1 });

      const pauses = runs
        .map((run) => ({
          first: personFixes[run.start]!,
          last: personFixes[run.end]!,
          duration: personFixes[run.end]!.receivedAt - personFixes[run.start]!.receivedAt,
        }))
        .filter((run) => run.duration > 0);

      expect(pauses.length).toBeGreaterThanOrEqual(1);
      // Sampled at WALK_STEP_MS, a measured pause can lose up to one step at
      // each end (first/last fix inside the true pause); allow for that.
      expect(
        pauses.some(
          (pause) =>
            pause.duration >= MOCK_PAUSE_MIN_MS - 2 * WALK_STEP_MS - 2 * MOCK_FIX_INTERVAL_MS,
        ),
      ).toBe(true);
      for (const pause of pauses) {
        const touchesEdge =
          pause.first.receivedAt <= MORNING + WALK_STEP_MS + MOCK_FIX_INTERVAL_MS ||
          pause.last.receivedAt >= MORNING_END - WALK_STEP_MS - MOCK_FIX_INTERVAL_MS;
        if (touchesEdge) continue;
        expect(pause.duration).toBeLessThanOrEqual(MOCK_PAUSE_MAX_MS + 10_000);
      }
    }
  }, 120_000);

  it('records no fix and shows no persona ghost from 23:00 to 07:00', async () => {
    const rig = newRig(NIGHT_START);
    const cap = capturePresence(rig.clock);
    restores.push(() => cap.restore());

    const viewer = addUser(h, { displayName: '夜貓' });
    const cookie = await signIn(rig, viewer);
    expect((await enterFix(rig, cookie)).statusCode).toBe(200);

    await bootDriver(rig);
    const samples: number[] = [];
    const sampleNight = async (at: number): Promise<void> => {
      const minute = taipeiMinute(at);
      const night = minute >= 23 * 60 || minute < 7 * 60;
      if (!night) return;
      samples.push(at);
      expect((await enterFix(rig, cookie)).statusCode).toBe(200);
      const snap = await snapshot(rig, cookie);
      expect(snap.ghosts).toHaveLength(0);
    };
    // Fine steps around the 23:00 / 07:00 boundaries, coarse steps deep in
    // the night: the window logic only changes at those boundaries.
    const eveningEnd = NIGHT_START + 35 * 60_000;
    const morningStart = Date.parse('2026-12-08T06:55:00+08:00');
    await tickFor(rig, NIGHT_START, eveningEnd, 60_000, sampleNight);
    await tickFor(rig, eveningEnd, morningStart, 30 * 60_000, sampleNight);
    await tickFor(rig, morningStart, NIGHT_END, 60_000, sampleNight);

    // Night samples: 23:00–23:05 (6) + every 30 min through the night (15)
    // + 06:56–06:59 (4) = 25, none with a ghost.
    expect(samples.length).toBe(25);

    const strangerSet = new Set(strangerIds);
    for (const fix of cap.fixes) {
      if (!strangerSet.has(fix.userId)) continue;
      const minute = taipeiMinute(fix.receivedAt);
      expect(minute >= 23 * 60 || minute < 7 * 60).toBe(false);
    }
  }, 120_000);

  it('shows at least five persona ghosts at noon and keeps them after 11 minutes', async () => {
    const rig = newRig(NOW);
    const viewer = addUser(h, { displayName: '中午路人' });
    const cookie = await signIn(rig, viewer);
    expect((await enterFix(rig, cookie)).statusCode).toBe(200);

    await bootDriver(rig);
    const first = await snapshot(rig, cookie);
    expect(first.ghosts.length).toBeGreaterThanOrEqual(5);

    await tickFor(rig, NOW, NOW + 11 * 60_000, WALK_STEP_MS);
    const second = await snapshot(rig, cookie);
    expect(second.ghosts.length).toBeGreaterThanOrEqual(5);
    rig.app.mockDriver!.stop();
  }, 60_000);

  it('is deterministic for two identically seeded databases', async () => {
    const other = seedDriverDb();
    try {
      const rigA = newRig(NOW);
      const capA = capturePresence(rigA.clock);
      await bootDriver(rigA);
      await tickFor(rigA, NOW, NOW + 3 * 60_000, MOCK_FIX_INTERVAL_MS);
      capA.restore();

      const rigB = makeDriverApp(other, NOW);
      const capB = capturePresence(rigB.clock);
      await bootDriver(rigB);
      await tickFor(rigB, NOW, NOW + 3 * 60_000, MOCK_FIX_INTERVAL_MS);
      capB.restore();

      const sequence = (fixes: readonly RecordedFix[]) => {
        const map = new Map<string, Array<[number, number, number]>>();
        for (const [userId, personFixes] of byUser(fixes)) {
          map.set(
            userId,
            personFixes.map((fix) => [fix.lat, fix.lng, fix.receivedAt]),
          );
        }
        return map;
      };
      expect(sequence(capB.fixes)).toEqual(sequence(capA.fixes));
    } finally {
      other.close();
    }
  }, 120_000);

  it('gives the same position after a clock jump as after continuous ticks', async () => {
    const target = NOW + 10 * 60_000;

    const rigA = newRig(NOW);
    const capA = capturePresence(rigA.clock);
    await bootDriver(rigA);
    await tickFor(rigA, NOW, target, WALK_STEP_MS);
    capA.restore();
    const latestA = new Map<string, RecordedFix>();
    for (const fix of capA.fixes) latestA.set(fix.userId, fix);

    const rigB = newRig(NOW);
    const capB = capturePresence(rigB.clock);
    await bootDriver(rigB);
    rigB.clock.set(target);
    await rigB.app.mockDriver!.tick();
    capB.restore();
    const latestB = new Map<string, RecordedFix>();
    for (const fix of capB.fixes) latestB.set(fix.userId, fix);

    expect(latestA.size).toBeGreaterThan(0);
    for (const [userId, fixA] of latestA) {
      const fixB = latestB.get(userId);
      expect(fixB, userId).toBeDefined();
      if (fixB === undefined) continue;
      expect(fixA.receivedAt).toBe(target);
      expect(fixB.receivedAt).toBe(target);
      expect(fixB.lat).toBeCloseTo(fixA.lat, 9);
      expect(fixB.lng).toBeCloseTo(fixA.lng, 9);
    }
  }, 60_000);
});
