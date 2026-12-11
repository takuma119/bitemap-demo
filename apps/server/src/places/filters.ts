/**
 * The §15.1 place-filter evaluation shared by `places.nearby`, `places.forMap`
 * (map labels) and, later, dice. Pure: callers pass the hours, stats and crowd
 * vote counts they loaded for the place.
 */
import {
  CROWD_TAG_MIN_VOTES,
  SOLO_SHARE_MIN,
  openState,
  walkMinutes,
  type CuisineKey,
  type PlaceFilters,
  type WeeklyHours,
} from '@bitemap/shared';

import { isLatePlace } from '../stats/revisit';

/** The crowd-tag vote counts a filter needs, keyed by tag key. */
export type TagVoteCounts = Readonly<Record<string, number>>;

/** Everything `matchesPlaceFilters` looks at besides the filters themselves. */
export interface FilterablePlace {
  category: CuisineKey;
  priceMax: number | null;
  hours: WeeklyHours;
  soloShare: number | null;
  tagVotes: TagVoteCounts;
}

/** True when the place passes every active §15.1 filter. */
export function matchesPlaceFilters(
  place: FilterablePlace,
  filters: PlaceFilters,
  now: number,
  distanceM: number,
): boolean {
  const cuisines = filters.cuisines ?? [];
  if (cuisines.length > 0 && !cuisines.includes(place.category)) return false;

  // Unknown hours (`null`) never count as open.
  if (filters.openNow === true && openState(place.hours, now)?.open !== true) return false;

  if (
    filters.priceMax !== undefined &&
    (place.priceMax === null || place.priceMax > filters.priceMax)
  ) {
    return false;
  }

  if (filters.late === true && !isLatePlace(place.hours)) return false;

  if (filters.solo === true) {
    const tagVotes = place.tagVotes['solo_ok'] ?? 0;
    const byTag = tagVotes >= CROWD_TAG_MIN_VOTES;
    const byShare = place.soloShare !== null && place.soloShare >= SOLO_SHARE_MIN;
    if (!byTag && !byShare) return false;
  }

  if (filters.noQueue === true && (place.tagVotes['no_queue'] ?? 0) < CROWD_TAG_MIN_VOTES) {
    return false;
  }

  // Every requested crowd tag must be shown on the place (§21.3 threshold).
  for (const tag of filters.tags ?? []) {
    if ((place.tagVotes[tag] ?? 0) < CROWD_TAG_MIN_VOTES) return false;
  }

  if (filters.walkMaxMin !== undefined && walkMinutes(distanceM) > filters.walkMaxMin) {
    return false;
  }

  return true;
}

/** §15.1 order bucket: open 0, unknown hours 1, closed 2. */
export function openRank(state: { open: boolean } | null): number {
  if (state === null) return 1;
  return state.open ? 0 : 2;
}
