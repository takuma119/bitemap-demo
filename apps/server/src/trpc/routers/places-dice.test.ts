/**
 * WP2.6 dice router: the pool honours open-now, the walk limit, the chips and
 * this session's exclusions, and the widen option admits 11–20-minute places.
 * Viewport `bounds` instead scope the pool to the visible box, walk limit aside.
 */
import {
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiTimeAt,
  type HoursInterval,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { insertRow } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import type { Context } from '../context';
import { appRouter } from '../root';

const MON_NOW = taipeiTimeAt('2026-12-07', 12 * 60 + 8);
// Far from the seed's 中原 streets, so only the fixtures below are in range.
const ORIGIN = { lat: 30, lng: 130 };
const METERS_PER_DEG_LAT = 111_320;

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function newDb(): DbHandle {
  const h = createTestDb();
  seedBase(h);
  handles.push(h);
  return h;
}

function callerFor(h: DbHandle) {
  const clock = createFakeClock(MON_NOW);
  const ctx: Context = {
    userId: null,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new EventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
  };
  return appRouter.createCaller(ctx);
}

let fixtureSerial = 0;
const fixtureIds = createIdFactory(fixedClock(MON_NOW), mulberry32(0x6469_6365));

/** All seven days open 00:00–24:00. */
function allDayHours(): HoursInterval[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openMin: 0, closeMin: 1440 }));
}

/** Monday 09:00–11:00: closed at the Monday noon fixture time. */
function closedHours(): HoursInterval[] {
  return [{ weekday: 1, openMin: 9 * 60, closeMin: 11 * 60 }];
}

/** A point `meters` due north of the origin. */
function northOf(meters: number): { lat: number; lng: number } {
  return { lat: ORIGIN.lat + meters / METERS_PER_DEG_LAT, lng: ORIGIN.lng };
}

/** A viewport box extending `halfMeters` around `center`. */
function boundsAround(
  center: { lat: number; lng: number },
  halfMeters: number,
): { minLat: number; maxLat: number; minLng: number; maxLng: number } {
  const latDelta = halfMeters / METERS_PER_DEG_LAT;
  const lngDelta = halfMeters / (METERS_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180));
  return {
    minLat: center.lat - latDelta,
    maxLat: center.lat + latDelta,
    minLng: center.lng - lngDelta,
    maxLng: center.lng + lngDelta,
  };
}

function insertPlace(
  h: DbHandle,
  opts: {
    category?: string;
    at: { lat: number; lng: number };
    hours?: HoursInterval[] | null;
    score?: number;
  },
): string {
  fixtureSerial += 1;
  const id = fixtureIds.next();
  insertRow(h.sqlite, 'places', {
    id,
    town_id: null,
    name: `骰子測試店 ${fixtureSerial}`,
    category: opts.category ?? 'ramen',
    lat: opts.at.lat,
    lng: opts.at.lng,
    address: null,
    price_min: 50,
    price_max: 100,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating: 4,
    rating_count: 100,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'mock',
    hours_raw: null,
    hours_checked_at: MON_NOW,
    status: 'active',
    why: null,
    search_name: `骰子測試店 ${fixtureSerial}`,
    search_initials: '',
    is_mock: 1,
    updated_at: MON_NOW,
    created_at: MON_NOW,
  });
  const hours = opts.hours === undefined ? allDayHours() : opts.hours;
  if (hours !== null) {
    for (const interval of hours) {
      insertRow(h.sqlite, 'place_hours', {
        place_id: id,
        weekday: interval.weekday,
        open_min: interval.openMin,
        close_min: interval.closeMin,
        created_at: MON_NOW,
      });
    }
  }
  insertRow(h.sqlite, 'place_stats', {
    place_id: id,
    visitors_180d: 20,
    returners_180d: 10,
    revisit_rate: 0.5,
    score: opts.score ?? 0.5,
    stamps_7d: 0,
    solo_share: 0,
    updated_at: MON_NOW,
    created_at: MON_NOW,
  });
  return id;
}

const diceInput = { lat: ORIGIN.lat, lng: ORIGIN.lng, exclude: [] as string[] };

describe('places.dice', () => {
  it('never picks a closed, unknown-hours, far, chip-mismatched or excluded place', async () => {
    const h = newDb();
    const caller = callerFor(h);

    const boundary = insertPlace(h, { at: northOf(600) }); // exactly 10 min
    const eligible = insertPlace(h, { at: northOf(120), score: 0.8 });
    const closed = insertPlace(h, { at: northOf(80), hours: closedHours() });
    const unknown = insertPlace(h, { at: northOf(90), hours: null });
    const far = insertPlace(h, { at: northOf(700) }); // 12 min
    const mismatched = insertPlace(h, { at: northOf(100), category: 'curry' });
    const excluded = insertPlace(h, { at: northOf(110) });

    const allowed = new Set([eligible, boundary]);
    const forbidden = new Set([closed, unknown, far, mismatched, excluded]);

    for (let i = 0; i < 300; i += 1) {
      const result = await caller.places.dice({
        ...diceInput,
        cuisines: ['ramen'],
        exclude: [excluded],
      });
      expect(result.place).not.toBeNull();
      const id = result.place?.id ?? '';
      expect(forbidden.has(id)).toBe(false);
      expect(allowed.has(id)).toBe(true);
      expect(result.place?.open).toBe(true);
      expect(result.place?.walkMin ?? 99).toBeLessThanOrEqual(10);
    }
  });

  it('widen admits an 11–20-minute place that the normal pool rejects', async () => {
    const h = newDb();
    const caller = callerFor(h);
    const far = insertPlace(h, { at: northOf(700) }); // 12 min

    const normal = await caller.places.dice(diceInput);
    expect(normal.place).toBeNull();
    expect(normal.poolSize).toBe(0);
    expect(normal.widened).toBe(false);

    const widened = await caller.places.dice({ ...diceInput, widen: true });
    expect(widened.place?.id).toBe(far);
    expect(widened.poolSize).toBe(1);
    expect(widened.widened).toBe(true);
  });

  it('returns an empty pool when nothing qualifies', async () => {
    const h = newDb();
    const caller = callerFor(h);
    const result = await caller.places.dice(diceInput);
    expect(result).toEqual({ place: null, poolSize: 0, widened: false });
  });

  it('with bounds, only picks eligible open stores inside the bounds', async () => {
    const h = newDb();
    const caller = callerFor(h);

    const insideA = insertPlace(h, { at: northOf(100) });
    const insideB = insertPlace(h, { at: northOf(150) });
    const outside = insertPlace(h, { at: northOf(5000) });
    const closedInside = insertPlace(h, { at: northOf(120), hours: closedHours() });
    const unknownInside = insertPlace(h, { at: northOf(130), hours: null });
    const excludedInside = insertPlace(h, { at: northOf(140) });

    const allowed = new Set([insideA, insideB]);
    const forbidden = new Set([outside, closedInside, unknownInside, excludedInside]);
    const bounds = boundsAround(ORIGIN, 300);

    for (let i = 0; i < 100; i += 1) {
      const result = await caller.places.dice({
        ...diceInput,
        exclude: [excludedInside],
        bounds,
      });
      expect(result.place).not.toBeNull();
      expect(result.poolSize).toBe(2);
      expect(result.widened).toBe(false);
      const id = result.place?.id ?? '';
      expect(forbidden.has(id)).toBe(false);
      expect(allowed.has(id)).toBe(true);
      expect(result.place?.open).toBe(true);
    }
  });

  it('with bounds containing no eligible open stores, returns an empty pool', async () => {
    const h = newDb();
    const caller = callerFor(h);
    const inside = insertPlace(h, { at: northOf(100) });

    const emptyPatch = await caller.places.dice({
      ...diceInput,
      bounds: boundsAround(northOf(5000), 100),
    });
    expect(emptyPatch).toEqual({ place: null, poolSize: 0, widened: false });

    const allExcluded = await caller.places.dice({
      ...diceInput,
      exclude: [inside],
      bounds: boundsAround(ORIGIN, 300),
    });
    expect(allExcluded).toEqual({ place: null, poolSize: 0, widened: false });
  });

  it('with bounds, a store beyond the 10-minute walk limit is still eligible', async () => {
    const h = newDb();
    const caller = callerFor(h);
    const far = insertPlace(h, { at: northOf(2000) });

    const normal = await caller.places.dice(diceInput);
    expect(normal).toEqual({ place: null, poolSize: 0, widened: false });

    const inViewport = await caller.places.dice({
      ...diceInput,
      bounds: boundsAround(ORIGIN, 2500),
    });
    expect(inViewport.place?.id).toBe(far);
    expect(inViewport.poolSize).toBe(1);
    expect(inViewport.widened).toBe(false);
    expect(inViewport.place?.walkMin ?? 0).toBeGreaterThan(10);

    // `widen` takes the existing radius path: bounds are ignored there.
    const widened = await caller.places.dice({
      ...diceInput,
      widen: true,
      bounds: boundsAround(ORIGIN, 2500),
    });
    expect(widened).toEqual({ place: null, poolSize: 0, widened: true });
  });
});
