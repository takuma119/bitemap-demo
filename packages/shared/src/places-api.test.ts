import { describe, expect, it } from 'vitest';

import { QUICK_FILTER_KEYS, isReservedHandle } from './catalogs';
import { NEARBY_PAGE_SIZE, NEARBY_RADIUS_M } from './constants';
import {
  matchClass,
  nearbyInput,
  nearbyOutput,
  placeFilters,
  placeGetInput,
  placeReportInput,
  placeSummary,
  quickFilterToFilters,
  recentSearchInput,
  searchInput,
  searchOutput,
} from './places-api';
import { deleteAccountInput, handle, lineId, profileUpdateInput } from './schemas';

const PLACE_ID = '01901234-5678-7abc-8def-0123456789ab';

const summary = {
  id: PLACE_ID,
  name: '拉麵職人',
  category: 'ramen',
  lat: 24.9572,
  lng: 121.2404,
  open: true,
  closesAt: '21:30',
  opensNext: null,
  walkMin: 4,
  distanceM: 287.5,
  priceMin: 120,
  priceMax: 220,
  revisit: { rate: 0.42, visitors: 12 },
  rating: 4.3,
  ratingCount: 57,
  topTag: { key: 'no_queue', votes: 4 },
  social: '阿哲 上週來過',
  score: 0.81,
};

describe('placeFilters', () => {
  it('accepts every quick filter', () => {
    for (const key of QUICK_FILTER_KEYS) {
      expect(placeFilters.safeParse(quickFilterToFilters(key)).success, key).toBe(true);
    }
  });

  it('maps each quick filter to its §15.1 filter', () => {
    expect(quickFilterToFilters('late')).toEqual({ late: true });
    expect(quickFilterToFilters('solo')).toEqual({ solo: true });
    expect(quickFilterToFilters('under150')).toEqual({ priceMax: 150 });
    expect(quickFilterToFilters('noQueue')).toEqual({ noQueue: true });
    expect(quickFilterToFilters('near')).toEqual({ walkMaxMin: 3 });
  });

  it('rejects a zero or over-10000 price cap and a walk cap outside 1..60', () => {
    expect(placeFilters.safeParse({ priceMax: 0 }).success).toBe(false);
    expect(placeFilters.safeParse({ priceMax: 1 }).success).toBe(true);
    expect(placeFilters.safeParse({ priceMax: 10_000 }).success).toBe(true);
    expect(placeFilters.safeParse({ priceMax: 10_001 }).success).toBe(false);
    expect(placeFilters.safeParse({ walkMaxMin: 0 }).success).toBe(false);
    expect(placeFilters.safeParse({ walkMaxMin: 60 }).success).toBe(true);
    expect(placeFilters.safeParse({ walkMaxMin: 61 }).success).toBe(false);
  });

  it('accepts crowd tags and rejects unknown or over-six tag lists', () => {
    expect(placeFilters.safeParse({ tags: ['solo_ok', 'socket', 'long_stay'] }).success).toBe(true);
    expect(placeFilters.safeParse({ tags: ['pizza'] }).success).toBe(false);
    expect(
      placeFilters.safeParse({
        tags: ['solo_ok', 'no_queue', 'long_stay', 'socket', 'group_ok', 'student_price'],
      }).success,
    ).toBe(true);
    expect(
      placeFilters.safeParse({
        tags: ['solo_ok', 'no_queue', 'long_stay', 'socket', 'group_ok', 'student_price', 'socket'],
      }).success,
    ).toBe(false);
  });
});

describe('nearbyInput', () => {
  it('defaults the radius, page size and limit', () => {
    const parsed = nearbyInput.parse({ lat: 24.95, lng: 121.24 });
    expect(parsed.radiusM).toBe(NEARBY_RADIUS_M);
    expect(parsed.limit).toBe(NEARBY_PAGE_SIZE);
    expect(parsed.cursor).toBeUndefined();
  });

  it('rejects out-of-range fields', () => {
    expect(nearbyInput.safeParse({ lat: 91, lng: 121.24 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 181 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, radiusM: 99 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, radiusM: 5001 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, limit: 51 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, limit: 0 }).success).toBe(false);
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, limit: 50 }).success).toBe(true);
  });

  it('accepts each sort and rejects an unknown one', () => {
    for (const sort of ['recommended', 'distance', 'revisit', 'price']) {
      expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, sort }).success, sort).toBe(true);
    }
    expect(nearbyInput.safeParse({ lat: 24.95, lng: 121.24, sort: 'rating' }).success).toBe(false);
    expect(nearbyInput.parse({ lat: 24.95, lng: 121.24 }).sort).toBeUndefined();
  });

  it('requires a total on the output', () => {
    expect(nearbyOutput.safeParse({ items: [], nextCursor: null, total: 0 }).success).toBe(true);
    expect(nearbyOutput.safeParse({ items: [], nextCursor: null }).success).toBe(false);
    expect(nearbyOutput.safeParse({ items: [], nextCursor: null, total: -1 }).success).toBe(false);
  });
});

describe('placeSummary', () => {
  it('accepts a full sample', () => {
    expect(placeSummary.parse(summary)).toEqual(summary);
  });

  it('accepts null unknown states', () => {
    expect(
      placeSummary.safeParse({
        ...summary,
        open: null,
        closesAt: null,
        revisit: null,
        rating: null,
        ratingCount: null,
        topTag: null,
        social: null,
        priceMin: null,
        priceMax: null,
      }).success,
    ).toBe(true);
  });
});

describe('placeGetInput', () => {
  it('accepts an id with or without a viewer position', () => {
    expect(placeGetInput.safeParse({ id: PLACE_ID }).success).toBe(true);
    expect(placeGetInput.safeParse({ id: PLACE_ID, lat: 24.95, lng: 121.24 }).success).toBe(true);
    expect(placeGetInput.safeParse({ id: PLACE_ID, lat: 91, lng: 121.24 }).success).toBe(false);
  });
});

describe('searchInput', () => {
  it('accepts 50 characters and rejects 51', () => {
    expect(searchInput.safeParse({ q: '麵'.repeat(50) }).success).toBe(true);
    expect(searchInput.safeParse({ q: '麵'.repeat(51) }).success).toBe(false);
  });

  it('exposes the seven match classes', () => {
    expect(matchClass.options).toHaveLength(7);
  });

  it('accepts applied place filters and rejects invalid ones', () => {
    expect(
      searchInput.safeParse({ q: '拉麵', filters: { cuisines: ['ramen'], tags: ['socket'] } })
        .success,
    ).toBe(true);
    expect(searchInput.safeParse({ q: '拉麵', filters: { priceMax: 0 } }).success).toBe(false);
  });

  it('accepts a full search output sample', () => {
    expect(
      searchOutput.safeParse({
        query: '拉麵',
        bopomofo: false,
        tip: null,
        places: [{ ...summary, matchClass: 'exact' }],
        cuisines: [{ category: 'ramen', label: '拉麵', count: 3 }],
        locations: [
          { kind: 'street', id: 's1', name: '實踐路', lat: 24.95, lng: 121.24, openCount: 5 },
        ],
        recent: ['牛肉麵', '豆花'],
      }).success,
    ).toBe(true);
  });
});

describe('recentSearchInput', () => {
  it('rejects an empty query and a query over 50 characters', () => {
    expect(recentSearchInput.safeParse({ q: '' }).success).toBe(false);
    expect(recentSearchInput.safeParse({ q: '  ' }).success).toBe(false);
    expect(recentSearchInput.safeParse({ q: '麵'.repeat(51) }).success).toBe(false);
    expect(recentSearchInput.safeParse({ q: '拉麵' }).success).toBe(true);
  });
});

describe('placeReportInput', () => {
  it('accepts a known kind and rejects a 201-character note', () => {
    expect(placeReportInput.safeParse({ id: PLACE_ID, kind: 'hours_wrong' }).success).toBe(true);
    expect(
      placeReportInput.safeParse({ id: PLACE_ID, kind: 'other', note: 'x'.repeat(200) }).success,
    ).toBe(true);
    expect(
      placeReportInput.safeParse({ id: PLACE_ID, kind: 'other', note: 'x'.repeat(201) }).success,
    ).toBe(false);
    expect(placeReportInput.safeParse({ id: PLACE_ID, kind: 'nope' }).success).toBe(false);
  });
});

describe('profileUpdateInput', () => {
  it('accepts a full sample and lowercases handle and line ID', () => {
    const parsed = profileUpdateInput.parse({
      displayName: '小晴',
      handle: 'SUNNY.DAY',
      gender: 'female',
      lineId: 'Sunny_Day99',
      phoneSearchable: false,
    });
    expect(parsed.handle).toBe('sunny.day');
    expect(parsed.lineId).toBe('sunny_day99');
  });

  it('accepts null to clear gender and LINE ID', () => {
    expect(profileUpdateInput.safeParse({ gender: null, lineId: null }).success).toBe(true);
  });

  it('rejects reserved handles', () => {
    for (const value of ['admin', 'ADMIN', 'deleted_x', 'deleted', 'settings']) {
      expect(profileUpdateInput.safeParse({ handle: value }).success, value).toBe(false);
    }
  });

  it('rejects handles of 2 and 21 characters', () => {
    expect(handle.safeParse('ab').success).toBe(false);
    expect(handle.safeParse('abc').success).toBe(true);
    expect(handle.safeParse('a'.repeat(20)).success).toBe(true);
    expect(handle.safeParse('a'.repeat(21)).success).toBe(false);
  });

  it('rejects LINE IDs of 3 and 21 characters', () => {
    expect(lineId.safeParse('abc').success).toBe(false);
    expect(lineId.safeParse('abcd').success).toBe(true);
    expect(lineId.safeParse('a'.repeat(20)).success).toBe(true);
    expect(lineId.safeParse('a'.repeat(21)).success).toBe(false);
  });
});

describe('deleteAccountInput', () => {
  it('accepts the traditional 刪除 and rejects the simplified 删除', () => {
    expect(deleteAccountInput.safeParse({ confirm: '刪除' }).success).toBe(true);
    expect(deleteAccountInput.safeParse({ confirm: '删除' }).success).toBe(false);
  });
});

describe('isReservedHandle', () => {
  it('matches exactly after lowercasing and any deleted prefix', () => {
    expect(isReservedHandle('ADMIN')).toBe(true);
    expect(isReservedHandle('administrator')).toBe(true);
    expect(isReservedHandle('deletedabc')).toBe(true);
    expect(isReservedHandle('admins')).toBe(false);
    expect(isReservedHandle('sunny.day')).toBe(false);
  });
});
