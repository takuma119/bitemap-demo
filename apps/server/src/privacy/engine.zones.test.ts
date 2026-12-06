/**
 * §3.5/§3.6 regression tests: zone counts must not depend on the viewer's fix
 * (map-away has no nearby viewer), and the away bubble must only aggregate
 * intents that could be shown as ghosts.
 */
import {
  HOME_ZONE_RADIUS_M,
  STRANGER_DELAY_MS,
  ZONE_MIN_COUNT,
  destination,
  taipeiTimeAt,
} from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import type {
  EngineFix,
  EngineIntent,
  EngineSubject,
  EngineViewer,
  EngineZone,
  Entry,
  Relation,
} from './engine';
import { awayIntent, zoneCounts } from './engine';

const DAY_KEY = '2026-12-07';
const NOON = taipeiTimeAt(DAY_KEY, 12 * 60);
/** 校門口. */
const GATE = { lat: 24.957228, lng: 121.240428 };
/** Far outside every test's home-zone and town radius. */
const HOME_FAR = { lat: 25.2, lng: 121.7 };

type Point = { lat: number; lng: number };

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

describe('§3.6 zone counts without a nearby viewer', () => {
  const delayedAt = NOON - STRANGER_DELAY_MS - 60_000;
  const zone: EngineZone = {
    zoneId: 'zone-gate',
    name: '校門口',
    lat: GATE.lat,
    lng: GATE.lng,
    radiusM: 800,
  };

  function gateSubjects(count: number, prefix: string): Entry[] {
    return Array.from({ length: count }, (_unused, index) =>
      entryFor(
        makeSubject({
          userId: `${prefix}-${index}`,
          fixes: [fixAt(GATE, delayedAt)],
        }),
      ),
    );
  }

  it('publishes the zone for a viewer with no fix and for a viewer 50 km away', () => {
    const entries = gateSubjects(3, 'gate');
    const farViewerFix = destination(GATE, 45, 50_000);

    for (const viewer of [makeViewer(null), makeViewer(fixAt(farViewerFix, NOON))]) {
      const zones = zoneCounts(viewer, [zone], entries, NOON);
      expect(zones).toHaveLength(1);
      expect(zones[0]).toMatchObject({
        zoneId: zone.zoneId,
        name: zone.name,
        count: ZONE_MIN_COUNT,
      });
    }
  });

  it('omits the zone when one subject sits inside its home zone', () => {
    const homeZone = destination(GATE, 0, 100);
    const entries = [
      ...gateSubjects(2, 'gate'),
      entryFor(
        makeSubject({
          userId: 'at-home',
          homeZone,
          fixes: [fixAt(GATE, delayedAt)],
        }),
      ),
    ];

    expect(zoneCounts(makeViewer(null), [zone], entries, NOON)).toEqual([]);
  });
});

describe('§3.6 away intent only aggregates ghost-visible subjects', () => {
  const delayedAt = NOON - STRANGER_DELAY_MS - 60_000;

  it('skips a subject whose delayed fix is inside its home zone', () => {
    const town = { lat: GATE.lat, lng: GATE.lng, radiusM: 2_000 };
    const ramenAtHome = entryFor(
      makeSubject({
        userId: 'S1',
        homeZone: destination(GATE, 90, 100),
        fixes: [fixAt(GATE, delayedAt)],
        intent: makeIntent('ramen', NOON + 30 * 60_000, 2),
      }),
    );
    const curryAway = entryFor(
      makeSubject({
        userId: 'S2',
        homeZone: destination(GATE, 90, HOME_ZONE_RADIUS_M * 10),
        fixes: [fixAt(GATE, delayedAt)],
        intent: makeIntent('curry', NOON + 30 * 60_000, 2),
      }),
    );

    expect(awayIntent(makeViewer(null), town, [ramenAtHome, curryAway], NOON)?.foodKey).toBe(
      'curry',
    );
  });

  it('returns null at night even with an otherwise valid intent', () => {
    const town = { lat: GATE.lat, lng: GATE.lng, radiusM: 2_000 };
    const night = taipeiTimeAt(DAY_KEY, 23 * 60 + 30);
    const entries = [
      entryFor(
        makeSubject({
          userId: 'night-1',
          fixes: [fixAt(GATE, night - STRANGER_DELAY_MS - 60_000)],
          intent: makeIntent('ramen', night + 30 * 60_000, 2),
        }),
      ),
    ];

    expect(awayIntent(makeViewer(null), town, entries, night)).toBeNull();
  });
});
