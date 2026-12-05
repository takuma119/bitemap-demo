import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { haversineM, ITEM_CATALOG } from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { all, num, one, REPO_ROOT, str } from '../db/test-fixtures';
import { seedBase, seedPlacesFixture } from './base';

const BBOX = { minLat: 24.945, maxLat: 24.97, minLng: 121.225, maxLng: 121.255 };
const TOWN_CENTRE_RADIUS_M = 1_500;
const SPOT_SPACING_M = 50;

interface HourRow {
  weekday: number;
  open_min: number;
  close_min: number;
}

let handle: DbHandle | undefined;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

function hoursFor(placeId: string): HourRow[] {
  return all(
    db().sqlite,
    'SELECT weekday, open_min, close_min FROM place_hours WHERE place_id = ?',
    placeId,
  ).map((row) => ({
    weekday: num(row['weekday']),
    open_min: num(row['open_min']),
    close_min: num(row['close_min']),
  }));
}

function hasWindow(rows: HourRow[], weekday: number, openMin: number, closeMin: number): boolean {
  return rows.some(
    (row) => row.weekday === weekday && row.open_min === openMin && row.close_min === closeMin,
  );
}

function everyDay(rows: HourRow[], openMin: number, closeMin: number): boolean {
  return (
    rows.length === 7 &&
    [0, 1, 2, 3, 4, 5, 6].every((day) => hasWindow(rows, day, openMin, closeMin))
  );
}

function insideBbox(lat: number, lng: number): boolean {
  return lat >= BBOX.minLat && lat <= BBOX.maxLat && lng >= BBOX.minLng && lng <= BBOX.maxLng;
}

beforeAll(() => {
  handle = createTestDb();
  seedBase(handle);
  seedPlacesFixture(handle);
});

afterAll(() => {
  handle?.close();
  handle = undefined;
});

describe('seed:base town', () => {
  it('seeds exactly one 中原大學 town with the expected labels', () => {
    const towns = all(db().sqlite, 'SELECT * FROM towns');
    expect(towns).toHaveLength(1);
    const town = towns[0];
    if (town === undefined) throw new Error('missing town');
    expect(str(town['slug'])).toBe('cycu');
    expect(str(town['name'])).toBe('中原大學');
    expect(str(town['short'])).toBe('中原');
    expect(str(town['district_label'])).toBe('中原商圈');
    expect(insideBbox(num(town['center_lat']), num(town['center_lng']))).toBe(true);
  });

  it('seeds the five spots in sort order', () => {
    const names = all(db().sqlite, 'SELECT name FROM town_spots ORDER BY sort').map((row) =>
      str(row['name']),
    );
    expect(names).toEqual(['校門口', '圖書館前', '夜市入口', '中北路口', '實踐路']);
  });

  it('seeds the two zones', () => {
    const names = all(db().sqlite, 'SELECT name FROM town_zones').map((row) => str(row['name']));
    expect(names.sort()).toEqual(['夜市一帶', '實踐路一帶'].sort());
  });

  it('keeps every spot and zone near the town centre and its 50 m spacing', () => {
    const town = one(db().sqlite, 'SELECT * FROM towns');
    const centre = { lat: num(town['center_lat']), lng: num(town['center_lng']) };

    const spots = all(db().sqlite, 'SELECT name, lat, lng FROM town_spots');
    for (const spot of spots) {
      const point = { lat: num(spot['lat']), lng: num(spot['lng']) };
      expect(insideBbox(point.lat, point.lng), `${str(spot['name'])} inside bbox`).toBe(true);
      expect(
        haversineM(centre, point),
        `${str(spot['name'])} within ${TOWN_CENTRE_RADIUS_M} m`,
      ).toBeLessThanOrEqual(TOWN_CENTRE_RADIUS_M);
    }
    for (let a = 0; a < spots.length; a += 1) {
      for (let b = a + 1; b < spots.length; b += 1) {
        const first = spots[a];
        const second = spots[b];
        if (first === undefined || second === undefined) continue;
        expect(
          haversineM(
            { lat: num(first['lat']), lng: num(first['lng']) },
            { lat: num(second['lat']), lng: num(second['lng']) },
          ),
          `${str(first['name'])} vs ${str(second['name'])}`,
        ).toBeGreaterThanOrEqual(SPOT_SPACING_M);
      }
    }

    const zones = all(db().sqlite, 'SELECT name, center_lat, center_lng, radius_m FROM town_zones');
    for (const zone of zones) {
      const point = { lat: num(zone['center_lat']), lng: num(zone['center_lng']) };
      expect(insideBbox(point.lat, point.lng), `${str(zone['name'])} inside bbox`).toBe(true);
      expect(
        haversineM(centre, point),
        `${str(zone['name'])} within ${TOWN_CENTRE_RADIUS_M} m`,
      ).toBeLessThanOrEqual(TOWN_CENTRE_RADIUS_M);
      expect(num(zone['radius_m'])).toBeGreaterThanOrEqual(100);
      expect(num(zone['radius_m'])).toBeLessThanOrEqual(600);
    }
  });

  it('records an OSM source for the town, every spot and every zone', () => {
    const sources = JSON.parse(
      readFileSync(join(REPO_ROOT, 'apps/server/seed/town-sources.json'), 'utf8'),
    ) as TownSourcesFile;

    const spotNames = all(db().sqlite, 'SELECT name FROM town_spots').map((row) =>
      str(row['name']),
    );
    const zoneNames = all(db().sqlite, 'SELECT name FROM town_zones').map((row) =>
      str(row['name']),
    );

    expectSource(sources.town, 'town');
    for (const name of spotNames) {
      expectSource(sources.spots?.[name], `spot ${name}`);
    }
    for (const name of zoneNames) {
      expectSource(sources.zones?.[name], `zone ${name}`);
    }
  });

  it('seeds the item catalog exactly', () => {
    const ids = all(db().sqlite, 'SELECT id FROM items ORDER BY id').map((row) => str(row['id']));
    const expected = ITEM_CATALOG.map((item) => item.id).sort();
    expect(ids).toEqual(expected);
  });
});

describe('seedPlacesFixture', () => {
  it('adds eight mock places inside 800 m of 校門口', () => {
    const town = one(db().sqlite, 'SELECT * FROM towns');
    const spot = one(db().sqlite, "SELECT * FROM town_spots WHERE name = '校門口'");
    const spotPoint = { lat: num(spot['lat']), lng: num(spot['lng']) };
    const places = all(db().sqlite, 'SELECT * FROM places');

    expect(places).toHaveLength(8);
    for (const place of places) {
      expect(num(place['is_mock'])).toBe(1);
      expect(str(place['source'])).toBe('mock');
      expect(str(place['town_id'])).toBe(str(town['id']));
      const point = { lat: num(place['lat']), lng: num(place['lng']) };
      expect(insideBbox(point.lat, point.lng), `${str(place['name'])} inside bbox`).toBe(true);
      expect(
        haversineM(spotPoint, point),
        `${str(place['name'])} within 800 m of 校門口`,
      ).toBeLessThanOrEqual(800);
    }
  });

  it('covers all eight hours shapes on eight distinct places', () => {
    const places = all(db().sqlite, 'SELECT * FROM places');
    const byShape = new Map<string, Set<string>>();
    const add = (shape: string, id: string): void => {
      const ids = byShape.get(shape) ?? new Set<string>();
      ids.add(id);
      byShape.set(shape, ids);
    };

    for (const place of places) {
      const id = str(place['id']);
      const rows = hoursFor(id);
      if (str(place['category']) === 'breakfast' && everyDay(rows, 360, 810)) {
        add('breakfast', id);
      }
      const lunchAndDinner =
        rows.length === 14 &&
        [0, 1, 2, 3, 4, 5, 6].every(
          (day) => hasWindow(rows, day, 660, 840) && hasWindow(rows, day, 1020, 1230),
        );
      if (lunchAndDinner) add('lunch-dinner', id);
      if (everyDay(rows, 1020, 1440)) add('late', id);
      if (everyDay(rows, 1080, 1560)) add('overnight', id);
      if (everyDay(rows, 0, 1440)) add('all-day', id);
      if (
        !rows.some((row) => row.weekday === 0) &&
        [1, 2, 3, 4, 5, 6].every((day) => rows.some((row) => row.weekday === day))
      ) {
        add('monday-closed', id);
      }
      if (str(place['hours_source']) === 'none' && rows.length === 0) {
        add('no-hours', id);
      }
      if (str(place['status']) === 'closed') add('closed', id);
    }

    expect([...byShape.keys()].sort()).toEqual(
      [
        'all-day',
        'breakfast',
        'closed',
        'late',
        'lunch-dinner',
        'monday-closed',
        'no-hours',
        'overnight',
      ].sort(),
    );
    const placeIds = new Set<string>();
    for (const [shape, ids] of byShape) {
      expect(ids.size, `${shape} must match exactly one place`).toBe(1);
      for (const id of ids) placeIds.add(id);
    }
    expect(placeIds.size).toBe(8);
  });
});

interface TownSourceEntry {
  source?: unknown;
  osm_type?: unknown;
  osm_id?: unknown;
  derivation?: unknown;
}

interface TownSourcesFile {
  town?: TownSourceEntry;
  spots?: Record<string, TownSourceEntry>;
  zones?: Record<string, TownSourceEntry>;
}

function expectSource(entry: TownSourceEntry | undefined, label: string): void {
  expect(entry, `${label} source entry`).toBeDefined();
  if (entry === undefined) return;
  expect(typeof entry.source, `${label} source`).toBe('string');
  expect(String(entry.source), `${label} source URL`).toContain('openstreetmap.org');
  const hasOsm =
    typeof entry.osm_type === 'string' &&
    entry.osm_type.trim() !== '' &&
    (typeof entry.osm_id === 'number' ||
      (typeof entry.osm_id === 'string' && entry.osm_id.trim() !== ''));
  const hasDerivation = typeof entry.derivation === 'string' && entry.derivation.trim() !== '';
  expect(hasOsm || hasDerivation, `${label} needs osm_type+osm_id or derivation`).toBe(true);
}
