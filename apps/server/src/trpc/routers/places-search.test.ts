/**
 * WP2.5 search API tests on the seeded mock world plus the recent-search list.
 */
import {
  createFakeClock,
  createIdFactory,
  fixedClock,
  mulberry32,
  searchOutput,
  taipeiTimeAt,
  type Clock,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../../db';
import { insertRow } from '../../db/test-fixtures';
import { createUserWithProfile } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import { seedBase } from '../../seed/base';
import { MOCK_SEED, seedMock } from '../../seed/mock';
import { searchInitials, searchName } from '../../places/search-index';
import type { Context } from '../context';
import { appRouter } from '../root';

const NOW = taipeiTimeAt('2026-12-07', 12 * 60 + 8);

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function newDb(opts: { mock?: boolean } = {}): DbHandle {
  const h = createTestDb();
  seedBase(h);
  if (opts.mock !== false) seedMock(h, { now: NOW, seed: MOCK_SEED });
  handles.push(h);
  return h;
}

function callerFor(h: DbHandle, userId: string | null, clock: Clock = fixedClock(NOW)) {
  const ctx: Context = {
    userId,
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

function recentRowCount(h: DbHandle, userId: string): number {
  const row = h.sqlite
    .prepare('SELECT COUNT(*) AS n FROM recent_searches WHERE user_id = ?')
    .get(userId) as { n: number } | undefined;
  return row?.n ?? 0;
}

describe('places.search on the mock world', () => {
  it('finds 牛肉麵 places and tips 牛肉麵 for ㄋㄖㄇ', async () => {
    const h = newDb();
    const caller = callerFor(h, null);

    const result = await caller.places.search({ q: 'ㄋㄖㄇ' });
    expect(searchOutput.parse(result)).toEqual(result);
    expect(result.bopomofo).toBe(true);
    expect(result.tip).toEqual({ query: 'ㄋㄖㄇ', match: '牛肉麵' });
    expect(result.places.length).toBeGreaterThan(0);
    // The seeded world has no non-牛肉麵 name with this initials run.
    for (const place of result.places) expect(place.name).toContain('牛肉麵');
    expect(result.places[0]?.matchClass).toBe('initials-prefix');
    expect(result.places.some((place) => place.matchClass === 'initials')).toBe(true);
  });

  it('treats 拉面 as 拉麵 and ranks the ramen places', async () => {
    const h = newDb();
    const caller = callerFor(h, null);

    const traditional = await caller.places.search({ q: '拉麵' });
    const simplified = await caller.places.search({ q: '拉面' });
    expect(simplified).toEqual(traditional);
    expect(searchOutput.parse(simplified)).toEqual(simplified);
    expect(simplified.query).toBe('拉麵');
    expect(simplified.places[0]?.name).toBe('拉麵職人');
    expect(simplified.places[0]?.matchClass).toBe('prefix');
    expect(simplified.cuisines[0]).toMatchObject({ category: 'ramen', label: '拉麵' });
  });

  it('searches the signed-in user’s town when no coordinate is given', async () => {
    const h = newDb({ mock: false });
    const ids = createIdFactory(fixedClock(NOW), mulberry32(0x74776f));
    const townId = ids.next();
    insertRow(h.sqlite, 'towns', {
      id: townId,
      slug: 'outlying',
      name: '離島',
      short: '離島',
      district_label: '離島',
      center_lat: 23.5,
      center_lng: 119.5,
      radius_m: 900,
      created_at: NOW,
    });
    insertRow(h.sqlite, 'places', {
      id: ids.next(),
      town_id: townId,
      name: '離島麵店',
      category: 'noodles',
      lat: 23.5,
      lng: 119.5,
      address: null,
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
      hours_checked_at: NOW,
      status: 'active',
      why: null,
      search_name: searchName('離島麵店'),
      search_initials: searchInitials('離島麵店'),
      is_mock: 1,
      updated_at: NOW,
      created_at: NOW,
    });
    const userId = createUserWithProfile(h.sqlite);
    h.sqlite.prepare('UPDATE profiles SET town_id = ? WHERE user_id = ?').run(townId, userId);

    const result = await callerFor(h, userId).places.search({ q: '離島' });
    expect(result.places.map((place) => place.name)).toEqual(['離島麵店']);
    expect(searchOutput.parse(result)).toEqual(result);
  });
});

describe('empty query recent searches', () => {
  it('returns the signed-in user’s newest five and nothing for anonymous callers', async () => {
    const h = newDb({ mock: false });
    const userId = createUserWithProfile(h.sqlite);
    const clock = createFakeClock(NOW);
    const caller = callerFor(h, userId, clock);
    for (const q of ['一', '二', '三', '四', '五', '六']) {
      clock.advance(1_000);
      await caller.places.addRecentSearch({ q });
    }

    const result = await caller.places.search({ q: '' });
    expect(result.recent).toEqual(['六', '五', '四', '三', '二']);
    expect(result.places).toEqual([]);
    expect(searchOutput.parse(result)).toEqual(result);
    expect((await caller.places.search({ q: '   ' })).recent).toEqual([
      '六',
      '五',
      '四',
      '三',
      '二',
    ]);

    const anonymous = await callerFor(h, null).places.search({ q: '' });
    expect(anonymous.recent).toEqual([]);
  });
});

describe('recent searches', () => {
  it('moves a repeated text to the top', async () => {
    const h = newDb({ mock: false });
    const userId = createUserWithProfile(h.sqlite);
    const clock = createFakeClock(NOW);
    const caller = callerFor(h, userId, clock);
    for (const q of ['拉麵', '咖哩', '便當']) {
      clock.advance(1_000);
      await caller.places.addRecentSearch({ q });
    }
    await caller.places.addRecentSearch({ q: '拉麵' });
    expect(await caller.places.recentSearches()).toEqual(['拉麵', '便當', '咖哩']);
    expect(recentRowCount(h, userId)).toBe(3);
  });

  it('keeps only the newest ten and shows the newest five', async () => {
    const h = newDb({ mock: false });
    const userId = createUserWithProfile(h.sqlite);
    const clock = createFakeClock(NOW);
    const caller = callerFor(h, userId, clock);
    for (let index = 1; index <= 11; index += 1) {
      clock.advance(1_000);
      await caller.places.addRecentSearch({ q: `s${index}` });
    }
    expect(recentRowCount(h, userId)).toBe(10);
    expect(await caller.places.recentSearches()).toEqual(['s11', 's10', 's9', 's8', 's7']);
    const all = h.sqlite
      .prepare('SELECT query FROM recent_searches WHERE user_id = ? ORDER BY query')
      .all(userId) as Array<{ query: string }>;
    expect(all.map((row) => row.query)).not.toContain('s1');
  });

  it('clears one text or all, leaving other users untouched', async () => {
    const h = newDb({ mock: false });
    const userId = createUserWithProfile(h.sqlite);
    const otherId = createUserWithProfile(h.sqlite);
    const clock = createFakeClock(NOW);
    const caller = callerFor(h, userId, clock);
    const other = callerFor(h, otherId, clock);
    for (const q of ['a', 'b', 'c']) {
      clock.advance(1_000);
      await caller.places.addRecentSearch({ q });
    }
    await other.places.addRecentSearch({ q: 'x' });

    await caller.places.clearRecentSearch({ q: 'b' });
    expect(await caller.places.recentSearches()).toEqual(['c', 'a']);
    await caller.places.clearRecentSearch({});
    expect(await caller.places.recentSearches()).toEqual([]);
    expect(await other.places.recentSearches()).toEqual(['x']);
    expect(recentRowCount(h, userId)).toBe(0);
  });

  it('rejects anonymous calls with UNAUTHORIZED', async () => {
    const h = newDb({ mock: false });
    const caller = callerFor(h, null);
    await expect(caller.places.recentSearches()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller.places.addRecentSearch({ q: '拉麵' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(caller.places.clearRecentSearch({})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('places.search with applied filters', () => {
  it('narrows place hits to the filters but keeps cuisine suggestions', async () => {
    const h = newDb();
    const caller = callerFor(h, null);

    const unfiltered = await caller.places.search({ q: '拉麵' });
    expect(unfiltered.places.length).toBeGreaterThan(0);
    expect(unfiltered.places.every((place) => place.category === 'ramen')).toBe(true);

    const filtered = await caller.places.search({
      q: '拉麵',
      filters: { cuisines: ['breakfast'] },
    });
    expect(filtered.places).toEqual([]);
    expect(filtered.cuisines[0]).toMatchObject({ category: 'ramen', label: '拉麵' });

    const priced = await caller.places.search({ q: '拉麵', filters: { priceMax: 1 } });
    expect(priced.places).toEqual([]);
  });
});
