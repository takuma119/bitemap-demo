/**
 * The map tab's shared place filters (chips on map-home and map-half, checked
 * against every list and later `places.forMap`). Session-persisted so they
 * survive a reload but not a new tab, as v5's chips do.
 */
import {
  CUISINE_KEYS,
  QUICK_FILTER_KEYS,
  quickFilterToFilters,
  type CuisineKey,
  type PlaceFilters,
  type QuickFilterKey,
} from '@bitemap/shared';
import { useSyncExternalStore } from 'react';

export interface MapFilterState {
  /** 營業中 chip; on by default. */
  openNow: boolean;
  /** Selected cuisines, in chip order. */
  cuisines: CuisineKey[];
  /** The one active 現在想吃 quick filter, if any. */
  quick: QuickFilterKey | null;
}

export const MAP_FILTERS_STORAGE_KEY = 'bm.mapFilters';

export function defaultMapFilters(): MapFilterState {
  return { openNow: true, cuisines: [], quick: null };
}

/** The storage surface the store needs; tests pass a small fake. */
export interface FiltersStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): FiltersStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isQuickFilter(value: unknown): value is QuickFilterKey {
  return typeof value === 'string' && (QUICK_FILTER_KEYS as readonly string[]).includes(value);
}

/** Parse a stored value; anything unrecognised falls back to the defaults. */
export function parseMapFilters(raw: string | null): MapFilterState {
  if (raw === null) return defaultMapFilters();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaultMapFilters();
  }
  if (parsed === null || typeof parsed !== 'object') return defaultMapFilters();
  const record = parsed as Record<string, unknown>;
  const stored = Array.isArray(record.cuisines) ? record.cuisines : [];
  return {
    openNow: typeof record.openNow === 'boolean' ? record.openNow : true,
    cuisines: CUISINE_KEYS.filter((key) => stored.includes(key)),
    quick: isQuickFilter(record.quick) ? record.quick : null,
  };
}

function readState(storage: FiltersStorage | null): MapFilterState {
  if (storage === null) return defaultMapFilters();
  try {
    return parseMapFilters(storage.getItem(MAP_FILTERS_STORAGE_KEY));
  } catch {
    return defaultMapFilters();
  }
}

function writeState(storage: FiltersStorage | null, state: MapFilterState): void {
  if (storage === null) return;
  try {
    storage.setItem(MAP_FILTERS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or blocked: the in-memory state still works.
  }
}

export interface MapFilterStore {
  getState: () => MapFilterState;
  subscribe: (listener: () => void) => () => void;
  setOpenNow: (on: boolean) => void;
  toggleCuisine: (key: CuisineKey) => void;
  setCuisines: (keys: readonly CuisineKey[]) => void;
  setQuick: (key: QuickFilterKey | null) => void;
  reset: () => void;
}

/** Build an independent store over `storage` (defaults to sessionStorage). */
export function createMapFilterStore(
  storage: FiltersStorage | null = browserStorage(),
): MapFilterStore {
  let state = readState(storage);
  const listeners = new Set<() => void>();

  const commit = (next: MapFilterState): void => {
    state = next;
    writeState(storage, next);
    for (const listener of listeners) listener();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setOpenNow: (on) => {
      if (state.openNow !== on) commit({ ...state, openNow: on });
    },
    toggleCuisine: (key) => {
      const next = new Set(state.cuisines);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      commit({ ...state, cuisines: CUISINE_KEYS.filter((entry) => next.has(entry)) });
    },
    setCuisines: (keys) => {
      const next = new Set(keys);
      commit({ ...state, cuisines: CUISINE_KEYS.filter((entry) => next.has(entry)) });
    },
    setQuick: (key) => {
      if (state.quick !== key) commit({ ...state, quick: key });
    },
    reset: () => {
      commit(defaultMapFilters());
    },
  };
}

/** The app's single filter store, shared by every map screen. */
export const mapFilterStore = createMapFilterStore();

/** The `PlaceFilters` a `places.*` call should receive for a filter state. */
export function toPlaceFilters(state: MapFilterState): PlaceFilters {
  const filters: PlaceFilters = {};
  if (state.openNow) filters.openNow = true;
  if (state.cuisines.length > 0) filters.cuisines = [...state.cuisines];
  if (state.quick !== null) Object.assign(filters, quickFilterToFilters(state.quick));
  return filters;
}

export interface MapFilters extends MapFilterState {
  setOpenNow: MapFilterStore['setOpenNow'];
  toggleCuisine: MapFilterStore['toggleCuisine'];
  setCuisines: MapFilterStore['setCuisines'];
  setQuick: MapFilterStore['setQuick'];
  reset: MapFilterStore['reset'];
}

/** Read the live filter state and its actions. */
export function useMapFilters(): MapFilters {
  const state = useSyncExternalStore(
    mapFilterStore.subscribe,
    mapFilterStore.getState,
    mapFilterStore.getState,
  );
  return {
    ...state,
    setOpenNow: mapFilterStore.setOpenNow,
    toggleCuisine: mapFilterStore.toggleCuisine,
    setCuisines: mapFilterStore.setCuisines,
    setQuick: mapFilterStore.setQuick,
    reset: mapFilterStore.reset,
  };
}
