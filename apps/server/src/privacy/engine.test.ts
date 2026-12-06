/**
 * §3 acceptance tests for the privacy engine. Every random input comes from
 * `mulberry32`; every geographic expectation is checked against `h3-js` and the
 * shared `haversineM`, never against hand-computed coordinates.
 */
import {
  DAY_MS,
  HOME_ZONE_RADIUS_M,
  NEARBY_RADIUS_M,
  PRESENCE_JITTER_MAX_M,
  PRESENCE_TTL_MS,
  STRANGER_DELAY_MS,
  ZONE_MIN_COUNT,
  createIdFactory,
  destination,
  fixedClock,
  friendPinSchema,
  ghostSchema,
  haversineM,
  mulberry32,
  taipeiTimeAt,
  type Ghost,
  type FriendPin,
} from '@bitemap/shared';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { describe, expect, it } from 'vitest';

import type {
  EngineFix,
  EngineIntent,
  EngineKeys,
  EnginePlace,
  EngineSubject,
  EngineViewer,
  EngineZone,
  Entry,
  Mode,
  Relation,
} from './engine';
import {
  awayIntent,
  countsForNearby,
  displayPoint,
  jitterFor,
  nearbyCount,
  viewFor,
  zoneCounts,
} from './engine';

const DAY_KEY = '2026-12-07';
const NOON = taipeiTimeAt(DAY_KEY, 12 * 60);
/** 校門口, the seeded town's first spot. */
const GATE = { lat: 24.957228, lng: 121.240428 };
/** Far outside every test's home-zone and town radius. */
const HOME_FAR = { lat: 25.2, lng: 121.7 };

const KEYS: EngineKeys = {
  alias: Buffer.alloc(32, 0x11),
  ghost: Buffer.alloc(32, 0x22),
  jitter: Buffer.alloc(32, 0x33),
};

type Rng = () => number;
type Point = { lat: number; lng: number };
type View = ReturnType<typeof viewFor>;

function fixAt(point: Point, at: number, accuracy = 10): EngineFix {
  return { lat: point.lat, lng: point.lng, accuracy, at };
}

function makeViewer(fix: EngineFix | null, schoolId: string | null = null): EngineViewer {
  return { userId: 'viewer-1', fix, schoolId };
}

function makeSubject(overrides: Partial<EngineSubject> = {}): EngineSubject {
  return {
    userId: 'subject-1',
    mode: 'anon',
    homeZone: HOME_FAR,
    fixes: [],
    restricted: false,
    displayName: '測試食靈',
    species: 'pig',
    colour: 'orig',
    hat: 'ramen',
    acc: 'chopsticks',
    titleKey: 'newbie',
    tasteTags: ['ramen'],
    reliability: null,
    schoolId: null,
    intent: null,
    placeNow: null,
    eatingAtDelayed: false,
    ...overrides,
  };
}

function makeIntent(
  foodKey: EngineIntent['foodKey'],
  untilAt: number,
  seats: number,
  audience: EngineIntent['audience'] = 'nearby',
): EngineIntent {
  return { foodKey, untilAt, seats, audience };
}

function entryFor(subject: EngineSubject, relation: Relation = 'stranger'): Entry {
  return { subject, relation };
}

function ghostOf(view: View): Ghost {
  if (view === null || view.kind !== 'ghost') throw new Error('expected a ghost view');
  return view.ghost;
}

function friendOf(view: View): FriendPin {
  if (view === null || view.kind !== 'friend') throw new Error('expected a friend view');
  return view.friend;
}

/** A random point within `halfSizeM` of `centre` (small boxes only). */
function randomPointInBox(rng: Rng, centre: Point, halfSizeM: number): Point {
  const latRad = (centre.lat * Math.PI) / 180;
  const deltaLat = halfSizeM / 111_320;
  const deltaLng = halfSizeM / (111_320 * Math.max(Math.cos(latRad), 0.01));
  return {
    lat: centre.lat + (rng() * 2 - 1) * deltaLat,
    lng: centre.lng + (rng() * 2 - 1) * deltaLng,
  };
}

/** Another fix in the same res-9 cell as `fix` (or the cell centre as a fallback). */
function sameCellPoint(fix: Point, rng: Rng): Point {
  const cell = latLngToCell(fix.lat, fix.lng, 9);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const candidate = destination(fix, rng() * 360, rng() * 40);
    if (latLngToCell(candidate.lat, candidate.lng, 9) === cell) return candidate;
  }
  const [lat, lng] = cellToLatLng(cell);
  return { lat, lng };
}

function cellCentreOf(point: Point): Point {
  const [lat, lng] = cellToLatLng(latLngToCell(point.lat, point.lng, 9));
  return { lat, lng };
}

/** A point whose measured haversine distance is at most `distanceM`. */
function pointAtDistance(centre: Point, bearingDeg: number, distanceM: number): Point {
  const point = destination(centre, bearingDeg, distanceM);
  const measured = haversineM(centre, point);
  if (measured <= distanceM) return point;
  return destination(centre, bearingDeg, distanceM - (measured - distanceM) - 1e-6);
}

describe('§3.8-1 same cell, same stranger view', () => {
  it('gives identical output for two fixes in the same res-9 cell (10k fixes)', () => {
    const rng = mulberry32(0x11);
    const at = NOON - STRANGER_DELAY_MS - 60_000;
    const viewer = makeViewer(fixAt(GATE, NOON));

    for (let index = 0; index < 10_000; index += 1) {
      const fix = randomPointInBox(rng, GATE, 3_000);
      const otherFix = sameCellPoint(fix, rng);
      expect(latLngToCell(otherFix.lat, otherFix.lng, 9)).toBe(latLngToCell(fix.lat, fix.lng, 9));

      const subjectId = `subject-cell-${index}`;
      const first = viewFor(
        viewer,
        entryFor(makeSubject({ userId: subjectId, fixes: [fixAt(fix, at)] })),
        NOON,
        KEYS,
      );
      const second = viewFor(
        viewer,
        entryFor(makeSubject({ userId: subjectId, fixes: [fixAt(otherFix, at)] })),
        NOON,
        KEYS,
      );
      expect(second).toEqual(first);
    }
  });

  it('moves the display point on a new Taipei day for ≥ 99% of 1,000 subjects', () => {
    const rng = mulberry32(0x12);
    const laterNow = NOON + DAY_MS;
    let moved = 0;

    for (let index = 0; index < 1_000; index += 1) {
      const subjectId = `subject-day-${index}`;
      const fix = randomPointInBox(rng, GATE, 1_500);
      const today = ghostOf(
        viewFor(
          makeViewer(fixAt(GATE, NOON)),
          entryFor(
            makeSubject({
              userId: subjectId,
              fixes: [fixAt(fix, NOON - STRANGER_DELAY_MS - 60_000)],
            }),
          ),
          NOON,
          KEYS,
        ),
      );
      const tomorrow = ghostOf(
        viewFor(
          makeViewer(fixAt(GATE, laterNow)),
          entryFor(
            makeSubject({
              userId: subjectId,
              fixes: [fixAt(fix, laterNow - STRANGER_DELAY_MS - 60_000)],
            }),
          ),
          laterNow,
          KEYS,
        ),
      );
      if (today.lat !== tomorrow.lat || today.lng !== tomorrow.lng) moved += 1;
    }

    expect(moved).toBeGreaterThanOrEqual(990);
  });
});

describe('§3.8-2 display distance and jitter bounds', () => {
  it('keeps the display point within 450 m and jitter within 80 m (10k fixes)', () => {
    const centres: Point[] = [
      GATE,
      { lat: 0, lng: 121.24 },
      { lat: 45, lng: 121.24 },
      { lat: -33, lng: 121.24 },
    ];
    const rng = mulberry32(0x21);

    for (const centre of centres) {
      for (let index = 0; index < 2_500; index += 1) {
        const subjectId = `subject-distance-${centre.lat}-${index}`;
        const fix = randomPointInBox(rng, centre, 3_000);
        const display = displayPoint(fix, subjectId, NOON, KEYS.jitter);
        expect(haversineM(display, fix)).toBeLessThanOrEqual(450);

        const jitter = jitterFor(subjectId, DAY_KEY, KEYS.jitter);
        expect(jitter.distanceM).toBeGreaterThanOrEqual(0);
        expect(jitter.distanceM).toBeLessThanOrEqual(PRESENCE_JITTER_MAX_M);
      }
    }
  });
});

describe('§3.8-3 stranger delay and fix eligibility', () => {
  const subject = (fixes: readonly EngineFix[]) => makeSubject({ userId: 'subject-delay', fixes });

  it('hides a lone fix at now − 9:59', () => {
    const at = NOON - STRANGER_DELAY_MS + 1_000;
    expect(
      viewFor(makeViewer(fixAt(GATE, NOON)), entryFor(subject([fixAt(GATE, at)])), NOON, KEYS),
    ).toBeNull();
  });

  it('shows the fix at now − 10:01 once it is old enough', () => {
    const eligible = fixAt(GATE, NOON - STRANGER_DELAY_MS - 1_000);
    const tooNew = fixAt(GATE, NOON - STRANGER_DELAY_MS + 1_000);
    const entry = entryFor(subject([tooNew, eligible]));
    const ghost = ghostOf(viewFor(makeViewer(fixAt(GATE, NOON)), entry, NOON, KEYS));
    expect(ghost).toMatchObject(displayPoint(eligible, entry.subject.userId, NOON, KEYS.jitter));
  });

  it('hides a lone fix older than now − 15:00', () => {
    const at = NOON - PRESENCE_TTL_MS - 1_000;
    expect(
      viewFor(makeViewer(fixAt(GATE, NOON)), entryFor(subject([fixAt(GATE, at)])), NOON, KEYS),
    ).toBeNull();
  });

  it('ignores accuracy 101 but uses accuracy 100', () => {
    const at = NOON - STRANGER_DELAY_MS - 60_000;
    expect(
      viewFor(makeViewer(fixAt(GATE, NOON)), entryFor(subject([fixAt(GATE, at, 101)])), NOON, KEYS),
    ).toBeNull();
    const ghost = ghostOf(
      viewFor(makeViewer(fixAt(GATE, NOON)), entryFor(subject([fixAt(GATE, at, 100)])), NOON, KEYS),
    );
    expect(ghost.lat).toBeDefined();
  });

  it('picks the newest eligible fix regardless of array order', () => {
    const older = fixAt(GATE, NOON - STRANGER_DELAY_MS - 3 * 60_000);
    const newer = fixAt(destination(GATE, 90, 120), NOON - STRANGER_DELAY_MS - 60_000);
    for (const fixes of [
      [older, newer],
      [newer, older],
    ]) {
      const entry = entryFor(subject(fixes));
      const ghost = ghostOf(viewFor(makeViewer(fixAt(GATE, NOON)), entry, NOON, KEYS));
      expect(ghost).toMatchObject(displayPoint(newer, entry.subject.userId, NOON, KEYS.jitter));
    }
  });
});

describe('§3.8-4 night', () => {
  const cases: ReadonlyArray<{ label: string; now: number; visible: boolean }> = [
    { label: '22:59:59.999', now: taipeiTimeAt(DAY_KEY, 22 * 60 + 59) + 59_999, visible: true },
    { label: '23:00:00.000', now: taipeiTimeAt(DAY_KEY, 23 * 60), visible: false },
    { label: '06:59:59.999', now: taipeiTimeAt(DAY_KEY, 6 * 60 + 59) + 59_999, visible: false },
    { label: '07:00:00.000', now: taipeiTimeAt(DAY_KEY, 7 * 60), visible: true },
  ];

  for (const { label, now, visible } of cases) {
    it(`${label} is ${visible ? 'visible' : 'hidden'} for ghosts, friends and counts`, () => {
      const latest = fixAt(GATE, now - 60_000);
      const delayed = fixAt(GATE, now - STRANGER_DELAY_MS - 60_000);
      const subject = makeSubject({ userId: `subject-night-${label}`, fixes: [latest, delayed] });
      const viewer = makeViewer(fixAt(GATE, now));

      const strangerView = viewFor(viewer, entryFor(subject, 'stranger'), now, KEYS);
      const friendView = viewFor(viewer, entryFor(subject, 'friend'), now, KEYS);
      if (visible) {
        expect(strangerView?.kind).toBe('ghost');
        expect(friendView?.kind).toBe('friend');
        expect(countsForNearby(viewer, entryFor(subject, 'stranger'), now)).toBe(true);
      } else {
        expect(strangerView).toBeNull();
        expect(friendView).toBeNull();
        expect(countsForNearby(viewer, entryFor(subject, 'stranger'), now)).toBe(false);
      }
    });
  }
});

describe('§3.8-5 home zone', () => {
  const home = { lat: 24.95, lng: 121.24 };
  const bearing = 47;
  const at = NOON - STRANGER_DELAY_MS - 60_000;

  function fixAtHomeDistance(distanceM: number): EngineFix {
    const point = pointAtDistance(home, bearing, distanceM);
    const measured = haversineM(home, point);
    expect(Math.abs(measured - distanceM)).toBeLessThanOrEqual(0.5);
    return fixAt(point, at);
  }

  it('hides a stranger and a friend 299 m from home but shows them at 301 m', () => {
    const near = fixAtHomeDistance(299);
    const far = fixAtHomeDistance(301);

    const nearSubject = makeSubject({ userId: 'subject-home-near', homeZone: home, fixes: [near] });
    const farSubject = makeSubject({ userId: 'subject-home-far', homeZone: home, fixes: [far] });
    const nearViewer = makeViewer(near);
    const farViewer = makeViewer(far);

    expect(viewFor(nearViewer, entryFor(nearSubject, 'stranger'), NOON, KEYS)).toBeNull();
    expect(ghostOf(viewFor(farViewer, entryFor(farSubject, 'stranger'), NOON, KEYS))).toBeDefined();
    expect(viewFor(nearViewer, entryFor(nearSubject, 'friend'), NOON, KEYS)).toBeNull();
    expect(friendOf(viewFor(farViewer, entryFor(farSubject, 'friend'), NOON, KEYS))).toBeDefined();
    expect(countsForNearby(nearViewer, entryFor(nearSubject, 'stranger'), NOON)).toBe(false);
    expect(countsForNearby(farViewer, entryFor(farSubject, 'stranger'), NOON)).toBe(true);
  });

  it('treats 300 m exactly as inside the home zone', () => {
    const edge = fixAtHomeDistance(HOME_ZONE_RADIUS_M);
    expect(haversineM(home, edge)).toBeLessThanOrEqual(HOME_ZONE_RADIUS_M);
    expect(haversineM(home, edge)).toBeGreaterThanOrEqual(HOME_ZONE_RADIUS_M - 0.5);

    const subject = makeSubject({ userId: 'subject-home-edge', homeZone: home, fixes: [edge] });
    const viewer = makeViewer(edge);
    expect(viewFor(viewer, entryFor(subject, 'stranger'), NOON, KEYS)).toBeNull();
    expect(viewFor(viewer, entryFor(subject, 'friend'), NOON, KEYS)).toBeNull();
    expect(countsForNearby(viewer, entryFor(subject, 'stranger'), NOON)).toBe(false);
  });
});

describe('§3.8-6 mode × relation matrix', () => {
  const latest = fixAt(GATE, NOON - 60_000);
  const delayed = fixAt(GATE, NOON - STRANGER_DELAY_MS - 60_000);
  const viewer = makeViewer(fixAt(GATE, NOON));

  const cases: ReadonlyArray<{
    mode: Mode;
    relation: Relation;
    view: 'ghost' | 'friend' | null;
    counted: boolean;
  }> = [
    { mode: 'anon', relation: 'stranger', view: 'ghost', counted: true },
    { mode: 'anon', relation: 'friend', view: 'friend', counted: true },
    { mode: 'count', relation: 'stranger', view: null, counted: true },
    { mode: 'count', relation: 'friend', view: 'friend', counted: true },
    { mode: 'hidden', relation: 'stranger', view: null, counted: false },
    { mode: 'hidden', relation: 'friend', view: null, counted: false },
    { mode: 'hidden', relation: 'blocked', view: null, counted: false },
    { mode: 'anon', relation: 'blocked', view: null, counted: false },
    { mode: 'count', relation: 'blocked', view: null, counted: false },
  ];

  for (const { mode, relation, view, counted } of cases) {
    it(`${mode} × ${relation} → ${view ?? 'nothing'} / ${counted ? 'counted' : 'not counted'}`, () => {
      const subject = makeSubject({
        userId: `subject-${mode}-${relation}`,
        mode,
        fixes: [latest, delayed],
      });
      const entry = entryFor(subject, relation);
      const result = viewFor(viewer, entry, NOON, KEYS);
      if (view === null) expect(result).toBeNull();
      else expect(result?.kind).toBe(view);
      expect(countsForNearby(viewer, entry, NOON)).toBe(counted);
    });
  }

  it('hides a shadow-restricted ghost but still counts it', () => {
    const subject = makeSubject({
      userId: 'subject-restricted',
      restricted: true,
      fixes: [latest, delayed],
    });
    const entry = entryFor(subject, 'stranger');
    expect(viewFor(viewer, entry, NOON, KEYS)).toBeNull();
    expect(countsForNearby(viewer, entry, NOON)).toBe(true);
  });
});

describe('§3.8-7 ghost payload', () => {
  const fix = { lat: 24.95731, lng: 121.24088 };
  const at = NOON - STRANGER_DELAY_MS - 60_000;
  /** A UUIDv7, because every real payload parses through the shared `id` schema. */
  const userId = createIdFactory(fixedClock(NOON), mulberry32(0x99)).next();
  const displayName = '真名不可見';

  function strangerGhost(
    overrides: Partial<EngineSubject> = {},
    viewer: EngineViewer = makeViewer(fixAt(GATE, NOON)),
  ): Ghost {
    return ghostOf(
      viewFor(
        viewer,
        entryFor(makeSubject({ userId, displayName, fixes: [fixAt(fix, at)], ...overrides })),
        NOON,
        KEYS,
      ),
    );
  }

  it('parses with the strict schema and leaks no identity or raw coordinates', () => {
    const ghost = strangerGhost();
    expect(ghostSchema.parse(ghost)).toEqual(ghost);
    expect(Object.keys(ghost)).not.toContain('acc');
    expect(Object.keys(ghost)).not.toContain('userId');

    const json = JSON.stringify(ghost);
    expect(json).not.toContain(userId);
    expect(json).not.toContain(displayName);
    expect(json).not.toContain(fix.lat.toFixed(5));
    expect(json).not.toContain(fix.lng.toFixed(5));
  });

  it('shows an active nearby intent only', () => {
    const active = makeIntent('ramen', NOON + 30 * 60_000, 2);
    expect(strangerGhost({ intent: active }).intent).toEqual({
      foodKey: 'ramen',
      untilAt: NOON + 30 * 60_000,
      seats: 2,
    });
    expect(Object.keys(strangerGhost({ intent: active }).intent ?? {}).sort()).toEqual([
      'foodKey',
      'seats',
      'untilAt',
    ]);

    const friendsOnly = makeIntent('ramen', NOON + 30 * 60_000, 2, 'friends');
    expect(strangerGhost({ intent: friendsOnly }).intent).toBeNull();

    const expired = makeIntent('ramen', NOON, 2);
    expect(strangerGhost({ intent: expired }).intent).toBeNull();
  });

  it('reports sameSchool only when both verified school ids match', () => {
    const schoolViewer = makeViewer(fixAt(GATE, NOON), 'school-a');
    expect(strangerGhost({ schoolId: 'school-a' }, schoolViewer).sameSchool).toBe(true);
    expect(strangerGhost({ schoolId: 'school-b' }, schoolViewer).sameSchool).toBe(false);
    expect(strangerGhost({ schoolId: null }, schoolViewer).sameSchool).toBe(false);
    expect(
      strangerGhost({ schoolId: 'school-a' }, makeViewer(fixAt(GATE, NOON), null)).sameSchool,
    ).toBe(false);
  });

  it('marks eating only from the delayed dwelling/visit state', () => {
    expect(strangerGhost({ eatingAtDelayed: true }).state).toBe('eat');
    expect(strangerGhost({ eatingAtDelayed: false }).state).toBe('idle');
  });

  it('friend pins include the accessory and sit on a place when there is one', () => {
    const latest = fixAt(fix, NOON - 60_000);
    const viewer = makeViewer(fixAt(GATE, NOON));
    const base = makeSubject({
      userId,
      displayName,
      hat: 'ramen',
      acc: 'chopsticks',
      fixes: [latest],
    });

    const atPlace = friendOf(viewFor(viewer, entryFor(base, 'friend'), NOON, KEYS));
    expect(friendPinSchema.parse(atPlace)).toEqual(atPlace);
    expect(atPlace.acc).toBe('chopsticks');
    expect(atPlace.userId).toBe(userId);
    expect(atPlace.displayName).toBe(displayName);

    const place: EnginePlace = { id: 'place-1', name: '拉麵職人', lat: 24.9569, lng: 121.2401 };
    const seated = friendOf(
      viewFor(viewer, entryFor({ ...base, placeNow: place }, 'friend'), NOON, KEYS),
    );
    expect(seated.lat).toBe(place.lat);
    expect(seated.lng).toBe(place.lng);
    expect(seated.place).toEqual({ id: place.id, name: place.name });
  });
});

describe('§3.5 nearby count', () => {
  const delayedAt = NOON - STRANGER_DELAY_MS - 60_000;

  it('excludes the viewer itself', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const viewerAsSubject = makeSubject({
      userId: viewer.userId,
      fixes: [fixAt(GATE, delayedAt)],
    });
    const other = makeSubject({ userId: 'someone-else', fixes: [fixAt(GATE, delayedAt)] });
    const entries = [entryFor(viewerAsSubject), entryFor(other)];
    expect(countsForNearby(viewer, entryFor(viewerAsSubject), NOON)).toBe(false);
    expect(nearbyCount(viewer, entries, NOON)).toBe(1);
  });

  it('counts right up to 1.5 km from the viewer but not beyond (cell centres)', () => {
    // The subject's fix is quantised to its res-9 cell centre; put the viewer
    // 1499 m / 1501 m from that centre and verify both distances with haversineM.
    const insideFix = { lat: 24.957_31, lng: 121.240_88 };
    const outsideFix = { lat: 24.956_71, lng: 121.239_94 };
    const insideCentre = cellCentreOf(insideFix);
    const outsideCentre = cellCentreOf(outsideFix);
    const insideViewer = destination(insideCentre, 90, NEARBY_RADIUS_M - 1);
    const outsideViewer = destination(outsideCentre, 90, NEARBY_RADIUS_M + 1);

    const insideDistance = haversineM(insideViewer, insideCentre);
    const outsideDistance = haversineM(outsideViewer, outsideCentre);
    expect(Math.abs(insideDistance - (NEARBY_RADIUS_M - 1))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(outsideDistance - (NEARBY_RADIUS_M + 1))).toBeLessThanOrEqual(0.5);

    expect(
      countsForNearby(
        makeViewer(fixAt(insideViewer, NOON)),
        entryFor(makeSubject({ userId: 'inside-1500', fixes: [fixAt(insideFix, delayedAt)] })),
        NOON,
      ),
    ).toBe(true);
    expect(
      countsForNearby(
        makeViewer(fixAt(outsideViewer, NOON)),
        entryFor(makeSubject({ userId: 'outside-1500', fixes: [fixAt(outsideFix, delayedAt)] })),
        NOON,
      ),
    ).toBe(false);
  });

  it('counts nobody when the viewer has no fix', () => {
    const entries = [
      entryFor(makeSubject({ userId: 'a', fixes: [fixAt(GATE, delayedAt)] })),
      entryFor(makeSubject({ userId: 'b', fixes: [fixAt(GATE, delayedAt)] })),
    ];
    expect(nearbyCount(makeViewer(null), entries, NOON)).toBe(0);
  });

  it('counts friends as well as strangers', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const entries = [
      entryFor(makeSubject({ userId: 'friend-a', fixes: [fixAt(GATE, delayedAt)] }), 'friend'),
      entryFor(makeSubject({ userId: 'stranger-b', fixes: [fixAt(GATE, delayedAt)] })),
    ];
    expect(nearbyCount(viewer, entries, NOON)).toBe(2);
  });
});

describe('§3.6 zone counts and away intent', () => {
  const delayedAt = NOON - STRANGER_DELAY_MS - 60_000;
  const zone: EngineZone = {
    zoneId: 'zone-1',
    name: '學區',
    lat: GATE.lat,
    lng: GATE.lng,
    radiusM: 800,
  };

  function zoneSubjects(count: number, prefix: string, overrides: Partial<EngineSubject> = {}) {
    return Array.from({ length: count }, (_unused, index) =>
      entryFor(
        makeSubject({
          userId: `${prefix}-${index}`,
          fixes: [fixAt(GATE, delayedAt)],
          ...overrides,
        }),
      ),
    );
  }

  it('omits a zone with 2 subjects and publishes it at the minimum of 3', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    expect(zoneCounts(viewer, [zone], zoneSubjects(2, 'two'), NOON)).toEqual([]);

    const published = zoneCounts(viewer, [zone], zoneSubjects(3, 'three'), NOON);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ zoneId: zone.zoneId, count: ZONE_MIN_COUNT });
  });

  it('ignores subjects outside the radius, blocked subjects and hidden subjects', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const outsidePoint = destination(GATE, 90, 3_000);
    const entries = [
      ...zoneSubjects(3, 'counted'),
      entryFor(makeSubject({ userId: 'outside', fixes: [fixAt(outsidePoint, delayedAt)] })),
      entryFor(makeSubject({ userId: 'blocked', fixes: [fixAt(GATE, delayedAt)] }), 'blocked'),
      entryFor(makeSubject({ userId: 'hidden', mode: 'hidden', fixes: [fixAt(GATE, delayedAt)] })),
    ];
    const published = zoneCounts(viewer, [zone], entries, NOON);
    expect(published).toHaveLength(1);
    expect(published[0]?.count).toBe(3);
    expect(published[0]?.zoneId).toBe(zone.zoneId);
  });

  it('picks the majority food, then the earliest until-time, then foodKey', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const town = { lat: GATE.lat, lng: GATE.lng, radiusM: 2_000 };

    const majority = [
      entryFor(
        makeSubject({
          userId: 'ramen-1',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('ramen', NOON + 30 * 60_000, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'ramen-2',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('ramen', NOON + 20 * 60_000, 3),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'noodles-1',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON + 10 * 60_000, 1),
        }),
      ),
    ];
    expect(awayIntent(viewer, town, majority, NOON)).toEqual({
      foodKey: 'ramen',
      untilAt: NOON + 20 * 60_000,
      seats: 3,
    });

    const earliestWins = [
      entryFor(
        makeSubject({
          userId: 'ramen-a',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('ramen', NOON + 30 * 60_000, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'noodles-a',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON + 20 * 60_000, 3),
        }),
      ),
    ];
    expect(awayIntent(viewer, town, earliestWins, NOON)).toEqual({
      foodKey: 'noodles',
      untilAt: NOON + 20 * 60_000,
      seats: 3,
    });

    const tieUntil = [
      entryFor(
        makeSubject({
          userId: 'ramen-b',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('ramen', NOON + 20 * 60_000, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'noodles-b',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON + 20 * 60_000, 2),
        }),
      ),
    ];
    expect(awayIntent(viewer, town, tieUntil, NOON)?.foodKey).toBe('noodles');
  });

  it('ignores friends-only, expired, count-mode and outside-town intents', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const town = { lat: GATE.lat, lng: GATE.lng, radiusM: 2_000 };
    const farPoint = destination(GATE, 180, 5_000);
    const entries = [
      entryFor(
        makeSubject({
          userId: 'friends-only',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON + 60 * 60_000, 2, 'friends'),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'expired',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'count-mode',
          mode: 'count',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('noodles', NOON + 60 * 60_000, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'outside-town',
          fixes: [fixAt(farPoint, delayedAt)],
          intent: makeIntent('noodles', NOON + 60 * 60_000, 2),
        }),
      ),
      entryFor(
        makeSubject({
          userId: 'valid-ramen',
          fixes: [fixAt(GATE, delayedAt)],
          intent: makeIntent('ramen', NOON + 15 * 60_000, 1),
        }),
      ),
    ];

    const result = awayIntent(viewer, town, entries, NOON);
    expect(result).toEqual({
      foodKey: 'ramen',
      untilAt: NOON + 15 * 60_000,
      seats: 1,
    });
    expect(Object.keys(result ?? {}).sort()).toEqual(['foodKey', 'seats', 'untilAt']);
  });

  it('returns null when nobody has an eligible intent', () => {
    const viewer = makeViewer(fixAt(GATE, NOON));
    const town = { lat: GATE.lat, lng: GATE.lng, radiusM: 2_000 };
    expect(
      awayIntent(
        viewer,
        town,
        [
          entryFor(
            makeSubject({
              userId: 'no-intent',
              fixes: [fixAt(GATE, delayedAt)],
              intent: null,
            }),
          ),
        ],
        NOON,
      ),
    ).toBeNull();
  });
});
