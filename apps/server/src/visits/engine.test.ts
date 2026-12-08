import {
  DEMO_DWELL_MS,
  DWELL_MS,
  DWELL_TICK_MS,
  ENTER_RADIUS_M,
  GAP_LIMIT_MS,
  OUT_LIMIT_MS,
  haversineM,
} from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  INITIAL_ENGINE_STATE,
  step,
  type EngineConfig,
  type EngineEffect,
  type EngineEvent,
  type EnginePlace,
  type EngineState,
} from './engine';
import { ORIGIN, at, mulberry32 } from './visits-rig.fixture';

interface ScheduledEvent {
  now: number;
  event: EngineEvent;
  /** Lower priority runs first when two events share the same `now`. */
  order: number;
}

interface RecordedEffect {
  now: number;
  effect: EngineEffect;
}

function makePlace(id: string, eastM = 0, northM = 0, stampedToday = false): EnginePlace {
  const pos = at(ORIGIN, eastM, northM);
  return { id, lat: pos.lat, lng: pos.lng, stampedToday };
}

function fixEvent(
  eastM: number,
  northM: number,
  places: readonly EnginePlace[],
  opts: { accuracy?: number; navPlaceId?: string | null } = {},
): EngineEvent {
  const pos = at(ORIGIN, eastM, northM);
  return {
    kind: 'fix',
    lat: pos.lat,
    lng: pos.lng,
    accuracy: opts.accuracy ?? 10,
    places,
    navPlaceId: opts.navPlaceId ?? null,
  };
}

/**
 * Feeds a timeline of events in time order (fixes before ticks/actions when
 * timestamps tie) and collects every `(now, effect)` pair.
 */
function runTimeline(
  events: readonly ScheduledEvent[],
  opts: {
    dwellMs?: number;
    tickIntervalMs?: number | null;
    tickEndMs?: number;
    initialState?: EngineState;
  } = {},
): { state: EngineState; effects: RecordedEffect[] } {
  const config: EngineConfig = { dwellMs: opts.dwellMs ?? DWELL_MS };
  const tickInterval = opts.tickIntervalMs === undefined ? DWELL_TICK_MS : opts.tickIntervalMs;
  const maxEventNow = events.reduce((max, e) => Math.max(max, e.now), 0);
  const tickEnd = opts.tickEndMs ?? maxEventNow;

  const all: ScheduledEvent[] = [...events];
  if (tickInterval !== null) {
    for (let t = 0; t <= tickEnd; t += tickInterval) {
      all.push({ now: t, event: { kind: 'tick' }, order: 1 });
    }
  }
  all.sort((a, b) => a.now - b.now || a.order - b.order);

  let state: EngineState = opts.initialState ?? INITIAL_ENGINE_STATE;
  const effects: RecordedEffect[] = [];
  for (const item of all) {
    const out = step(state, item.event, item.now, config);
    state = out.state;
    for (const effect of out.effects) {
      effects.push({ now: item.now, effect });
    }
  }
  return { state, effects };
}

function s(seconds: number): number {
  return seconds * 1_000;
}

describe('visits arrival engine (step)', () => {
  it('1. stationary dwell enters at 30 s with arrivedAt=0 and auto-counts at 180 s', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      // t = 0, 15, 30 s around 10 m north (±3 m jitter, pairwise ≤ 25 m)
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(2, 12, places), order: 0 },
      { now: s(30), event: fixEvent(-2, 8, places), order: 0 },
    ];
    for (let t = 45; t <= 240; t += 15) {
      events.push({ now: s(t), event: fixEvent(5, 10, places), order: 0 });
    }

    const { effects } = runTimeline(events);

    const enters = effects.filter((e) => e.effect.kind === 'enter');
    expect(enters).toEqual([
      { now: s(30), effect: { kind: 'enter', placeId: 'p1', arrivedAt: 0, nav: false } },
    ]);

    const counts = effects.filter((e) => e.effect.kind === 'count');
    expect(counts).toEqual([
      {
        now: s(180),
        effect: { kind: 'count', placeId: 'p1', countedAt: DWELL_MS, method: 'auto' },
      },
    ]);

    expect(effects.filter((e) => e.now > s(180))).toEqual([]);
  });

  it('2. press at 30 s does not count early and yields method manual at 180 s', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(1, 11, places), order: 0 },
      { now: s(30), event: fixEvent(-1, 9, places), order: 0 },
      { now: s(30), event: { kind: 'press' }, order: 2 },
    ];
    for (let t = 45; t <= 210; t += 15) {
      events.push({ now: s(t), event: fixEvent(0, 10, places), order: 0 });
    }

    const { effects } = runTimeline(events);

    const presses = effects.filter((e) => e.effect.kind === 'press');
    expect(presses).toEqual([{ now: s(30), effect: { kind: 'press', placeId: 'p1', at: s(30) } }]);

    const counts = effects.filter((e) => e.effect.kind === 'count');
    expect(counts).toEqual([
      {
        now: s(180),
        effect: { kind: 'count', placeId: 'p1', countedAt: DWELL_MS, method: 'manual' },
      },
    ]);
  });

  it('3. continuously outside exit radius from 100 s voids at 160 s, not 155 s, never counts', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(0, 10, places), order: 0 },
      { now: s(30), event: fixEvent(0, 10, places), order: 0 },
      { now: s(45), event: fixEvent(0, 10, places), order: 0 },
      { now: s(60), event: fixEvent(0, 10, places), order: 0 },
      { now: s(75), event: fixEvent(0, 10, places), order: 0 },
      { now: s(90), event: fixEvent(0, 10, places), order: 0 },
    ];
    for (let t = 100; t <= 170; t += 5) {
      events.push({ now: s(t), event: fixEvent(0, 150, places), order: 0 });
    }

    const { effects } = runTimeline(events, { tickEndMs: s(200) });

    const voids = effects.filter((e) => e.effect.kind === 'void');
    expect(voids).toEqual([
      {
        now: s(100) + OUT_LIMIT_MS,
        effect: { kind: 'void', placeId: 'p1', at: s(100) + OUT_LIMIT_MS, reason: 'out' },
      },
    ]);
    expect(effects.filter((e) => e.effect.kind === 'void' && e.now <= s(155))).toEqual([]);
    expect(effects.filter((e) => e.effect.kind === 'count')).toEqual([]);
  });

  it('4. single spike to 150 m at 90 s then back within 30 m counts at 180 s with no void', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(0, 10, places), order: 0 },
      { now: s(30), event: fixEvent(0, 10, places), order: 0 },
      { now: s(45), event: fixEvent(0, 10, places), order: 0 },
      { now: s(60), event: fixEvent(0, 10, places), order: 0 },
      { now: s(75), event: fixEvent(0, 10, places), order: 0 },
      { now: s(90), event: fixEvent(0, 150, places), order: 0 },
    ];
    for (let t = 105; t <= 195; t += 15) {
      events.push({ now: s(t), event: fixEvent(0, 15, places), order: 0 });
    }

    const { effects } = runTimeline(events);

    expect(effects.filter((e) => e.effect.kind === 'void')).toEqual([]);
    expect(effects.filter((e) => e.effect.kind === 'count')).toEqual([
      {
        now: s(180),
        effect: { kind: 'count', placeId: 'p1', countedAt: DWELL_MS, method: 'auto' },
      },
    ]);
  });

  it('5. fixes stopping after 50 s voids by gap at 170 s, not 165 s', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(0, 10, places), order: 0 },
      { now: s(30), event: fixEvent(0, 10, places), order: 0 },
      { now: s(50), event: fixEvent(0, 10, places), order: 0 },
    ];

    const { effects } = runTimeline(events, { tickEndMs: s(200) });

    const voids = effects.filter((e) => e.effect.kind === 'void');
    expect(voids).toEqual([
      {
        now: s(50) + GAP_LIMIT_MS,
        effect: { kind: 'void', placeId: 'p1', at: s(50) + GAP_LIMIT_MS, reason: 'gap' },
      },
    ]);
    expect(effects.filter((e) => e.effect.kind === 'void' && e.now <= s(165))).toEqual([]);
    expect(effects.filter((e) => e.effect.kind === 'count')).toEqual([]);
  });

  it('6. 80 m-accuracy fixes never enter, but keep an active dwelling session alive', () => {
    const P = makePlace('p1');
    const places = [P];

    // Part A: only inaccurate fixes for 10 minutes → never enter
    const inaccurateOnly: ScheduledEvent[] = [];
    for (let t = 0; t <= 600; t += 15) {
      inaccurateOnly.push({
        now: s(t),
        event: fixEvent(0, 0, places, { accuracy: 80 }),
        order: 0,
      });
    }
    const resA = runTimeline(inaccurateOnly);
    expect(resA.effects.filter((e) => e.effect.kind === 'enter')).toEqual([]);

    // Part B: enter with accurate fixes, then only 80 m-accuracy fixes every 15 s → counts at 180 s
    const keepAlive: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(15), event: fixEvent(0, 10, places), order: 0 },
      { now: s(30), event: fixEvent(0, 10, places), order: 0 },
    ];
    for (let t = 45; t <= 195; t += 15) {
      keepAlive.push({
        now: s(t),
        event: fixEvent(0, 10, places, { accuracy: 80 }),
        order: 0,
      });
    }
    const resB = runTimeline(keepAlive);
    expect(resB.effects.filter((e) => e.effect.kind === 'void')).toEqual([]);
    expect(resB.effects.filter((e) => e.effect.kind === 'count')).toEqual([
      {
        now: s(180),
        effect: { kind: 'count', placeId: 'p1', countedAt: DWELL_MS, method: 'auto' },
      },
    ]);
  });

  it('7. stampedToday: true on P prevents entry', () => {
    const P = makePlace('p1', 0, 0, true);
    const places = [P];
    const events: ScheduledEvent[] = [];
    for (let t = 0; t <= 300; t += 15) {
      events.push({ now: s(t), event: fixEvent(0, 5, places), order: 0 });
    }
    const { effects } = runTimeline(events);
    expect(effects).toEqual([]);
  });

  it('8. demo ×16 navigating to P enters at 5 s and counts at 11_250 ms', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places, { navPlaceId: 'p1' }), order: 0 },
      { now: s(5), event: fixEvent(0, 10, places, { navPlaceId: 'p1' }), order: 0 },
    ];

    const { effects } = runTimeline(events, {
      dwellMs: DEMO_DWELL_MS,
      tickIntervalMs: 1_000,
      tickEndMs: s(20),
    });

    expect(effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: s(5), effect: { kind: 'enter', placeId: 'p1', arrivedAt: 0, nav: true } },
    ]);
    const counts = effects.filter((e) => e.effect.kind === 'count');
    expect(counts).toEqual([
      {
        now: s(12),
        effect: { kind: 'count', placeId: 'p1', countedAt: DEMO_DWELL_MS, method: 'auto' },
      },
    ]);
  });

  it('9. navigating to P then skip at 20 s emits skip and never counts', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places, { navPlaceId: 'p1' }), order: 0 },
      { now: s(5), event: fixEvent(0, 10, places, { navPlaceId: 'p1' }), order: 0 },
      { now: s(20), event: { kind: 'skip' }, order: 2 },
    ];
    for (let t = 30; t <= 300; t += 15) {
      events.push({ now: s(t), event: fixEvent(0, 10, places, { navPlaceId: 'p1' }), order: 0 });
    }

    const { effects } = runTimeline(events);

    expect(effects.filter((e) => e.effect.kind === 'skip')).toEqual([
      { now: s(20), effect: { kind: 'skip', placeId: 'p1', at: s(20) } },
    ]);
    expect(effects.filter((e) => e.effect.kind === 'count')).toEqual([]);
  });

  it('10. two places 30 m apart: nearest wins, nav target wins when in radius', () => {
    const A = makePlace('a', 0, 0);
    const B = makePlace('b', 30, 0);
    const places = [A, B];

    // 10 m east of A (10 m from A, 20 m from B) → enters A
    const resA = runTimeline([
      { now: s(0), event: fixEvent(10, 0, places), order: 0 },
      { now: s(15), event: fixEvent(10, 0, places), order: 0 },
      { now: s(30), event: fixEvent(10, 0, places), order: 0 },
    ]);
    expect(resA.effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: s(30), effect: { kind: 'enter', placeId: 'a', arrivedAt: 0, nav: false } },
    ]);

    // Same fixes while navigating to B → enters B with nav: true
    const resNavB = runTimeline([
      { now: s(0), event: fixEvent(10, 0, places, { navPlaceId: 'b' }), order: 0 },
      { now: s(5), event: fixEvent(10, 0, places, { navPlaceId: 'b' }), order: 0 },
    ]);
    expect(resNavB.effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: s(5), effect: { kind: 'enter', placeId: 'b', arrivedAt: 0, nav: true } },
    ]);

    // 45 m east of A (45 m from A, 15 m from B) → nearest is B
    const resB = runTimeline([
      { now: s(0), event: fixEvent(45, 0, places), order: 0 },
      { now: s(15), event: fixEvent(45, 0, places), order: 0 },
      { now: s(30), event: fixEvent(45, 0, places), order: 0 },
    ]);
    expect(resB.effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: s(30), effect: { kind: 'enter', placeId: 'b', arrivedAt: 0, nav: false } },
    ]);
  });

  it('11. walking straight past at 1.4 m/s (offsets 0, 10, 25, 40 m, E/W and N/S) and food street never enter', () => {
    const P = makePlace('p1', 0, 0);
    const speed = 1.4; // m/s

    for (const offset of [0, 10, 25, 40]) {
      for (const dir of ['east', 'west', 'north', 'south'] as const) {
        const events: ScheduledEvent[] = [];
        for (let t = 0; t <= 120; t += 5) {
          const along = -80 + speed * t;
          let eastM: number;
          let northM: number;
          if (dir === 'east') {
            eastM = along;
            northM = offset;
          } else if (dir === 'west') {
            eastM = -along;
            northM = offset;
          } else if (dir === 'north') {
            eastM = offset;
            northM = along;
          } else {
            eastM = offset;
            northM = -along;
          }
          events.push({ now: s(t), event: fixEvent(eastM, northM, [P]), order: 0 });
        }
        const { effects } = runTimeline(events);
        expect(
          effects.filter((e) => e.effect.kind === 'enter'),
          `offset=${offset} dir=${dir}`,
        ).toEqual([]);
      }
    }

    // Food street: 6 places 30 m apart on a line
    const streetPlaces = Array.from({ length: 6 }, (_, i) => makePlace(`s${i}`, i * 30, 0));
    const streetEvents: ScheduledEvent[] = [];
    for (let t = 0; t <= 220; t += 5) {
      const eastM = -60 + speed * t;
      streetEvents.push({ now: s(t), event: fixEvent(eastM, 5, streetPlaces), order: 0 });
    }
    const streetRes = runTimeline(streetEvents);
    expect(streetRes.effects.filter((e) => e.effect.kind === 'enter')).toEqual([]);
  });

  it('12. navigating to P while walking past at 1.4 m/s enters on the second in-radius fix', () => {
    const P = makePlace('p1', 0, 0);
    const places = [P];
    const speed = 1.4;
    const events: ScheduledEvent[] = [];
    let firstInRadiusAt: number | null = null;

    for (let t = 0; t <= 120; t += 5) {
      const eastM = -80 + speed * t;
      const pos = at(ORIGIN, eastM, 0);
      if (firstInRadiusAt === null && haversineM(pos, P) <= ENTER_RADIUS_M) {
        firstInRadiusAt = s(t);
      }
      events.push({
        now: s(t),
        event: fixEvent(eastM, 0, places, { navPlaceId: 'p1' }),
        order: 0,
      });
    }

    expect(firstInRadiusAt).not.toBeNull();
    const t0 = firstInRadiusAt!;
    const { effects } = runTimeline(events);
    expect(effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: t0 + s(5), effect: { kind: 'enter', placeId: 'p1', arrivedAt: t0, nav: true } },
    ]);
  });

  it('13. candidate resets when gap >= GAP_LIMIT_MS', () => {
    const P = makePlace('p1');
    const places = [P];
    const events: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, places), order: 0 },
      { now: s(130), event: fixEvent(0, 10, places), order: 0 },
      { now: s(160), event: fixEvent(0, 10, places), order: 0 },
    ];

    const { effects } = runTimeline(events);

    expect(effects.filter((e) => e.effect.kind === 'enter')).toEqual([
      { now: s(160), effect: { kind: 'enter', placeId: 'p1', arrivedAt: s(130), nav: false } },
    ]);
  });

  it('14. done state: lingering never re-enters; after skip, leaving >100 m and returning re-enters', () => {
    // Part A: after count, lingering 10 min → no second enter; walk 150 m away & back (stampedToday) → still none
    const P = makePlace('p1');
    const PStamped = makePlace('p1', 0, 0, true);
    const eventsA: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, [P]), order: 0 },
      { now: s(15), event: fixEvent(0, 10, [P]), order: 0 },
      { now: s(30), event: fixEvent(0, 10, [P]), order: 0 },
    ];
    for (let t = 45; t <= 180; t += 15) {
      eventsA.push({ now: s(t), event: fixEvent(0, 10, [P]), order: 0 });
    }
    // Linger 10 min after count (even before caller updates stampedToday)
    for (let t = 195; t <= 780; t += 15) {
      eventsA.push({ now: s(t), event: fixEvent(0, 10, [P]), order: 0 });
    }
    // Walk 150 m away and return with stampedToday: true
    eventsA.push({ now: s(800), event: fixEvent(0, 150, [PStamped]), order: 0 });
    for (let t = 820; t <= 900; t += 15) {
      eventsA.push({ now: s(t), event: fixEvent(0, 10, [PStamped]), order: 0 });
    }
    const resA = runTimeline(eventsA);
    expect(resA.effects.filter((e) => e.effect.kind === 'enter')).toHaveLength(1);
    expect(resA.effects.filter((e) => e.effect.kind === 'count')).toHaveLength(1);

    // Part B: after skip, lingering at P → no new enter; fix >100 m away then return & linger 30 s → new enter
    const eventsB: ScheduledEvent[] = [
      { now: s(0), event: fixEvent(0, 10, [P]), order: 0 },
      { now: s(15), event: fixEvent(0, 10, [P]), order: 0 },
      { now: s(30), event: fixEvent(0, 10, [P]), order: 0 },
      { now: s(40), event: { kind: 'skip' }, order: 2 },
    ];
    // Linger at P until 120 s
    for (let t = 55; t <= 120; t += 15) {
      eventsB.push({ now: s(t), event: fixEvent(0, 10, [P]), order: 0 });
    }
    // Walk 150 m away at 130 s, then return at 150, 165, 180 s
    eventsB.push({ now: s(130), event: fixEvent(0, 150, [P]), order: 0 });
    eventsB.push({ now: s(150), event: fixEvent(0, 10, [P]), order: 0 });
    eventsB.push({ now: s(165), event: fixEvent(0, 10, [P]), order: 0 });
    eventsB.push({ now: s(180), event: fixEvent(0, 10, [P]), order: 0 });

    const resB = runTimeline(eventsB);
    const entersB = resB.effects.filter((e) => e.effect.kind === 'enter');
    expect(entersB).toEqual([
      { now: s(30), effect: { kind: 'enter', placeId: 'p1', arrivedAt: 0, nav: false } },
      { now: s(180), effect: { kind: 'enter', placeId: 'p1', arrivedAt: s(150), nav: false } },
    ]);
  });

  it('15. property test (300 runs): stationary dwells count once at arrivedAt+dwellMs; walks never enter', () => {
    const rng = mulberry32(0x52_50_52_4f);
    const P = makePlace('p1');
    const places = [P];

    for (let run = 0; run < 300; run += 1) {
      // Stationary dwell: pick an anchor within 20 m, jitter within ±8 m (pairwise ≤ 16 m ≤ 25 m)
      const anchorAngle = rng() * Math.PI * 2;
      const anchorR = rng() * 20;
      const ax = Math.cos(anchorAngle) * anchorR;
      const ay = Math.sin(anchorAngle) * anchorR;

      const dwellEvents: ScheduledEvent[] = [];
      let t = 0;
      while (t <= 240_000) {
        const jAngle = rng() * Math.PI * 2;
        const jR = rng() * 8;
        dwellEvents.push({
          now: t,
          event: fixEvent(ax + Math.cos(jAngle) * jR, ay + Math.sin(jAngle) * jR, places),
          order: 0,
        });
        t += Math.floor((5 + rng() * 15) * 1_000);
      }

      const dwellRes = runTimeline(dwellEvents);
      const enters = dwellRes.effects.filter((e) => e.effect.kind === 'enter');
      const counts = dwellRes.effects.filter((e) => e.effect.kind === 'count');
      expect(enters, `dwell run ${run} enters`).toHaveLength(1);
      expect(counts, `dwell run ${run} counts`).toHaveLength(1);
      const enterEff = enters[0]!.effect;
      const countRec = counts[0]!;
      if (enterEff.kind === 'enter' && countRec.effect.kind === 'count') {
        expect(countRec.effect.countedAt - enterEff.arrivedAt).toBe(DWELL_MS);
        expect(countRec.now).toBeGreaterThanOrEqual(countRec.effect.countedAt);
      }

      // Passing walk at 1.2–1.6 m/s (not navigating) → zero enters
      const speed = 1.2 + rng() * 0.4;
      const angle = rng() * Math.PI * 2;
      const offset = (rng() - 0.5) * 80; // -40..+40 m
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const px = -dy * offset;
      const py = dx * offset;

      const walkEvents: ScheduledEvent[] = [];
      for (let wt = 0; wt <= 120_000; wt += 5_000) {
        const along = -80 + speed * (wt / 1_000);
        walkEvents.push({
          now: wt,
          event: fixEvent(px + dx * along, py + dy * along, places),
          order: 0,
        });
      }
      const walkRes = runTimeline(walkEvents);
      expect(
        walkRes.effects.filter((e) => e.effect.kind === 'enter'),
        `walk run ${run}`,
      ).toEqual([]);
    }
  });
});
