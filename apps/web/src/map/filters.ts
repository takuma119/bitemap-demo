/**
 * The map tab's shared place filters (chips on map-home and map-half, checked
 * against every list and later `places.forMap`). Session-persisted so they
 * survive a reload but not a new tab, as v5's chips do.
 */
import {
  CROWD_TAG_KEYS,
  CUISINE_KEYS,
  NEARBY_SORT_KEYS,
  PLACE_PRICE_FILTER_MAX,
  PLACE_WALK_FILTER_MAX_MIN,
  QUICK_FILTER_KEYS,
  quickFilterToFilters,
  type CrowdTag,
  type CuisineKey,
  type NearbySortKey,
  type PlaceFilters,
  type QuickFilterKey,
} from '@bitemap/shared';
import { useSyncExternalStore } from 'react';

/** The advanced-filter slice edited transactionally in the 篩選 modal. */
export interface AdvancedMapFilters {
  /** Budget cap on `priceMax`, or null for no cap. */
  priceMax: number | null;
  /** Walk-minutes cap, or null for no cap. */
  walkMaxMin: number | null;
  /** Crowd tags a place must carry, in catalog order. */
  tags: CrowdTag[];
}

export interface MapFilterState {
  /** 營業中 chip; on by default. */
  openNow: boolean;
  /** Selected cuisines, in chip order. */
  cuisines: CuisineKey[];
  /** The one active 現在想吃 quick filter, if any. */
  quick: QuickFilterKey | null;
  /** Budget / walk / crowd-tag filters from the advanced modal. */
  advanced: AdvancedMapFilters;
  /** Nearby-list order; preserved across screens with the other filters. */
  sort: NearbySortKey;
  /** The half sheet's search text; preserved across place details. */
  searchText: string;
  /** Committed free-text search query applied to the map and nearby list. */
  appliedQuery: string;
}

/** What the advanced modal applies in one commit. */
export interface AppliedAdvancedFilters extends AdvancedMapFilters {
  openNow: boolean;
}

export const MAP_FILTERS_STORAGE_KEY = 'bm.mapFilters';

/** Longest search text the store keeps (the search schema's cap). */
export const MAP_SEARCH_TEXT_MAX = 50;

export function defaultAdvancedFilters(): AdvancedMapFilters {
  return { priceMax: null, walkMaxMin: null, tags: [] };
}

export function defaultMapFilters(): MapFilterState {
  return {
    openNow: true,
    cuisines: [],
    quick: null,
    advanced: defaultAdvancedFilters(),
    sort: 'recommended',
    searchText: '',
    appliedQuery: '',
  };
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

function isSortKey(value: unknown): value is NearbySortKey {
  return typeof value === 'string' && (NEARBY_SORT_KEYS as readonly string[]).includes(value);
}

function cappedInt(value: unknown, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : null;
}

/**
 * Parse the advanced slice; a missing or malformed slice (including every
 * pre-advanced stored value) falls back to no caps and no tags.
 */
function parseAdvanced(value: unknown): AdvancedMapFilters {
  if (value === null || typeof value !== 'object') return defaultAdvancedFilters();
  const record = value as Record<string, unknown>;
  const storedTags = Array.isArray(record.tags) ? record.tags : [];
  return {
    priceMax: cappedInt(record.priceMax, PLACE_PRICE_FILTER_MAX),
    walkMaxMin: cappedInt(record.walkMaxMin, PLACE_WALK_FILTER_MAX_MIN),
    tags: CROWD_TAG_KEYS.filter((key) => storedTags.includes(key)),
  };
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
    advanced: parseAdvanced(record.advanced),
    sort: isSortKey(record.sort) ? record.sort : 'recommended',
    searchText:
      typeof record.searchText === 'string' ? record.searchText.slice(0, MAP_SEARCH_TEXT_MAX) : '',
    appliedQuery:
      typeof record.appliedQuery === 'string'
        ? record.appliedQuery.slice(0, MAP_SEARCH_TEXT_MAX)
        : '',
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
  /** Apply the advanced modal's draft (with `openNow`) as one commit. */
  setAdvancedFilters: (next: AppliedAdvancedFilters) => void;
  setSort: (sort: NearbySortKey) => void;
  setSearchText: (text: string) => void;
  setAppliedQuery: (query: string) => void;
  clearSearch: () => void;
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
    setAdvancedFilters: (next) => {
      const advanced: AdvancedMapFilters = {
        priceMax: cappedInt(next.priceMax, PLACE_PRICE_FILTER_MAX),
        walkMaxMin: cappedInt(next.walkMaxMin, PLACE_WALK_FILTER_MAX_MIN),
        tags: CROWD_TAG_KEYS.filter((key) => next.tags.includes(key)),
      };
      commit({ ...state, openNow: next.openNow, advanced });
    },
    setSort: (sort) => {
      if (state.sort !== sort) commit({ ...state, sort });
    },
    setSearchText: (text) => {
      const clamped = text.slice(0, MAP_SEARCH_TEXT_MAX);
      if (state.searchText !== clamped) commit({ ...state, searchText: clamped });
    },
    setAppliedQuery: (query) => {
      const clamped = query.slice(0, MAP_SEARCH_TEXT_MAX);
      if (state.appliedQuery !== clamped) commit({ ...state, appliedQuery: clamped });
    },
    clearSearch: () => {
      if (
        state.searchText !== '' ||
        state.appliedQuery !== '' ||
        state.cuisines.length > 0 ||
        state.quick !== null
      ) {
        commit({ ...state, searchText: '', appliedQuery: '', cuisines: [], quick: null });
      }
    },
    reset: () => {
      commit(defaultMapFilters());
    },
  };
}

/** The app's single filter store, shared by every map screen. */
export const mapFilterStore = createMapFilterStore();

/** The filter fields `toPlaceFilters` reads; the rest is view-only state. */
export type PlaceFilterFields = Pick<MapFilterState, 'openNow' | 'cuisines' | 'quick' | 'advanced'>;

/**
 * The `PlaceFilters` a `places.*` call should receive for a filter state.
 * Quick filters apply first; an explicit advanced budget/walk cap then
 * overrides the quick cap for the same field.
 */
export function toPlaceFilters(state: PlaceFilterFields): PlaceFilters {
  const filters: PlaceFilters = {};
  if (state.openNow) filters.openNow = true;
  if (state.cuisines.length > 0) filters.cuisines = [...state.cuisines];
  if (state.quick !== null) Object.assign(filters, quickFilterToFilters(state.quick));
  if (state.advanced.priceMax !== null) filters.priceMax = state.advanced.priceMax;
  if (state.advanced.walkMaxMin !== null) filters.walkMaxMin = state.advanced.walkMaxMin;
  if (state.advanced.tags.length > 0) filters.tags = [...state.advanced.tags];
  return filters;
}

/**
 * The applied filters as `places.search` receives them. Everything but
 * `openNow` carries over, so closed places stay findable by name (their
 * rows show 休息中） instead of vanishing from search entirely.
 */
export function toSearchPlaceFilters(state: PlaceFilterFields): PlaceFilters {
  const filters = toPlaceFilters(state);
  delete filters.openNow;
  return filters;
}

export function hasActiveMapSearch(
  state: Pick<MapFilterState, 'searchText' | 'appliedQuery' | 'cuisines' | 'quick'>,
): boolean {
  return (
    state.searchText.trim().length > 0 ||
    state.appliedQuery.trim().length > 0 ||
    state.cuisines.length > 0 ||
    state.quick !== null
  );
}

/** How many advanced selections are active (budget, walk, each tag). */
export function activeAdvancedCount(state: PlaceFilterFields): number {
  return (
    Number(state.advanced.priceMax !== null) +
    Number(state.advanced.walkMaxMin !== null) +
    state.advanced.tags.length
  );
}

export interface MapFilters extends MapFilterState {
  setOpenNow: MapFilterStore['setOpenNow'];
  toggleCuisine: MapFilterStore['toggleCuisine'];
  setCuisines: MapFilterStore['setCuisines'];
  setQuick: MapFilterStore['setQuick'];
  setAdvancedFilters: MapFilterStore['setAdvancedFilters'];
  setSort: MapFilterStore['setSort'];
  setSearchText: MapFilterStore['setSearchText'];
  setAppliedQuery: MapFilterStore['setAppliedQuery'];
  clearSearch: MapFilterStore['clearSearch'];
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
    setAdvancedFilters: mapFilterStore.setAdvancedFilters,
    setSort: mapFilterStore.setSort,
    setSearchText: mapFilterStore.setSearchText,
    setAppliedQuery: mapFilterStore.setAppliedQuery,
    clearSearch: mapFilterStore.clearSearch,
    reset: mapFilterStore.reset,
  };
}
