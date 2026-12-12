/**
 * Shared live place search (WP2.5 logic, extracted for the unified map-half
 * sheet): debounced `places.search`, recent searches, quick filters and the
 * 找不到 link. `MapSearchSheet` mounts `SearchPanel` whole; `MapHalfSheet`
 * drives the same hook and renders `SearchBar` above its scrolling list, so
 * both surfaces search identically.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  QUICK_FILTERS,
  CUISINES,
  type CuisineKey,
  type PlaceSummary,
  type QuickFilterKey,
  type SearchOutput,
} from '@bitemap/shared';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type RefObject,
} from 'react';
import { useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { toSearchPlaceFilters, useMapFilters } from '../../map/filters';
import { useMapEngine } from '../../map/MapContext';
import { useTRPC } from '../../lib/trpc';
import { Coin, Icon, Tile, catVar, type IconName } from '../../ui';

export const SEARCH_DEBOUNCE_MS = 150;

/** Delay a value until it has been stable for `delay` ms; cleans its timer up. */
export function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function cuisineZh(category: string): string {
  return CUISINES.find((cuisine) => cuisine.key === category)?.zh ?? category;
}

function quickZh(key: QuickFilterKey): string {
  return QUICK_FILTERS.find((filter) => filter.key === key)?.zh ?? key;
}

/** v5's price copy: `$120–200`, one value when the range is a point, else null. */
function priceLabel(min: number | null, max: number | null): string | null {
  if (min === null && max === null) return null;
  if (min !== null && max !== null) return min === max ? `$${min}` : `$${min}–${max}`;
  return `$${min ?? max}`;
}

function placeSubtitle(place: PlaceSummary): string {
  const parts = [cuisineZh(place.category)];
  const price = priceLabel(place.priceMin, place.priceMax);
  if (price !== null) parts.push(price);
  parts.push(`步行 ${place.walkMin} 分`);
  if (place.revisit !== null) parts.push(`再訪 ${Math.round(place.revisit.rate * 100)}%`);
  return parts.join(' · ');
}

function QuickIcon({ name }: { name: string }) {
  if (name === 'coin') return <Coin />;
  return <Icon name={name as IconName} className="ic-s" />;
}

export interface UsePlacesSearchOptions {
  /** False under `?parity=1`: no search/recents queries run. */
  enabled?: boolean;
  /** Focus the input (and enter search mode) on mount. */
  autoFocus?: boolean;
}

/**
 * The live-search state both search surfaces share: query text, the debounced
 * `places.search` + recents queries, and the tap handlers (place, cuisine,
 * location, quick filter, 找不到） with their recent-search bookkeeping.
 */
export function usePlacesSearch(options: UsePlacesSearchOptions = {}) {
  const enabled = options.enabled ?? true;
  const navigate = useNavigate();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const mapFilters = useMapFilters();
  const { setQuick, setCuisines, setSearchText, setAppliedQuery } = mapFilters;
  const session = useSession();
  const signedIn = session.ready && session.session !== null;

  // The query text lives in the shared map-filter store, so it survives the
  // trip to a place detail and back; this local state only mirrors it.
  const [text, setTextInternal] = useState(() => mapFilters.searchText);
  const setText = (value: string) => {
    setTextInternal(value);
    setSearchText(value);
  };
  const [focused, setFocused] = useState(false);
  const trimmed = text.trim();
  const debounced = useDebounced(trimmed, SEARCH_DEBOUNCE_MS);
  const inputRef = useRef<HTMLInputElement>(null);
  const autoFocusRef = useRef(options.autoFocus ?? false);

  useEffect(() => {
    if (autoFocusRef.current) {
      inputRef.current?.focus();
      setFocused(true);
    }
  }, []);

  // Away (and no fix) searches are scoped to the town we are looking at, not
  // to a real position far from it.
  const townCentre =
    engine?.town === null || engine?.town === undefined
      ? null
      : { lat: engine.town.centerLat, lng: engine.town.centerLng };
  const origin = engine?.mode === 'away' ? townCentre : (engine?.fix ?? townCentre);
  // Applied map filters (minus the default-on 營業中 chip) narrow the hits;
  // with none applied the search input stays exactly as before.
  const searchFilters = toSearchPlaceFilters(mapFilters);
  const filterSpread = Object.keys(searchFilters).length > 0 ? { filters: searchFilters } : {};
  const searchInput =
    origin === null
      ? { q: debounced, ...filterSpread }
      : { q: debounced, lat: origin.lat, lng: origin.lng, ...filterSpread };

  const search = useQuery({
    ...trpc.places.search.queryOptions(searchInput),
    enabled: enabled && debounced.length > 0,
    retry: false,
  });

  const recents = useQuery({
    ...trpc.places.recentSearches.queryOptions(),
    enabled: enabled && signedIn,
    retry: false,
  });

  const invalidateRecents = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.places.recentSearches.queryKey() });
  };
  const addRecent = useMutation(
    trpc.places.addRecentSearch.mutationOptions({ onSuccess: invalidateRecents }),
  );
  const clearRecent = useMutation(
    trpc.places.clearRecentSearch.mutationOptions({ onSuccess: invalidateRecents }),
  );

  const remember = (value: string) => {
    const q = value.trim();
    if (!signedIn || q.length === 0) return;
    addRecent.mutate({ q });
  };

  const focusInput = () => {
    setFocused(true);
    inputRef.current?.focus();
  };

  const runSearch = (q: string) => {
    setText(q);
    focusInput();
  };

  /** Leave search mode: clear the query, drop focus, show the host list. */
  const cancelSearch = () => {
    setText('');
    setAppliedQuery('');
    setFocused(false);
    inputRef.current?.blur();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (trimmed.length === 0) return;
    remember(trimmed);
    const directCuisine = CUISINES.find((c) => c.zh === trimmed);
    const singleCuisine =
      search.data !== undefined &&
      search.data.cuisines.length === 1 &&
      search.data.places.length === 0
        ? search.data.cuisines[0]
        : undefined;
    const matchedCategory = directCuisine?.key ?? singleCuisine?.category;
    if (matchedCategory !== undefined) {
      setAppliedQuery('');
      setCuisines([matchedCategory]);
      setText(cuisineZh(matchedCategory));
      void navigate('/', { state: { openNearbyHalf: true } });
      return;
    }
    setAppliedQuery(trimmed);
    setText(trimmed);
    void navigate('/', { state: { openNearbyHalf: true } });
  };

  const openPlace = (place: PlaceSummary) => {
    remember(trimmed);
    void navigate(`/map-place?id=${encodeURIComponent(place.id)}`);
  };

  const openCuisine = (category: CuisineKey) => {
    remember(trimmed);
    setAppliedQuery('');
    setCuisines([category]);
    setText(cuisineZh(category));
    void navigate('/', { state: { openNearbyHalf: true } });
  };

  const openLocation = (lat: number, lng: number) => {
    remember(trimmed);
    setText('');
    setAppliedQuery('');
    engine?.flyTo(lat, lng);
    void navigate('/');
  };

  const applyQuickFilter = (key: QuickFilterKey) => {
    setAppliedQuery('');
    setQuick(key);
    setText(quickZh(key));
    void navigate('/', { state: { openNearbyHalf: true } });
  };

  const openNewPlace = () => {
    if (!signedIn) {
      void navigate('/onboard-phone');
      return;
    }
    void navigate(`/place-new?name=${encodeURIComponent(trimmed)}`);
  };

  const clearRecentSearch = (q?: string) => {
    clearRecent.mutate(q === undefined ? {} : { q });
  };

  return {
    text,
    setText,
    trimmed,
    debounced,
    focused,
    setFocused,
    focusInput,
    inputRef,
    signedIn,
    search,
    recents,
    recentList: recents.data ?? [],
    remember,
    runSearch,
    cancelSearch,
    submit,
    openPlace,
    openCuisine,
    openLocation,
    applyQuickFilter,
    openNewPlace,
    clearRecentSearch,
  };
}

export type PlacesSearchState = ReturnType<typeof usePlacesSearch>;

export interface SearchBarProps {
  value: string;
  placeholder: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onFocus?: () => void;
  /** Show the × button (always in the standalone sheet; while focused or
   * typing in the unified half sheet). */
  showCancel: boolean;
  onCancel: () => void;
  cancelLabel?: string;
  style?: CSSProperties;
}

/** v5's `.search` bar with a live input; the × is the cancel/back button. */
export function SearchBar({
  value,
  placeholder,
  inputRef,
  onChange,
  onSubmit,
  onFocus,
  showCancel,
  onCancel,
  cancelLabel = '返回',
  style,
}: SearchBarProps) {
  return (
    <form className="search" style={style} role="search" onSubmit={onSubmit}>
      <Icon name="search" />
      <input
        ref={inputRef}
        className="bm-search-input"
        type="text"
        value={value}
        maxLength={50}
        placeholder={placeholder}
        aria-label="搜尋"
        enterKeyHint="search"
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
      />
      {showCancel ? (
        <button
          type="button"
          className="rb bm-search-back"
          aria-label={cancelLabel}
          onClick={onCancel}
        >
          <Icon name="x" className="ic-s" />
        </button>
      ) : null}
    </form>
  );
}

/** 最近搜尋 + 現在想吃， shown while the query is empty. */
export function SearchRecentsPanel({ state }: { state: PlacesSearchState }) {
  const { signedIn, recentList, recents } = state;
  return (
    <>
      {signedIn ? (
        <>
          <div className="sec-t">
            最近搜尋
            {recentList.length > 0 ? (
              <button type="button" className="link" onClick={() => state.clearRecentSearch()}>
                清除
              </button>
            ) : null}
          </div>
          {recentList.length > 0 ? (
            <div className="chips">
              {recentList.map((q) => (
                <span className="chip sm bm-recent" key={q}>
                  <button type="button" className="bm-recent-q" onClick={() => state.runSearch(q)}>
                    {q}
                  </button>
                  <button
                    type="button"
                    className="bm-recent-x"
                    aria-label={`刪除${q}`}
                    onClick={() => state.clearRecentSearch(q)}
                  >
                    <Icon name="x" className="ic-s" />
                  </button>
                </span>
              ))}
            </div>
          ) : recents.isPending ? null : (
            <p className="muted bm-sec-empty">還沒有搜尋</p>
          )}
        </>
      ) : null}

      <div className="sec-t">現在想吃</div>
      <div className="chips">
        {QUICK_FILTERS.map((filter) => (
          <button
            key={filter.key}
            type="button"
            className="chip sm"
            onClick={() => state.applyQuickFilter(filter.key)}
          >
            <QuickIcon name={filter.icon} />
            {filter.zh}
          </button>
        ))}
      </div>
    </>
  );
}

/** Live results while typing; the recents/quick panel while the query is empty. */
export function SearchResultsPanel({ state }: { state: PlacesSearchState }) {
  const { trimmed, search } = state;
  if (trimmed.length === 0) {
    return <SearchRecentsPanel state={state} />;
  }
  if (search.isPending) {
    return <p className="muted bm-search-state">搜尋中…</p>;
  }
  if (search.isError) {
    return (
      <p className="muted bm-search-state">
        搜尋失敗
        <button type="button" className="link" onClick={() => void search.refetch()}>
          重試
        </button>
      </p>
    );
  }
  if (search.data === undefined) {
    return null;
  }
  return (
    <SearchSections
      data={search.data}
      query={trimmed}
      onPlace={state.openPlace}
      onCuisine={state.openCuisine}
      onLocation={state.openLocation}
      onNewPlace={state.openNewPlace}
    />
  );
}

export interface SearchPanelProps {
  placeholder?: string;
  autoFocus?: boolean;
}

/** The standalone search sheet body: search bar plus results/recents below. */
export function SearchPanel({ placeholder = '想吃什麼？', autoFocus = true }: SearchPanelProps) {
  const navigate = useNavigate();
  const state = usePlacesSearch({ autoFocus });
  return (
    <>
      <SearchBar
        value={state.text}
        placeholder={placeholder}
        inputRef={state.inputRef}
        onChange={state.setText}
        onSubmit={state.submit}
        onFocus={state.focusInput}
        showCancel
        onCancel={() => {
          state.cancelSearch();
          void navigate('/');
        }}
        style={{ flex: 'none' }}
      />
      <SearchResultsPanel state={state} />
    </>
  );
}

interface SearchSectionsProps {
  data: SearchOutput;
  query: string;
  onPlace: (place: PlaceSummary) => void;
  onCuisine: (category: CuisineKey) => void;
  onLocation: (lat: number, lng: number) => void;
  onNewPlace: () => void;
}

export function SearchSections({
  data,
  query,
  onPlace,
  onCuisine,
  onLocation,
  onNewPlace,
}: SearchSectionsProps) {
  const empty =
    data.places.length === 0 && data.cuisines.length === 0 && data.locations.length === 0;
  return (
    <>
      {data.places.length > 0 ? (
        <>
          <div className="sec-l">店家</div>
          <div className="rows flat">
            {data.places.map((place, index) => (
              <button
                key={place.id}
                type="button"
                className={index === 0 ? 'row best' : 'row'}
                style={{ '--cat': catVar(place.category) } as CSSProperties}
                onClick={() => onPlace(place)}
              >
                <Tile cuisine={place.category} />
                <span className="tx">
                  <b>{place.name}</b>
                  <small>{placeSubtitle(place)}</small>
                </span>
                <Icon name="chev" className="faint" />
              </button>
            ))}
          </div>
        </>
      ) : null}

      {data.tip !== null ? (
        <div className="tip">
          <Icon name="search" className="ic-s" />
          注音也找得到：{data.tip.query} → {data.tip.match}
        </div>
      ) : null}

      {data.cuisines.length > 0 ? (
        <>
          <div className="sec-l">料理</div>
          <div className="rows flat">
            {data.cuisines.map((item) => (
              <button
                key={item.category}
                type="button"
                className="row"
                onClick={() => onCuisine(item.category)}
              >
                <Tile cuisine={item.category} iconSize={30} />
                <span className="tx">
                  <b>{item.label}</b>
                  <small>附近 {item.count} 家</small>
                </span>
                <Icon name="chev" className="faint" />
              </button>
            ))}
          </div>
        </>
      ) : null}

      {data.locations.length > 0 ? (
        <>
          <div className="sec-l">地點</div>
          <div className="rows flat">
            {data.locations.map((location) => (
              <button
                key={location.id}
                type="button"
                className="row"
                onClick={() => onLocation(location.lat, location.lng)}
              >
                <span className="tile" style={{ color: 'var(--c-coral-hi)' }}>
                  <Icon name="pin" />
                </span>
                <span className="tx">
                  <b>{location.name}</b>
                  <small>附近 {location.openCount} 家營業中</small>
                </span>
                <Icon name="chev" className="faint" />
              </button>
            ))}
          </div>
        </>
      ) : null}

      {empty ? (
        <div className="rows flat">
          <button type="button" className="row" onClick={onNewPlace}>
            <Tile cuisine="ramen" iconSize={26} />
            <span className="tx">
              <b>找不到？新增這家店</b>
              <small>用「{query}」新增</small>
            </span>
            <Icon name="chev" className="faint" />
          </button>
        </div>
      ) : null}
    </>
  );
}
