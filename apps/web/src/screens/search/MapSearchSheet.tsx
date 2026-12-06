/** 搜尋 (WP2.5): live sections, recent searches and quick filters. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  QUICK_FILTERS,
  CUISINES,
  type CuisineKey,
  type PlaceSummary,
  type SearchOutput,
} from '@bitemap/shared';
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useMapFilters } from '../../map/filters';
import { useMapEngine } from '../../map/MapContext';
import { useTRPC } from '../../lib/trpc';
import { Coin, Icon, Sheet, Tile, catVar, type IconName } from '../../ui';

const SEARCH_DEBOUNCE_MS = 150;

/** Delay a value until it has been stable for `delay` ms; cleans its timer up. */
function useDebounced<T>(value: T, delay: number): T {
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

export function MapSearchSheet() {
  const navigate = useNavigate();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const engine = useMapEngine();
  const { setQuick, setCuisines } = useMapFilters();
  const session = useSession();
  const signedIn = session.ready && session.session !== null;

  const [text, setText] = useState('');
  const trimmed = text.trim();
  const debounced = useDebounced(trimmed, SEARCH_DEBOUNCE_MS);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Away (and no fix) searches are scoped to the town we are looking at, not
  // to a real position far from it.
  const townCentre =
    engine?.town === null || engine?.town === undefined
      ? null
      : { lat: engine.town.centerLat, lng: engine.town.centerLng };
  const origin = engine?.mode === 'away' ? townCentre : (engine?.fix ?? townCentre);
  const searchInput =
    origin === null ? { q: debounced } : { q: debounced, lat: origin.lat, lng: origin.lng };

  const search = useQuery({
    ...trpc.places.search.queryOptions(searchInput),
    enabled: debounced.length > 0,
    retry: false,
  });

  const recents = useQuery({
    ...trpc.places.recentSearches.queryOptions(),
    enabled: signedIn,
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

  const runSearch = (q: string) => {
    setText(q);
    inputRef.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    remember(trimmed);
  };

  const openPlace = (place: PlaceSummary) => {
    remember(trimmed);
    void navigate(`/map-place?id=${encodeURIComponent(place.id)}`);
  };

  const openCuisine = (category: CuisineKey) => {
    remember(trimmed);
    setCuisines([category]);
    void navigate('/');
  };

  const openLocation = (lat: number, lng: number) => {
    remember(trimmed);
    engine?.flyTo(lat, lng);
    void navigate('/');
  };

  const recentList = recents.data ?? [];

  return (
    <Sheet srch>
      <form className="search" style={{ flex: 'none' }} role="search" onSubmit={submit}>
        <Icon name="search" />
        <input
          ref={inputRef}
          className="bm-search-input"
          type="text"
          value={text}
          maxLength={50}
          placeholder="想吃什麼？"
          aria-label="搜尋"
          enterKeyHint="search"
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
        />
        <button
          type="button"
          className="rb bm-search-back"
          aria-label="返回"
          onClick={() => {
            void navigate('/');
          }}
        >
          <Icon name="x" className="ic-s" />
        </button>
      </form>

      {trimmed.length === 0 ? (
        <>
          {signedIn ? (
            <>
              <div className="sec-t">
                最近搜尋
                {recentList.length > 0 ? (
                  <button type="button" className="link" onClick={() => clearRecent.mutate({})}>
                    清除
                  </button>
                ) : null}
              </div>
              {recentList.length > 0 ? (
                <div className="chips">
                  {recentList.map((q) => (
                    <span className="chip sm bm-recent" key={q}>
                      <button type="button" className="bm-recent-q" onClick={() => runSearch(q)}>
                        {q}
                      </button>
                      <button
                        type="button"
                        className="bm-recent-x"
                        aria-label={`刪除${q}`}
                        onClick={() => clearRecent.mutate({ q })}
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
                onClick={() => {
                  setQuick(filter.key);
                  void navigate('/');
                }}
              >
                <QuickIcon name={filter.icon} />
                {filter.zh}
              </button>
            ))}
          </div>
        </>
      ) : search.isPending ? (
        <p className="muted bm-search-state">搜尋中…</p>
      ) : search.isError ? (
        <p className="muted bm-search-state">
          搜尋失敗
          <button type="button" className="link" onClick={() => void search.refetch()}>
            重試
          </button>
        </p>
      ) : search.data !== undefined ? (
        <SearchSections
          data={search.data}
          query={trimmed}
          onPlace={openPlace}
          onCuisine={openCuisine}
          onLocation={openLocation}
          onNewPlace={() => {
            if (!signedIn) {
              void navigate('/onboard-phone');
              return;
            }
            void navigate(`/place-new?name=${encodeURIComponent(trimmed)}`);
          }}
        />
      ) : null}
    </Sheet>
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

function SearchSections({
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
