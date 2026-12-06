/**
 * §14 index-builder tests: street derivation (address and streets.json
 * fallback), keyword terms, and 地點 open counts at two instants.
 */
import {
  SEARCH_SPOT_RADIUS_M,
  createIdFactory,
  fixedClock,
  haversineM,
  mulberry32,
  openState,
  taipeiTimeAt,
  type HoursInterval,
  type WeeklyHours,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { TOWN_ZONES, TOWN_SPOTS } from '../../seed/town';
import { createTestDb, type DbHandle } from '../db';
import { seedBase } from '../seed/base';
import { placeHours, places, towns } from '../db/schema';
import { insertRow } from '../db/test-fixtures';
import { buildSearchIndex, nearestStreetName, streetFromAddress } from './search-service';

const NOON = taipeiTimeAt('2026-12-07', 12 * 60);
const EVENING = taipeiTimeAt('2026-12-07', 20 * 60);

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

const ids = createIdFactory(fixedClock(NOON), mulberry32(0x73656172));

function daily(openMin: number, closeMin: number): HoursInterval[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, openMin, closeMin }));
}

function insertPlace(
  h: DbHandle,
  townId: string,
  opts: {
    name: string;
    category: string;
    lat: number;
    lng: number;
    address: string | null;
    hours: HoursInterval[];
  },
): string {
  const id = ids.next();
  insertRow(h.sqlite, 'places', {
    id,
    town_id: townId,
    name: opts.name,
    category: opts.category,
    lat: opts.lat,
    lng: opts.lng,
    address: opts.address,
    price_min: 50,
    price_max: 150,
    phone: null,
    website: null,
    source: 'mock',
    created_by: null,
    rating: 4,
    rating_count: 10,
    rating_source: 'mock',
    osm_type: null,
    osm_id: null,
    google_place_id: null,
    hours_source: 'mock',
    hours_raw: null,
    hours_checked_at: NOON,
    status: 'active',
    why: null,
    search_name: opts.name,
    search_initials: '',
    is_mock: 1,
    updated_at: NOON,
    created_at: NOON,
  });
  for (const interval of opts.hours) {
    insertRow(h.sqlite, 'place_hours', {
      place_id: id,
      weekday: interval.weekday,
      open_min: interval.openMin,
      close_min: interval.closeMin,
      created_at: NOON,
    });
  }
  return id;
}

/** A tiny independent membership/counting reference over the raw rows. */
function referenceOpenIds(h: DbHandle, now: number): Set<string> {
  const rows = h.db
    .select({ id: places.id, lat: places.lat, lng: places.lng })
    .from(places)
    .where(eq(places.status, 'active'))
    .all();
  const hourRows = h.db
    .select({
      placeId: placeHours.placeId,
      weekday: placeHours.weekday,
      openMin: placeHours.openMin,
      closeMin: placeHours.closeMin,
    })
    .from(placeHours)
    .all();
  const byPlace = new Map<string, HoursInterval[]>();
  for (const row of hourRows) {
    const list = byPlace.get(row.placeId) ?? [];
    list.push({ weekday: row.weekday, openMin: row.openMin, closeMin: row.closeMin });
    byPlace.set(row.placeId, list);
  }
  const open = new Set<string>();
  for (const row of rows) {
    const hours: WeeklyHours = byPlace.get(row.id) ?? null;
    if (openState(hours, now)?.open === true) open.add(row.id);
  }
  return open;
}

function countOpen(idsToCount: readonly string[], open: ReadonlySet<string>): number {
  return idsToCount.filter((id) => open.has(id)).length;
}

describe('street derivation', () => {
  it('reads the leading street token from an address', () => {
    expect(streetFromAddress('實踐路 21 號')).toBe('實踐路');
    expect(streetFromAddress('中北路 18 巷')).toBe('中北路');
    expect(streetFromAddress('  中華路 2 號')).toBe('中華路');
    expect(streetFromAddress('校門口旁')).toBeNull();
    expect(streetFromAddress('中原夜市 B12')).toBeNull();
    expect(streetFromAddress(null)).toBeNull();
  });

  it('falls back to the nearest named way from streets.json', () => {
    // The first coordinate of 普義路 in apps/server/seed/streets.json.
    const name = nearestStreetName({ lat: 24.958635, lng: 121.233029 });
    expect(name).toBe('普義路');
    // Open water far from every seeded way.
    expect(nearestStreetName({ lat: 25.2, lng: 121.6 })).toBeNull();
  });
});

describe('buildSearchIndex', () => {
  it('builds keywords and per-call open counts for streets, zones and spots', () => {
    const h = newDb();
    const town = h.db.select({ id: towns.id }).from(towns).get();
    if (town === undefined) throw new Error('seedBase did not create a town');
    const [nightZone] = TOWN_ZONES;
    if (nightZone === undefined) throw new Error('town zones missing');

    const a = insertPlace(h, town.id, {
      name: '夜市牛肉麵',
      category: 'noodles',
      lat: nightZone.lat,
      lng: nightZone.lng,
      address: '實踐路 21 號',
      hours: daily(11 * 60, 14 * 60),
    });
    const b = insertPlace(h, town.id, {
      name: '白天拉麵',
      category: 'ramen',
      lat: 24.95,
      lng: 121.246,
      address: '實踐路 88 號',
      hours: daily(18 * 60, 21 * 60),
    });
    const c = insertPlace(h, town.id, {
      name: '外帶便當',
      category: 'bento',
      lat: 24.958635,
      lng: 121.233029,
      address: null,
      hours: daily(0, 1440),
    });

    const noon = buildSearchIndex(h, town.id, NOON);
    const evening = buildSearchIndex(h, town.id, EVENING);

    // Keywords: cuisine zh name + cuisine keyword + street + containing zone.
    const placeA = noon.places.find((place) => place.id === a);
    if (placeA === undefined) throw new Error('place a missing from the index');
    expect(placeA.keywords).toContain('麵食');
    expect(placeA.keywords).toContain('牛肉麵');
    expect(placeA.keywords).toContain('實踐路');
    expect(placeA.keywords).toContain(nightZone.name);

    // A place without a street in its address borrows the nearest way.
    const placeC = noon.places.find((place) => place.id === c);
    if (placeC === undefined) throw new Error('place c missing from the index');
    expect(placeC.keywords).toContain('普義路');
    expect(noon.locations.some((l) => l.kind === 'street' && l.name === '普義路')).toBe(true);

    // Every location's openCount equals the independent count at both instants.
    const rows = h.db
      .select({ id: places.id, lat: places.lat, lng: places.lng })
      .from(places)
      .all();
    const openAtNoon = referenceOpenIds(h, NOON);
    const openAtEvening = referenceOpenIds(h, EVENING);
    for (const [label, index, open] of [
      ['noon', noon, openAtNoon] as const,
      ['evening', evening, openAtEvening] as const,
    ]) {
      for (const location of index.locations) {
        let members: string[];
        if (location.kind === 'street' && location.name === '實踐路') {
          members = [a, b];
        } else if (location.kind === 'street' && location.name === '普義路') {
          members = [c];
        } else if (location.kind === 'zone') {
          const zone = TOWN_ZONES.find((entry) => entry.name === location.name);
          if (zone === undefined) throw new Error(`unknown zone ${location.name}`);
          members = rows
            .filter((row) => haversineM(row, { lat: zone.lat, lng: zone.lng }) <= zone.radiusM)
            .map((row) => row.id);
        } else if (location.kind === 'spot') {
          const spot = TOWN_SPOTS.find((entry) => entry.name === location.name);
          if (spot === undefined) throw new Error(`unknown spot ${location.name}`);
          members = rows
            .filter(
              (row) => haversineM(row, { lat: spot.lat, lng: spot.lng }) <= SEARCH_SPOT_RADIUS_M,
            )
            .map((row) => row.id);
        } else {
          // A street that the fixture never asserted on.
          continue;
        }
        expect(location.openCount, `${label} ${location.kind} ${location.name}`).toBe(
          countOpen(members, open),
        );
      }
    }

    // The two instants really differ: A is open at noon, B in the evening.
    const street = (index: typeof noon) =>
      index.locations.find((l) => l.kind === 'street' && l.name === '實踐路');
    expect(street(noon)?.openCount).toBe(1);
    expect(street(evening)?.openCount).toBe(1);
    const zone = (index: typeof noon) =>
      index.locations.find((l) => l.kind === 'zone' && l.name === nightZone.name);
    expect(zone(noon)?.openCount).toBe(openAtNoon.has(a) ? 1 : 0);
    expect(zone(evening)?.openCount).toBe(0);
    expect(openAtNoon.has(a)).toBe(true);
    expect(openAtNoon.has(b)).toBe(false);
    expect(openAtEvening.has(b)).toBe(true);
    expect(openAtNoon.has(c)).toBe(true);
  });
});
