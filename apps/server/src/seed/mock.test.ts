import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CUISINE_KEYS,
  DWELL_MS,
  MOCK_FRIEND_COUNT,
  MOCK_HISTORY_PERSONA_COUNT,
  MOCK_LATE_PLACES,
  MOCK_MIN_PLACES_PER_CUISINE,
  MOCK_MIN_RETURNER_PLACES,
  MOCK_PLACE_COUNT,
  MOCK_STREET_OFFSET_MAX_M,
  MOCK_STREET_OFFSET_MIN_M,
  MOCK_STRANGER_COUNT,
  TITLES,
  WEEK_MINUTES,
  addDays,
  closesAt,
  haversineM,
  normalizeHours,
  pointToPolylineM,
  taipeiDay,
  taipeiMinute,
  taipeiWeekday,
  walkMinutes,
  type HoursInterval,
  type LatLng,
} from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import {
  REPO_ROOT,
  all,
  maybeStr,
  num,
  one,
  str,
  tableNames,
  type DbRow,
} from '../db/test-fixtures';
import { computePlaceStats, isLatePlace, type StatsVisit } from '../stats/revisit';
import { TOWN, TOWN_SPOTS } from '../../seed/town';
import { seedBase } from './base';
import { MOCK_SEED, seedMock } from './mock';

const NOW = Date.parse('2026-12-07T12:08:00+08:00');
const STREETS_PATH = join(REPO_ROOT, 'apps/server/seed/streets.json');

/** V5.PLACES from design/v5-prototype/js/kit.js lines 19–27. */
const V5_PLACES = [
  {
    name: '拉麵職人',
    category: 'ramen',
    priceMin: 150,
    priceMax: 250,
    walk: 4,
    until: '21:00',
    revisit: 86,
    visitors: 52,
    rating: 4.5,
    ratingCount: 812,
    address: '實踐路 21 號',
  },
  {
    name: '阿嬤便當',
    category: 'bento',
    priceMin: 90,
    priceMax: 140,
    walk: 6,
    until: '19:30',
    revisit: 91,
    visitors: 38,
    rating: 4.4,
    ratingCount: 530,
    address: '中北路 52 號',
  },
  {
    name: '實踐路牛肉麵',
    category: 'noodles',
    priceMin: 120,
    priceMax: 200,
    walk: 8,
    until: '20:30',
    revisit: 78,
    visitors: 64,
    rating: 4.2,
    ratingCount: 1_900,
    address: '實踐路 88 號',
  },
  {
    name: '巷口咖哩',
    category: 'curry',
    priceMin: 130,
    priceMax: 180,
    walk: 5,
    until: '20:00',
    revisit: 73,
    visitors: 29,
    rating: 4.1,
    ratingCount: 1_200,
    address: '中北路 18 巷',
  },
  {
    name: '早安蛋餅屋',
    category: 'breakfast',
    priceMin: 40,
    priceMax: 90,
    walk: 3,
    until: '13:30',
    revisit: 84,
    visitors: 96,
    rating: 4.3,
    ratingCount: 640,
    address: '校門口旁',
  },
  {
    name: '夜市豆花',
    category: 'dessert',
    priceMin: 50,
    priceMax: 80,
    walk: 7,
    until: '24:00',
    revisit: 88,
    visitors: 41,
    rating: 4.6,
    ratingCount: 980,
    address: '中原夜市 B12',
  },
  {
    name: '珍奶研究所',
    category: 'drink',
    priceMin: 45,
    priceMax: 75,
    walk: 5,
    until: '22:00',
    revisit: 81,
    visitors: 47,
    rating: 4.3,
    ratingCount: 720,
    address: null,
  },
] as const;

interface StreetsFile {
  source: string;
  fetchedAt: string;
  ways: Array<{
    id: number;
    name: string | null;
    highway: string;
    coords: Array<[number, number]>;
  }>;
}

let handle: DbHandle | undefined;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

function rows(sql: string, ...params: Array<string | number | null>): DbRow[] {
  return all(db().sqlite, sql, ...params);
}

function row(sql: string, ...params: Array<string | number | null>): DbRow {
  return one(db().sqlite, sql, ...params);
}

function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

/** Streaming whole-table digest for the determinism checks (11k-row tables). */
function tableDigest(h: DbHandle, table: string): string {
  const hash = createHash('sha256');
  for (const row of h.sqlite.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).iterate()) {
    hash.update(JSON.stringify(row));
    hash.update('\n');
  }
  return hash.digest('hex');
}

/** Naive open bitmap, built independently of the hours module. */
function openBitmap(intervals: readonly HoursInterval[]): Uint8Array {
  const bitmap = new Uint8Array(WEEK_MINUTES);
  for (const interval of intervals) {
    for (let minute = interval.openMin; minute < interval.closeMin; minute += 1) {
      bitmap[mod(interval.weekday * 1440 + minute, WEEK_MINUTES)] = 1;
    }
  }
  return bitmap;
}

function bopomofoCount(text: string): number {
  let count = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x3105 && code <= 0x3129) count += 1;
  }
  return count;
}

function hanCount(text: string): number {
  let count = 0;
  for (const character of text) {
    if (/\p{Script=Han}/u.test(character)) count += 1;
  }
  return count;
}

beforeAll(() => {
  handle = createTestDb();
  seedBase(handle);
  seedMock(handle, { now: NOW });
}, 180_000);

afterAll(() => {
  handle?.close();
  handle = undefined;
});

describe('seedMock places', () => {
  it('seeds exactly MOCK_PLACE_COUNT active mock places', () => {
    const places = rows('SELECT * FROM places WHERE is_mock = 1');
    expect(places).toHaveLength(MOCK_PLACE_COUNT);
    for (const place of places) {
      expect(str(place['source'])).toBe('mock');
      expect(str(place['status'])).toBe('active');
    }
  });

  it('gives every cuisine at least MOCK_MIN_PLACES_PER_CUISINE places', () => {
    const counts = new Map<string, number>();
    for (const place of rows('SELECT category FROM places WHERE is_mock = 1')) {
      const category = str(place['category']);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    for (const cuisine of CUISINE_KEYS) {
      expect(counts.get(cuisine) ?? 0).toBeGreaterThanOrEqual(MOCK_MIN_PLACES_PER_CUISINE);
    }
  });

  it('keeps every place inside the town and on a street 8–15 m away', () => {
    const places = rows('SELECT id, lat, lng FROM places WHERE is_mock = 1');
    const streets = JSON.parse(readFileSync(STREETS_PATH, 'utf8')) as StreetsFile;
    const lines: LatLng[][] = streets.ways
      .map((way) => way.coords.map(([lat, lng]) => ({ lat, lng })))
      .filter((line) => line.length > 0);
    expect(lines.length).toBeGreaterThan(0);

    for (const place of places) {
      const point: LatLng = { lat: num(place['lat']), lng: num(place['lng']) };
      expect(haversineM(TOWN.center, point)).toBeLessThanOrEqual(TOWN.radiusM);
      let nearest = Number.POSITIVE_INFINITY;
      for (const line of lines) {
        const distance = pointToPolylineM(point, line).distanceM;
        if (distance < nearest) nearest = distance;
      }
      expect(nearest).toBeGreaterThanOrEqual(MOCK_STREET_OFFSET_MIN_M - 0.5);
      expect(nearest).toBeLessThanOrEqual(MOCK_STREET_OFFSET_MAX_M + 0.5);
    }
  });

  it('keeps every pair of places at least 5 m apart', () => {
    const places = rows('SELECT id, lat, lng FROM places WHERE is_mock = 1').map((place) => ({
      id: str(place['id']),
      point: { lat: num(place['lat']), lng: num(place['lng']) },
    }));
    for (let i = 0; i < places.length; i += 1) {
      for (let j = i + 1; j < places.length; j += 1) {
        const a = places[i];
        const b = places[j];
        if (a === undefined || b === undefined) continue;
        expect(haversineM(a.point, b.point)).toBeGreaterThanOrEqual(5);
      }
    }
  });

  it('seeds ratings, rating counts and price ranges in the spec bands', () => {
    for (const place of rows('SELECT * FROM places WHERE is_mock = 1')) {
      const rating = num(place['rating']);
      const ratingCount = num(place['rating_count']);
      expect(rating).toBeGreaterThanOrEqual(3.6);
      expect(rating).toBeLessThanOrEqual(4.8);
      expect(ratingCount).toBeGreaterThanOrEqual(50);
      expect(ratingCount).toBeLessThanOrEqual(2_000);
      expect(str(place['rating_source'])).toBe('mock');
      const priceMin = num(place['price_min']);
      const priceMax = num(place['price_max']);
      expect(priceMin).toBeGreaterThan(0);
      expect(priceMin).toBeLessThanOrEqual(priceMax);
    }
  });

  it('stores canonical hours for every place', () => {
    const hourRows = rows('SELECT * FROM place_hours');
    expect(hourRows.length).toBeGreaterThan(0);
    const byPlace = new Map<string, HoursInterval[]>();
    for (const hour of hourRows) {
      const placeId = str(hour['place_id']);
      const list = byPlace.get(placeId) ?? [];
      list.push({
        weekday: num(hour['weekday']),
        openMin: num(hour['open_min']),
        closeMin: num(hour['close_min']),
      });
      byPlace.set(placeId, list);
    }
    for (const place of rows('SELECT id FROM places WHERE is_mock = 1')) {
      const stored = byPlace.get(str(place['id'])) ?? [];
      expect(stored.length).toBeGreaterThan(0);
      const sorted = [...stored].sort((a, b) => a.weekday - b.weekday || a.openMin - b.openMin);
      expect(normalizeHours(stored)).toEqual(sorted);
    }
  });

  it('seeds about MOCK_LATE_PLACES late places, 24/7 places and single-day closures', () => {
    const hourRows = rows('SELECT * FROM place_hours');
    const byPlace = new Map<string, HoursInterval[]>();
    for (const hour of hourRows) {
      const placeId = str(hour['place_id']);
      const list = byPlace.get(placeId) ?? [];
      list.push({
        weekday: num(hour['weekday']),
        openMin: num(hour['open_min']),
        closeMin: num(hour['close_min']),
      });
      byPlace.set(placeId, list);
    }
    const placeIds = rows('SELECT id FROM places WHERE is_mock = 1').map((place) =>
      str(place['id']),
    );
    let latePlaces = 0;
    let allDayPlaces = 0;
    let singleClosurePlaces = 0;
    for (const placeId of placeIds) {
      const hours = byPlace.get(placeId) ?? [];
      if (isLatePlace(hours)) latePlaces += 1;
      const bitmap = openBitmap(hours);
      let openMinutes = 0;
      for (const bit of bitmap) if (bit === 1) openMinutes += 1;
      if (openMinutes === WEEK_MINUTES) allDayPlaces += 1;
      let fullyClosedWeekdays = 0;
      for (let weekday = 0; weekday < 7; weekday += 1) {
        let closed = 0;
        for (let minute = 0; minute < 1440; minute += 1) {
          if ((bitmap[weekday * 1440 + minute] ?? 0) === 0) closed += 1;
        }
        if (closed === 1440) fullyClosedWeekdays += 1;
      }
      if (fullyClosedWeekdays === 1) singleClosurePlaces += 1;
    }
    expect(latePlaces).toBeGreaterThanOrEqual(MOCK_LATE_PLACES - 2);
    expect(latePlaces).toBeLessThanOrEqual(MOCK_LATE_PLACES + 4);
    expect(allDayPlaces).toBeGreaterThanOrEqual(2);
    expect(singleClosurePlaces).toBeGreaterThanOrEqual(3);
  });

  it('reproduces the seven v5 places', () => {
    const places = rows('SELECT * FROM places WHERE is_mock = 1');
    const spot = TOWN_SPOTS.find((entry) => entry.name === '校門口');
    if (spot === undefined) throw new Error('missing 校門口 spot');
    for (const expected of V5_PLACES) {
      const matches = places.filter((place) => str(place['name']) === expected.name);
      expect(matches).toHaveLength(1);
      const place = matches[0];
      if (place === undefined) continue;
      const placeId = str(place['id']);
      expect(str(place['category'])).toBe(expected.category);
      expect(num(place['price_min'])).toBe(expected.priceMin);
      expect(num(place['price_max'])).toBe(expected.priceMax);
      expect(num(place['rating'])).toBeCloseTo(expected.rating, 10);
      expect(num(place['rating_count'])).toBe(expected.ratingCount);
      expect(maybeStr(place['address'])).toBe(expected.address);
      const hours = rows(
        'SELECT weekday, open_min, close_min FROM place_hours WHERE place_id = ?',
        placeId,
      ).map((hour) => ({
        weekday: num(hour['weekday']),
        openMin: num(hour['open_min']),
        closeMin: num(hour['close_min']),
      }));
      expect(closesAt(hours, NOW)).toBe(expected.until);
      const point: LatLng = { lat: num(place['lat']), lng: num(place['lng']) };
      const walk = walkMinutes(haversineM(spot, point));
      expect(Math.abs(walk - expected.walk)).toBeLessThanOrEqual(1);
    }
  });

  it('indexes every name for search and spells initials in Bopomofo', () => {
    const places = rows('SELECT name, search_name, search_initials FROM places WHERE is_mock = 1');
    for (const place of places) {
      const name = str(place['name']);
      expect(str(place['search_name'])).toBe(name.normalize('NFKC').toLowerCase());
      const initials = str(place['search_initials']);
      expect(bopomofoCount(initials)).toBe(hanCount(name));
    }
    const beef = places.find((place) => str(place['name']) === '實踐路牛肉麵');
    const ramen = places.find((place) => str(place['name']) === '拉麵職人');
    expect(beef).toBeDefined();
    expect(ramen).toBeDefined();
    if (beef === undefined || ramen === undefined) return;
    expect(str(beef['search_initials'])).toContain('ㄋㄖㄇ');
    expect(str(ramen['search_initials']).startsWith('ㄌㄇ')).toBe(true);
  });
});

describe('seedMock personas', () => {
  it('seeds the expected number of personas with no phone and a kind', () => {
    const personas = rows(
      `SELECT u.id AS id, u.is_mock AS is_mock, u.phone_e164 AS phone, u.status AS status,
              p.kind AS kind, p.habits AS habits
         FROM mock_personas p
         JOIN users u ON u.id = p.user_id
         JOIN profiles pr ON pr.user_id = u.id`,
    );
    expect(personas).toHaveLength(
      MOCK_FRIEND_COUNT + MOCK_STRANGER_COUNT + MOCK_HISTORY_PERSONA_COUNT,
    );
    for (const persona of personas) {
      expect(num(persona['is_mock'])).toBe(1);
      expect(persona['phone']).toBeNull();
      expect(str(persona['status'])).toBe('active');
      const habits = JSON.parse(str(persona['habits'])) as Record<string, unknown>;
      expect(Object.keys(habits).length).toBeGreaterThan(0);
    }
    const kinds = new Map<string, number>();
    for (const persona of personas) {
      const kind = str(persona['kind']);
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    expect(kinds.get('friend')).toBe(MOCK_FRIEND_COUNT);
    expect(kinds.get('stranger')).toBe(MOCK_STRANGER_COUNT);
    expect(kinds.get('history')).toBe(MOCK_HISTORY_PERSONA_COUNT);
  });

  it('gives the four friends their species and titles', () => {
    const friends = rows(
      `SELECT pr.display_name AS name, pr.species AS species, pr.title_key AS title_key
         FROM mock_personas p
         JOIN profiles pr ON pr.user_id = p.user_id
        WHERE p.kind = 'friend'`,
    );
    expect(friends).toHaveLength(MOCK_FRIEND_COUNT);
    const byName = new Map(friends.map((friend) => [str(friend['name']), friend]));
    expect(new Set(byName.keys())).toEqual(new Set(['阿哲', '小美', 'Mia', '凱文']));
    const cases = [
      { name: '阿哲', species: 'taro', titleZh: '宵夜魂' },
      { name: '小美', species: 'pudding', titleZh: '早餐控' },
      { name: 'Mia', species: 'corn', titleZh: '覓食新手' },
      { name: '凱文', species: 'tomato', titleZh: '巷口常客' },
    ] as const;
    for (const expected of cases) {
      const friend = byName.get(expected.name);
      expect(friend).toBeDefined();
      if (friend === undefined) continue;
      expect(str(friend['species'])).toBe(expected.species);
      const title = TITLES.find((entry) => entry.key === str(friend['title_key']));
      expect(title?.zh).toBe(expected.titleZh);
    }
  });

  it('seeds the three named strangers among the map strangers', () => {
    const strangers = rows(
      `SELECT pr.display_name AS name
         FROM mock_personas p
         JOIN profiles pr ON pr.user_id = p.user_id
        WHERE p.kind = 'stranger'`,
    );
    expect(strangers).toHaveLength(MOCK_STRANGER_COUNT);
    const names = new Set(strangers.map((stranger) => str(stranger['name'])));
    for (const name of ['害羞的蛋餅', '想睡的珍奶', '剛下課的番茄']) {
      expect(names.has(name)).toBe(true);
    }
  });
});

describe('seedMock history', () => {
  it('seeds counted persona visits inside the 180-day window', () => {
    const visits = rows(
      `SELECT v.*
         FROM visits v
         JOIN mock_personas p ON p.user_id = v.user_id`,
    );
    const total = num(row('SELECT COUNT(*) AS c FROM visits')['c']);
    expect(visits.length).toBe(total);
    expect(visits.length).toBeGreaterThan(0);

    const today = taipeiDay(NOW);
    const windowStart = addDays(today, -179);
    const perPersonaDay = new Map<string, number>();
    // One violation count instead of ~10 expects per visit over 11k visits.
    let failures = 0;
    const examples: string[] = [];
    for (const visit of visits) {
      const visitDay = str(visit['visit_day']);
      const arrivedAt = num(visit['arrived_at']);
      const countedAt = num(visit['counted_at']);
      const comment = maybeStr(visit['comment']);
      const ok =
        num(visit['is_mock']) === 1 &&
        str(visit['status']) === 'counted' &&
        visitDay === taipeiDay(arrivedAt) &&
        visitDay >= windowStart &&
        visitDay <= today &&
        arrivedAt + DWELL_MS <= countedAt &&
        countedAt <= NOW &&
        (comment === null || comment.length <= 30);
      if (!ok) {
        failures += 1;
        if (examples.length < 3) examples.push(str(visit['id']));
      }
      const key = `${str(visit['user_id'])}|${visitDay}`;
      perPersonaDay.set(key, (perPersonaDay.get(key) ?? 0) + 1);
    }
    expect(failures, `violating visits: ${examples.join(', ')}`).toBe(0);
    expect(Math.max(0, ...perPersonaDay.values())).toBeLessThanOrEqual(3);
  });

  it('only stamps visits while the place is open', () => {
    const byPlace = new Map<string, HoursInterval[]>();
    for (const hour of rows('SELECT * FROM place_hours')) {
      const placeId = str(hour['place_id']);
      const list = byPlace.get(placeId) ?? [];
      list.push({
        weekday: num(hour['weekday']),
        openMin: num(hour['open_min']),
        closeMin: num(hour['close_min']),
      });
      byPlace.set(placeId, list);
    }
    // One naive open bitmap per place, then a lookup per visit, instead of
    // isOpenAt (which rebuilds week info) on every one of the 11k visits. A
    // place with no hours rows has no bitmap and counts as a failure.
    const bitmaps = new Map<string, Uint8Array>();
    for (const [placeId, hours] of byPlace) bitmaps.set(placeId, openBitmap(hours));
    let failures = 0;
    const examples: string[] = [];
    for (const visit of rows('SELECT id, place_id, arrived_at FROM visits')) {
      const bitmap = bitmaps.get(str(visit['place_id']));
      const at = num(visit['arrived_at']);
      const open =
        bitmap !== undefined && bitmap[taipeiWeekday(at) * 1440 + taipeiMinute(at)] === 1;
      if (!open) {
        failures += 1;
        if (examples.length < 3) examples.push(str(visit['id']));
      }
    }
    expect(failures, `visits stamped while closed: ${examples.join(', ')}`).toBe(0);
  });

  it('reproduces the seven v5 places’ visitor counts and revisit rates', () => {
    const statsVisits: StatsVisit[] = rows("SELECT * FROM visits WHERE status = 'counted'").map(
      (visit) => ({
        userId: str(visit['user_id']),
        placeId: str(visit['place_id']),
        visitDay: str(visit['visit_day']),
        countedAt: num(visit['counted_at']),
        mealId: maybeStr(visit['meal_id']),
      }),
    );
    const stats = computePlaceStats(statsVisits, NOW);
    const placeIdByName = new Map(
      rows('SELECT id, name FROM places WHERE is_mock = 1').map((place) => [
        str(place['name']),
        str(place['id']),
      ]),
    );
    for (const expected of V5_PLACES) {
      const placeId = placeIdByName.get(expected.name);
      expect(placeId).toBeDefined();
      if (placeId === undefined) continue;
      const row = stats.get(placeId);
      expect(row).toBeDefined();
      if (row === undefined) continue;
      expect(row.visitors).toBe(expected.visitors);
      expect(row.revisitRate).not.toBeNull();
      if (row.revisitRate === null) continue;
      expect(Math.abs(Math.round(100 * row.revisitRate) - expected.revisit)).toBeLessThanOrEqual(1);
    }
  });

  it('gives at least MOCK_MIN_RETURNER_PLACES places 10+ returners', () => {
    const statsVisits: StatsVisit[] = rows("SELECT * FROM visits WHERE status = 'counted'").map(
      (visit) => ({
        userId: str(visit['user_id']),
        placeId: str(visit['place_id']),
        visitDay: str(visit['visit_day']),
        countedAt: num(visit['counted_at']),
        mealId: maybeStr(visit['meal_id']),
      }),
    );
    const stats = computePlaceStats(statsVisits, NOW);
    let qualified = 0;
    for (const row of stats.values()) if (row.returners >= 10) qualified += 1;
    expect(qualified).toBeGreaterThanOrEqual(MOCK_MIN_RETURNER_PLACES);
  });

  it('writes place_stats for every mock place matching the pure stats', () => {
    const statsVisits: StatsVisit[] = rows("SELECT * FROM visits WHERE status = 'counted'").map(
      (visit) => ({
        userId: str(visit['user_id']),
        placeId: str(visit['place_id']),
        visitDay: str(visit['visit_day']),
        countedAt: num(visit['counted_at']),
        mealId: maybeStr(visit['meal_id']),
      }),
    );
    const placeIds = rows('SELECT id FROM places WHERE is_mock = 1').map((place) =>
      str(place['id']),
    );
    const expected = computePlaceStats(statsVisits, NOW, placeIds);
    const stored = rows('SELECT * FROM place_stats');
    expect(stored).toHaveLength(MOCK_PLACE_COUNT);
    for (const statsRow of stored) {
      const placeId = str(statsRow['place_id']);
      const want = expected.get(placeId);
      expect(want).toBeDefined();
      if (want === undefined) continue;
      expect(num(statsRow['visitors_180d'])).toBe(want.visitors);
      expect(num(statsRow['returners_180d'])).toBe(want.returners);
      expect(num(statsRow['stamps_7d'])).toBe(want.stamps7d);
      expect(num(statsRow['score'])).toBeCloseTo(want.score, 9);
      if (want.revisitRate === null) {
        // revisit_rate and solo_share are NOT NULL in the schema.
        expect(num(statsRow['revisit_rate'])).toBe(0);
      } else {
        expect(num(statsRow['revisit_rate'])).toBeCloseTo(want.revisitRate, 9);
      }
      if (want.soloShare === null) {
        expect(num(statsRow['solo_share'])).toBe(0);
      } else {
        expect(num(statsRow['solo_share'])).toBeCloseTo(want.soloShare, 9);
      }
    }
  });
});

describe('seedMock determinism', () => {
  it('repeats identical rows for the same seed and now', () => {
    const other = createTestDb();
    try {
      seedBase(other);
      seedMock(other, { now: NOW, seed: MOCK_SEED });
      const sourceTables = tableNames(db().sqlite);
      expect(tableNames(other.sqlite)).toEqual(sourceTables);
      for (const table of sourceTables) {
        expect(tableDigest(other, table), table).toBe(tableDigest(db(), table));
      }
    } finally {
      other.close();
    }
  }, 180_000);

  it('changes the visits table when the seed changes', () => {
    const other = createTestDb();
    try {
      seedBase(other);
      seedMock(other, { now: NOW, seed: MOCK_SEED + 1 });
      expect(tableDigest(other, 'visits')).not.toBe(tableDigest(db(), 'visits'));
    } finally {
      other.close();
    }
  }, 180_000);
});
