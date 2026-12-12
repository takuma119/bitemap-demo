import { QUICK_FILTER_KEYS } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  MAP_FILTERS_STORAGE_KEY,
  activeAdvancedCount,
  createMapFilterStore,
  defaultAdvancedFilters,
  defaultMapFilters,
  hasActiveMapSearch,
  parseMapFilters,
  toPlaceFilters,
  toSearchPlaceFilters,
  type AdvancedMapFilters,
  type FiltersStorage,
  type MapFilterState,
} from './filters';

function fakeStorage(initial?: string): FiltersStorage & { value: string | null } {
  const store = {
    value: initial ?? null,
    getItem(key: string) {
      return key === MAP_FILTERS_STORAGE_KEY ? store.value : null;
    },
    setItem(key: string, value: string) {
      if (key === MAP_FILTERS_STORAGE_KEY) store.value = value;
    },
  };
  return store;
}

describe('map filter store', () => {
  it('round-trips through storage into a fresh store instance', () => {
    const storage = fakeStorage();
    const first = createMapFilterStore(storage);
    first.setOpenNow(false);
    first.toggleCuisine('ramen');
    first.toggleCuisine('noodles');
    first.setQuick('late');
    first.setAdvancedFilters({
      openNow: false,
      priceMax: 250,
      walkMaxMin: 10,
      tags: ['socket', 'long_stay'],
    });
    first.setSort('distance');
    first.setSearchText('牛肉麵');

    const second = createMapFilterStore(storage);
    expect(second.getState()).toEqual({
      openNow: false,
      cuisines: ['noodles', 'ramen'],
      quick: 'late',
      advanced: { priceMax: 250, walkMaxMin: 10, tags: ['long_stay', 'socket'] },
      sort: 'distance',
      searchText: '牛肉麵',
      appliedQuery: '',
    });
  });

  it('restores the original state when a cuisine is toggled twice', () => {
    const store = createMapFilterStore(fakeStorage());
    const before = store.getState();
    store.toggleCuisine('dessert');
    expect(store.getState().cuisines).toEqual(['dessert']);
    store.toggleCuisine('dessert');
    expect(store.getState()).toEqual(before);
  });

  it('falls back to the defaults for invalid JSON', () => {
    for (const raw of ['{not json', 'null', '42', '"x"']) {
      const store = createMapFilterStore(fakeStorage(raw));
      expect(store.getState(), raw).toEqual(defaultMapFilters());
    }
  });

  it('drops unknown cuisines and quick filters from stored state', () => {
    const store = createMapFilterStore(
      fakeStorage(JSON.stringify({ openNow: false, cuisines: ['pizza', 'ramen'], quick: 'fast' })),
    );
    expect(store.getState()).toEqual({
      openNow: false,
      cuisines: ['ramen'],
      quick: null,
      advanced: defaultAdvancedFilters(),
      sort: 'recommended',
      searchText: '',
      appliedQuery: '',
    });
  });

  it('parses pre-advanced stored values with the new fields defaulted', () => {
    expect(
      parseMapFilters(JSON.stringify({ openNow: false, cuisines: ['ramen'], quick: 'late' })),
    ).toEqual({
      openNow: false,
      cuisines: ['ramen'],
      quick: 'late',
      advanced: defaultAdvancedFilters(),
      sort: 'recommended',
      searchText: '',
      appliedQuery: '',
    });
  });

  it('drops malformed advanced values, unknown tags and sorts', () => {
    const parsed = parseMapFilters(
      JSON.stringify({
        advanced: { priceMax: 0, walkMaxMin: 99, tags: ['pizza', 'socket', 'socket'] },
        sort: 'rating',
        searchText: 42,
      }),
    );
    expect(parsed.advanced).toEqual({ priceMax: null, walkMaxMin: null, tags: ['socket'] });
    expect(parsed.sort).toBe('recommended');
    expect(parsed.searchText).toBe('');
  });

  it('clamps stored search text to the schema length', () => {
    const parsed = parseMapFilters(JSON.stringify({ searchText: '麵'.repeat(80) }));
    expect(parsed.searchText).toHaveLength(50);
  });

  it('applies advanced filters (with openNow) as one commit', () => {
    const store = createMapFilterStore(fakeStorage());
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.setAdvancedFilters({
      openNow: false,
      priceMax: 400,
      walkMaxMin: null,
      tags: ['student_price'],
    });
    expect(calls).toBe(1);
    expect(store.getState().openNow).toBe(false);
    expect(store.getState().advanced).toEqual({
      priceMax: 400,
      walkMaxMin: null,
      tags: ['student_price'],
    });
    unsubscribe();
  });

  it('defaults to open-now on, no caps or tags, recommended sort and empty search text', () => {
    expect(defaultAdvancedFilters()).toEqual({ priceMax: null, walkMaxMin: null, tags: [] });
    expect(defaultMapFilters()).toEqual({
      openNow: true,
      cuisines: [],
      quick: null,
      advanced: { priceMax: null, walkMaxMin: null, tags: [] },
      sort: 'recommended',
      searchText: '',
      appliedQuery: '',
    });
  });

  it('commits advanced filters atomically, in catalog order, dropping out-of-range caps', () => {
    const store = createMapFilterStore(fakeStorage());
    const seen: unknown[] = [];
    const unsubscribe = store.subscribe(() => {
      seen.push({ ...store.getState() });
    });
    store.setAdvancedFilters({
      openNow: false,
      priceMax: 20_000,
      walkMaxMin: 0,
      tags: ['group_ok', 'student_price', 'solo_ok'],
    });
    // One notification, and the only snapshot a subscriber sees already has
    // every field applied (no intermediate openNow-only state).
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ openNow: false });
    expect(store.getState().advanced).toEqual({
      priceMax: null,
      walkMaxMin: null,
      tags: ['solo_ok', 'group_ok', 'student_price'],
    });
    store.setAdvancedFilters({
      openNow: true,
      priceMax: 300,
      walkMaxMin: 15,
      tags: ['socket', 'long_stay'],
    });
    expect(seen).toHaveLength(2);
    expect(store.getState()).toMatchObject({
      openNow: true,
      advanced: { priceMax: 300, walkMaxMin: 15, tags: ['long_stay', 'socket'] },
    });
    unsubscribe();
  });

  it('round-trips sort and search text through storage, clamping text at 50 chars', () => {
    const storage = fakeStorage();
    const first = createMapFilterStore(storage);
    first.setSort('price');
    first.setSearchText('麵'.repeat(80));
    expect(first.getState().sort).toBe('price');
    expect(first.getState().searchText).toHaveLength(50);
    expect(first.getState().searchText).toBe('麵'.repeat(50));

    const second = createMapFilterStore(storage);
    expect(second.getState().sort).toBe('price');
    expect(second.getState().searchText).toBe('麵'.repeat(50));

    second.setSearchText('麵'.repeat(50));
    expect(second.getState().searchText).toHaveLength(50);
    second.setSearchText('');
    expect(second.getState().searchText).toBe('');
    second.setSort('recommended');
    expect(createMapFilterStore(storage).getState().sort).toBe('recommended');
  });

  it('defaults each new field independently when stored JSON lacks it', () => {
    const advanced = { priceMax: 200, walkMaxMin: 10, tags: ['socket'] };
    // Lacks `advanced` only.
    expect(
      parseMapFilters(
        JSON.stringify({
          openNow: false,
          cuisines: ['ramen'],
          quick: 'late',
          sort: 'distance',
          searchText: '牛',
        }),
      ),
    ).toEqual({
      openNow: false,
      cuisines: ['ramen'],
      quick: 'late',
      advanced: defaultAdvancedFilters(),
      sort: 'distance',
      searchText: '牛',
      appliedQuery: '',
    });
    // Lacks `sort` only.
    expect(parseMapFilters(JSON.stringify({ advanced, searchText: '牛' })).sort).toBe(
      'recommended',
    );
    expect(parseMapFilters(JSON.stringify({ advanced, searchText: '牛' })).advanced).toEqual(
      advanced,
    );
    // Lacks `searchText` only.
    const noText = parseMapFilters(JSON.stringify({ advanced, sort: 'revisit' }));
    expect(noText.searchText).toBe('');
    expect(noText.sort).toBe('revisit');
    expect(noText.advanced).toEqual(advanced);
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const store = createMapFilterStore(fakeStorage());
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.setOpenNow(false);
    expect(calls).toBe(1);
    unsubscribe();
    store.setOpenNow(true);
    expect(calls).toBe(1);
  });

  it('parses appliedQuery from stored state, clamping it to 50 chars', () => {
    expect(parseMapFilters(JSON.stringify({ appliedQuery: '牛肉麵' })).appliedQuery).toBe('牛肉麵');
    expect(parseMapFilters(JSON.stringify({ appliedQuery: '麵'.repeat(80) })).appliedQuery).toBe(
      '麵'.repeat(50),
    );
    expect(
      parseMapFilters(JSON.stringify({ appliedQuery: '麵'.repeat(80) })).appliedQuery,
    ).toHaveLength(50);
    expect(
      parseMapFilters(JSON.stringify({ appliedQuery: '麵'.repeat(50) })).appliedQuery,
    ).toHaveLength(50);
    expect(
      parseMapFilters(JSON.stringify({ appliedQuery: '麵'.repeat(51) })).appliedQuery,
    ).toHaveLength(50);
  });

  it('falls back to an empty appliedQuery when missing or invalid', () => {
    // Existing stored payloads without appliedQuery.
    expect(parseMapFilters(JSON.stringify({ searchText: '牛' })).appliedQuery).toBe('');
    expect(parseMapFilters(JSON.stringify({})).appliedQuery).toBe('');
    expect(parseMapFilters(null).appliedQuery).toBe('');
    for (const appliedQuery of [42, null, true, ['牛'], { text: '牛' }]) {
      expect(
        parseMapFilters(JSON.stringify({ appliedQuery })).appliedQuery,
        JSON.stringify(appliedQuery),
      ).toBe('');
    }
    // Other fields still parse alongside an invalid appliedQuery.
    const parsed = parseMapFilters(JSON.stringify({ appliedQuery: 42, searchText: '牛' }));
    expect(parsed.searchText).toBe('牛');
    expect(parsed.appliedQuery).toBe('');
  });

  it('persists setAppliedQuery to storage, clamping to 50 chars', () => {
    const storage = fakeStorage();
    const first = createMapFilterStore(storage);
    first.setAppliedQuery('牛肉麵');
    expect(first.getState().appliedQuery).toBe('牛肉麵');
    expect(createMapFilterStore(storage).getState().appliedQuery).toBe('牛肉麵');

    first.setAppliedQuery('麵'.repeat(80));
    expect(first.getState().appliedQuery).toBe('麵'.repeat(50));
    expect(first.getState().appliedQuery).toHaveLength(50);
    expect(createMapFilterStore(storage).getState().appliedQuery).toBe('麵'.repeat(50));

    // Re-setting the same (clamped) value does not notify again.
    let calls = 0;
    const unsubscribe = first.subscribe(() => {
      calls += 1;
    });
    first.setAppliedQuery('麵'.repeat(80));
    expect(calls).toBe(0);
    first.setAppliedQuery('');
    expect(calls).toBe(1);
    expect(first.getState().appliedQuery).toBe('');
    expect(createMapFilterStore(storage).getState().appliedQuery).toBe('');
    unsubscribe();
  });

  it('clearSearch clears search fields while preserving openNow, advanced and sort', () => {
    const storage = fakeStorage();
    const store = createMapFilterStore(storage);
    store.setOpenNow(false);
    store.setAdvancedFilters({
      openNow: false,
      priceMax: 250,
      walkMaxMin: 10,
      tags: ['socket'],
    });
    store.setSort('distance');
    store.setSearchText('牛');
    store.setAppliedQuery('牛肉麵');
    store.setCuisines(['ramen']);
    store.setQuick('late');
    expect(store.getState()).toEqual({
      openNow: false,
      cuisines: ['ramen'],
      quick: 'late',
      advanced: { priceMax: 250, walkMaxMin: 10, tags: ['socket'] },
      sort: 'distance',
      searchText: '牛',
      appliedQuery: '牛肉麵',
    });

    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.clearSearch();
    expect(calls).toBe(1);
    expect(store.getState()).toEqual({
      openNow: false,
      cuisines: [],
      quick: null,
      advanced: { priceMax: 250, walkMaxMin: 10, tags: ['socket'] },
      sort: 'distance',
      searchText: '',
      appliedQuery: '',
    });
    // The cleared state is persisted too.
    expect(createMapFilterStore(storage).getState()).toEqual(store.getState());
    unsubscribe();
  });

  it('clearSearch is a no-op when there is nothing to clear', () => {
    const store = createMapFilterStore(fakeStorage());
    store.setOpenNow(false);
    store.setSort('price');
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.clearSearch();
    expect(calls).toBe(0);
    expect(store.getState().openNow).toBe(false);
    expect(store.getState().sort).toBe('price');
    unsubscribe();
  });

  it('clearSearch clears when only one search field is set', () => {
    const setters: Array<(store: ReturnType<typeof createMapFilterStore>) => void> = [
      (store) => store.setSearchText('牛'),
      (store) => store.setAppliedQuery('牛'),
      (store) => store.setCuisines(['ramen']),
      (store) => store.setQuick('late'),
    ];
    for (const set of setters) {
      const store = createMapFilterStore(fakeStorage());
      set(store);
      store.clearSearch();
      expect(store.getState()).toEqual(defaultMapFilters());
    }
  });
});

describe('hasActiveMapSearch', () => {
  const empty: Pick<MapFilterState, 'searchText' | 'appliedQuery' | 'cuisines' | 'quick'> = {
    searchText: '',
    appliedQuery: '',
    cuisines: [],
    quick: null,
  };

  it('is false when no search field is active', () => {
    expect(hasActiveMapSearch(empty)).toBe(false);
    expect(hasActiveMapSearch({ ...empty, cuisines: [] })).toBe(false);
  });

  it('is false for whitespace-only search text and applied query', () => {
    expect(hasActiveMapSearch({ ...empty, searchText: '   ' })).toBe(false);
    expect(hasActiveMapSearch({ ...empty, appliedQuery: '  ' })).toBe(false);
    expect(hasActiveMapSearch({ ...empty, searchText: ' ', appliedQuery: '\t\n' })).toBe(false);
  });

  it('is true when searchText alone is non-empty', () => {
    expect(hasActiveMapSearch({ ...empty, searchText: '牛' })).toBe(true);
    expect(hasActiveMapSearch({ ...empty, searchText: ' 牛 ' })).toBe(true);
  });

  it('is true when appliedQuery alone is non-empty', () => {
    expect(hasActiveMapSearch({ ...empty, appliedQuery: '牛肉麵' })).toBe(true);
    expect(hasActiveMapSearch({ ...empty, appliedQuery: ' 牛 ' })).toBe(true);
  });

  it('is true when cuisines alone are selected', () => {
    expect(hasActiveMapSearch({ ...empty, cuisines: ['ramen'] })).toBe(true);
  });

  it('is true when quick alone is set', () => {
    for (const quick of QUICK_FILTER_KEYS) {
      expect(hasActiveMapSearch({ ...empty, quick }), quick).toBe(true);
    }
  });

  it('is true for every combination with at least one active field', () => {
    const cases: Array<Pick<MapFilterState, 'searchText' | 'appliedQuery' | 'cuisines' | 'quick'>> =
      [
        { ...empty, searchText: '牛', appliedQuery: '牛肉麵' },
        { ...empty, searchText: '牛', cuisines: ['ramen'] },
        { ...empty, searchText: '牛', quick: 'late' },
        { ...empty, appliedQuery: '牛', cuisines: ['ramen'] },
        { ...empty, appliedQuery: '牛', quick: 'late' },
        { ...empty, cuisines: ['ramen'], quick: 'late' },
        {
          searchText: '牛',
          appliedQuery: '牛肉麵',
          cuisines: ['ramen'],
          quick: 'late',
        },
      ];
    for (const state of cases) {
      expect(hasActiveMapSearch(state), JSON.stringify(state)).toBe(true);
    }
    // Whitespace in one field does not mask a real value in another.
    expect(hasActiveMapSearch({ ...empty, searchText: ' ', appliedQuery: '牛' })).toBe(true);
    expect(hasActiveMapSearch({ ...empty, searchText: '牛', appliedQuery: ' ' })).toBe(true);
  });
});

describe('toPlaceFilters', () => {
  it('sends openNow only while the chip is on', () => {
    expect(toPlaceFilters(defaultMapFilters())).toEqual({ openNow: true });
    expect(toPlaceFilters({ ...defaultMapFilters(), openNow: false })).toEqual({});
  });

  it('sends cuisines only when some are picked', () => {
    expect(toPlaceFilters({ ...defaultMapFilters(), cuisines: ['ramen'] })).toEqual({
      openNow: true,
      cuisines: ['ramen'],
    });
  });

  it('maps every quick filter onto its §15.1 filter', () => {
    for (const key of QUICK_FILTER_KEYS) {
      expect(toPlaceFilters({ ...defaultMapFilters(), quick: key }), key).toMatchObject(
        key === 'late'
          ? { late: true }
          : key === 'solo'
            ? { solo: true }
            : key === 'under150'
              ? { priceMax: 150 }
              : key === 'noQueue'
                ? { noQueue: true }
                : { walkMaxMin: 3 },
      );
    }
  });

  it('sends advanced budget, walk and tags, overriding quick caps', () => {
    expect(
      toPlaceFilters({
        ...defaultMapFilters(),
        quick: 'under150',
        advanced: { priceMax: 400, walkMaxMin: 15, tags: ['socket'] },
      }),
    ).toEqual({ openNow: true, priceMax: 400, walkMaxMin: 15, tags: ['socket'] });
    // The walk quick cap (`near` = 3 分） is likewise overridden by an
    // explicit advanced walk cap; with no advanced cap it stands.
    expect(toPlaceFilters({ ...defaultMapFilters(), quick: 'near' })).toMatchObject({
      walkMaxMin: 3,
    });
    expect(
      toPlaceFilters({
        ...defaultMapFilters(),
        quick: 'near',
        advanced: { priceMax: null, walkMaxMin: 5, tags: [] },
      }),
    ).toEqual({ openNow: true, walkMaxMin: 5 });
    // Advanced-only fields ride along without a quick filter, and the
    // returned arrays are copies, not the state's own arrays.
    const state: MapFilterState = {
      ...defaultMapFilters(),
      cuisines: ['ramen'],
      advanced: { priceMax: 100, walkMaxMin: 10, tags: ['socket'] },
    };
    const filters = toPlaceFilters(state);
    expect(filters).toEqual({
      openNow: true,
      cuisines: ['ramen'],
      priceMax: 100,
      walkMaxMin: 10,
      tags: ['socket'],
    });
    expect(filters.tags).not.toBe(state.advanced.tags);
    expect(filters.cuisines).not.toBe(state.cuisines);
  });

  it('keeps search filters minus the openNow chip', () => {
    expect(
      toSearchPlaceFilters({
        ...defaultMapFilters(),
        cuisines: ['ramen'],
        advanced: { priceMax: 250, walkMaxMin: 10, tags: ['long_stay'] },
      }),
    ).toEqual({ cuisines: ['ramen'], priceMax: 250, walkMaxMin: 10, tags: ['long_stay'] });
    expect(
      toSearchPlaceFilters({
        ...defaultMapFilters(),
        openNow: true,
        advanced: { priceMax: 250, walkMaxMin: 10, tags: ['long_stay'] },
      }),
    ).not.toHaveProperty('openNow');
    expect(toSearchPlaceFilters(defaultMapFilters())).toEqual({});
    expect(toSearchPlaceFilters({ ...defaultMapFilters(), openNow: false })).toEqual({});
  });

  it('counts active advanced selections', () => {
    const cases: Array<[AdvancedMapFilters, number]> = [
      [{ priceMax: null, walkMaxMin: null, tags: [] }, 0],
      [{ priceMax: 150, walkMaxMin: null, tags: [] }, 1],
      [{ priceMax: null, walkMaxMin: 10, tags: [] }, 1],
      [{ priceMax: null, walkMaxMin: null, tags: ['socket'] }, 1],
      [{ priceMax: 150, walkMaxMin: 10, tags: [] }, 2],
      [{ priceMax: 150, walkMaxMin: null, tags: ['socket'] }, 2],
      [{ priceMax: null, walkMaxMin: 10, tags: ['socket', 'long_stay', 'solo_ok'] }, 4],
      [{ priceMax: 150, walkMaxMin: 10, tags: ['socket', 'group_ok'] }, 4],
    ];
    for (const [advanced, expected] of cases) {
      expect(
        activeAdvancedCount({ ...defaultMapFilters(), advanced }),
        JSON.stringify(advanced),
      ).toBe(expected);
    }
    expect(activeAdvancedCount(defaultMapFilters())).toBe(0);
  });
});
