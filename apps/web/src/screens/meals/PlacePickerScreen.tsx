/**
 * 選一家店 (app-only, `screens.md` §7): a `map-search`-style list over
 * `places.search`. Picking one writes it into the 發起約飯 draft as a fixed
 * place and returns to the form.
 */
import { CUISINES } from '@bitemap/shared';
import type { PlaceSummary } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Icon, Page, Row, Tile, Tip } from '../../ui';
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
  const navigate = useNavigate();
  const back = useBack('/meal-new');
  const [now] = useState(() => Date.now());
  const [text, setText] = useState('');
  const trimmed = text.trim();
  const debounced = useDebounced(trimmed, SEARCH_DEBOUNCE_MS);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const search = useQuery({
    ...trpc.places.search.queryOptions({ q: debounced }),
    enabled: debounced.length > 0,
    retry: false,
  });

  const pick = (place: PlaceSummary) => {
    const draft = readMealDraft();
    if (draft === null) {
      writeMealDraft({
        time: defaultMealSelection(now),
        meet: null,
        mode: 'fixed',
        place: { id: place.id, name: place.name },
        inviteUserIds: [],
        lineInvite: false,
        openToNearby: false,
        approvalRequired: true,
        womenOnly: false,
        sameSchoolOnly: false,
      });
    } else {
      writeMealDraft({ ...draft, mode: 'fixed', place: { id: place.id, name: place.name } });
    }
    void navigate('/meal-new');
  };

  const places = search.data?.places ?? [];

  return (
    <Page title="選一家店" onBack={back}>
      <div className="search" style={{ flex: 'none' }}>
        <Icon name="search" className="ic-s" />
        <input
          ref={inputRef}
          className="bm-search-input"
          value={text}
          maxLength={50}
          placeholder="搜尋地點或店家"
          aria-label="搜尋地點或店家"
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {debounced.length === 0 ? (
        <Tip>輸入店名或料理，挑一家這次要吃</Tip>
      ) : search.isPending ? (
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
      ) : search.isError ? (
        <Tip>
          <span>搜尋失敗，請再試一次</span>
        </Tip>
      ) : places.length === 0 ? (
        <Tip>找不到符合的店</Tip>
      ) : (
        <div className="rows">
          {places.map((place) => (
            <Row
              key={place.id}
              onClick={() => pick(place)}
              tile={<Tile cuisine={place.category} />}
              title={place.name}
              subtitle={subtitle(place)}
              end={<Icon name="chev" className="faint" />}
            />
          ))}
        </div>
      )}
    </Page>
  );
}
