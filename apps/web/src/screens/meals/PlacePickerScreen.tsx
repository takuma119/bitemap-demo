/**
 * 選一家店 (app-only, `screens.md` §7): a `map-search`-style list over
 * `places.search`. Picking one writes it into the 發起約飯 draft as a fixed
 * place and returns to the form.
 */
import { CUISINES } from '@bitemap/shared';
import type { CuisineKey, PlaceSummary } from '@bitemap/shared';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import { useMapEngine } from '../../map/MapContext';
import { Button, Chip, Icon, Page, Tile, Tip } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { readMealDraft, writeMealDraft } from './mealDraft';
import { defaultMealSelection } from './mealNewModel';

const SEARCH_DEBOUNCE_MS = 150;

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

function subtitle(place: PlaceSummary): string {
  const parts = [cuisineZh(place.category)];
  if (place.priceMin !== null || place.priceMax !== null) {
    parts.push(
      place.priceMin !== null && place.priceMax !== null && place.priceMin !== place.priceMax
        ? `$${place.priceMin}–${place.priceMax}`
        : `$${place.priceMin ?? place.priceMax}`,
    );
  }
  parts.push(`步行 ${place.walkMin} 分`);
  return parts.join(' · ');
}

export function PlacePickerScreen(): ReactNode {
  const trpc = useTRPC();
  const engine = useMapEngine();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo');
  const purpose = params.get('purpose');
  const mealId = params.get('meal');
  const pickerMode =
    params.get('mode') === 'fixed' ||
    (params.get('mode') === null && readMealDraft()?.mode === 'fixed')
      ? 'fixed'
      : 'swipe';
  const back = useBack(mealId === null ? '/meal-new' : `/meal?id=${encodeURIComponent(mealId)}`);
  const [error, setError] = useState<string | null>(null);
  const addCandidate = useMutation(trpc.meals.addOption.mutationOptions());
  const [now] = useState(() => Date.now());
  const [text, setText] = useState(() => readMealDraft()?.searchState.query ?? '');
  const [category, setCategory] = useState<CuisineKey | null>(
    () => (readMealDraft()?.searchState.cuisine as CuisineKey | null | undefined) ?? null,
  );
  const [budgetMax, setBudgetMax] = useState<number | null>(
    () => readMealDraft()?.searchState.budgetMax ?? null,
  );
  const [page, setPage] = useState(0);
  const trimmed = text.trim();
  const debounced = useDebounced(trimmed, SEARCH_DEBOUNCE_MS);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (mealId !== null || purpose === 'meet') return;
    const draft = readMealDraft();
    if (draft !== null) {
      writeMealDraft({
        ...draft,
        searchState: { query: text, cuisine: category, budgetMax },
      });
    }
  }, [budgetMax, category, mealId, purpose, text]);

  const search = useQuery({
    ...trpc.places.search.queryOptions({ q: debounced }),
    enabled: debounced.length > 0,
    retry: false,
  });
  const center = engine?.fix ?? DEFAULT_MAP_CENTER;
  const nearestTown = useQuery({
    ...trpc.towns.nearest.queryOptions(center),
    enabled: purpose === 'meet',
    retry: false,
  });
  const town = useQuery({
    ...trpc.towns.get.queryOptions({ id: nearestTown.data?.town.id ?? '' }),
    enabled: purpose === 'meet' && nearestTown.data?.town.id !== undefined,
    retry: false,
  });
  const nearby = useInfiniteQuery(
    trpc.places.nearby.infiniteQueryOptions(
      {
        lat: center.lat,
        lng: center.lng,
        radiusM: 5000,
        limit: 16,
        ...(category === null ? {} : { cuisines: [category] }),
        ...(budgetMax === null ? {} : { priceMax: budgetMax }),
      },
      {
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        enabled: debounced.length === 0,
        retry: false,
      },
    ),
  );

  const pick = async (place: PlaceSummary) => {
    if (mealId !== null) {
      try {
        await addCandidate.mutateAsync({ id: mealId, placeId: place.id });
        void navigate(`/meal?id=${encodeURIComponent(mealId)}`);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : '無法新增餐廳');
      }
      return;
    }
    const draft = readMealDraft();
    if (purpose === 'meet' && draft !== null) {
      writeMealDraft({
        ...draft,
        meet: { kind: 'point', label: `${place.name}門口`, lat: place.lat, lng: place.lng },
      });
      back();
      return;
    }
    if (draft === null) {
      writeMealDraft({
        time: defaultMealSelection(now),
        meet: null,
        mode: 'fixed',
        place: { id: place.id, name: place.name },
        candidates: [],
        searchState: { query: text, cuisine: category, budgetMax },
        inviteUserIds: [],
        lineInvite: false,
        openToNearby: false,
        approvalRequired: true,
        womenOnly: false,
        sameSchoolOnly: false,
      });
    } else {
      if (
        pickerMode === 'fixed' &&
        draft.place?.id !== undefined &&
        draft.place.id !== place.id &&
        !(await confirmInApp({ title: '替換指定店家？', confirmLabel: '替換', destructive: true }))
      )
        return;
      writeMealDraft(
        pickerMode === 'fixed'
          ? {
              ...draft,
              mode: 'fixed',
              place: { id: place.id, name: place.name },
              searchState: { query: text, cuisine: category, budgetMax },
            }
          : {
              ...draft,
              candidates: draft.candidates.some((item) => item.id === place.id)
                ? draft.candidates
                : [...draft.candidates, { id: place.id, name: place.name }],
              searchState: { query: text, cuisine: category, budgetMax },
            },
      );
    }
    if (returnTo === 'map') {
      void navigate('/');
    } else {
      back();
    }
  };

  const places = (
    debounced.length > 0
      ? (search.data?.places ?? [])
      : (nearby.data?.pages.flatMap((result) => result.items) ?? [])
  ).filter(
    (place) =>
      (category === null || place.category === category) &&
      (budgetMax === null || (place.priceMin !== null && place.priceMin <= budgetMax)),
  );
  const matchingSpots = (town.data?.spots ?? []).filter(
    (spot) => trimmed === '' || spot.name.includes(trimmed),
  );
  const pageSize = 8;
  const pageCount = Math.max(1, Math.ceil(places.length / pageSize));
  const visiblePlaces = places.slice(page * pageSize, (page + 1) * pageSize);
  const canShowNext = page + 1 < pageCount || (debounced.length === 0 && nearby.hasNextPage);

  return (
    <Page
      title={
        purpose === 'meet'
          ? '選集合地點'
          : pickerMode === 'fixed' && mealId === null
            ? '選一家店'
            : '新增候選餐廳'
      }
      onBack={back}
    >
      {error === null ? null : <Tip>{error}</Tip>}
      <div className="search" style={{ flex: 'none' }}>
        <Icon name="search" className="ic-s" />
        <input
          ref={inputRef}
          className="bm-search-input"
          value={text}
          maxLength={50}
          placeholder="搜尋地點或店家"
          aria-label="搜尋地點或店家"
          onChange={(event) => {
            setText(event.target.value);
            setPage(0);
          }}
        />
      </div>
      <div className="chips scroll">
        <Chip
          sm
          selected={category === null}
          onClick={() => {
            setCategory(null);
            setPage(0);
          }}
        >
          全部
        </Chip>
        {CUISINES.map((item) => (
          <Chip
            key={item.key}
            sm
            selected={category === item.key}
            onClick={() => {
              setCategory(item.key);
              setPage(0);
            }}
          >
            {item.zh}
          </Chip>
        ))}
      </div>
      <div className="chips" data-one>
        {[null, 150, 250].map((amount) => (
          <Chip
            key={amount ?? 'any'}
            sm
            selected={budgetMax === amount}
            onClick={() => {
              setBudgetMax(amount);
              setPage(0);
            }}
          >
            {amount === null ? '不限預算' : `$${amount} 內`}
          </Chip>
        ))}
      </div>
      {purpose === 'meet' && matchingSpots.length > 0 ? (
        <div className="rows">
          {matchingSpots.map((spot) => (
            <button
              key={spot.id}
              type="button"
              className="row"
              onClick={() => {
                const draft = readMealDraft();
                if (draft === null) return;
                writeMealDraft({
                  ...draft,
                  meet: {
                    kind: 'spot',
                    spotId: spot.id,
                    label: spot.name,
                    lat: spot.lat,
                    lng: spot.lng,
                  },
                });
                back();
              }}
            >
              <Icon name="pin" className="ic-s" />
              <span className="tx">
                <b>{spot.name}</b>
                <small>集合地點</small>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <Button variant="line" full onClick={() => void navigate('/map-half?focus=search')}>
        到地圖搜尋餐廳
      </Button>
      {(debounced.length > 0 ? search.isPending : nearby.isPending && places.length === 0) ? (
        <div className="rows bm-chat-skeleton" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <div className="row" key={key}>
              <span className="bm-skel bm-skel-tile" />
              <span className="tx">
                <i className="bm-skel bm-skel-line" />
                <i className="bm-skel bm-skel-line" />
              </span>
            </div>
          ))}
        </div>
      ) : (debounced.length > 0 ? search.isError : nearby.isError) ? (
        <Tip>
          <span>搜尋失敗，請再試一次</span>
        </Tip>
      ) : places.length === 0 ? (
        <Tip>找不到符合的店</Tip>
      ) : (
        <div className="rows">
          {visiblePlaces.map((place) => (
            <div className="row" key={place.id}>
              <Tile cuisine={place.category} />
              <button type="button" className="tx" onClick={() => void pick(place)}>
                <b>{place.name}</b>
                <small>{subtitle(place)}</small>
              </button>
              {purpose === 'meet' ? null : (
                <button
                  type="button"
                  className="link"
                  aria-label={`查看 ${place.name} 詳情`}
                  onClick={() => void navigate(`/map-place?id=${encodeURIComponent(place.id)}`)}
                >
                  詳情
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {places.length > pageSize || nearby.hasNextPage || page > 0 ? (
        <div className="bm-picker-pages">
          <Button
            variant="line"
            sm
            disabled={page === 0}
            onClick={() => setPage((current) => Math.max(current - 1, 0))}
          >
            上一頁
          </Button>
          <span className="muted">
            第 {page + 1} 頁 · 共 {places.length} 家已載入
          </span>
          <Button
            variant="line"
            sm
            disabled={!canShowNext || nearby.isFetchingNextPage}
            onClick={() => {
              if (page + 1 < pageCount) setPage((current) => current + 1);
              else if (nearby.hasNextPage)
                void nearby.fetchNextPage().then(() => setPage((current) => current + 1));
            }}
          >
            {nearby.isFetchingNextPage ? '載入中' : '下一頁'}
          </Button>
        </div>
      ) : null}
    </Page>
  );
}
