import { QUICK_FILTER_KEYS } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  MAP_FILTERS_STORAGE_KEY,
  createMapFilterStore,
  defaultMapFilters,
  toPlaceFilters,
  type FiltersStorage,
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

    const second = createMapFilterStore(storage);
    expect(second.getState()).toEqual({
      openNow: false,
      cuisines: ['noodles', 'ramen'],
      quick: 'late',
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
    expect(store.getState()).toEqual({ openNow: false, cuisines: ['ramen'], quick: null });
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
});
