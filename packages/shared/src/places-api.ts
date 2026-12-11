/**
 * Contract types for the `places` router (§14 search, §15 picks, §15.1 nearby)
 * and the map search screen. WP2.4 and WP2.5 implement the procedures; these
 * schemas fix the wire shape both sides code against.
 */
import { z } from 'zod';

import {
  COMMENT_CARD_COUNT,
  NEARBY_PAGE_SIZE,
  NEARBY_RADIUS_M,
  PLACE_PRICE_FILTER_MAX,
  PLACE_WALK_FILTER_MAX_MIN,
  QUICK_NEAR_WALK_MIN,
  QUICK_PRICE_MAX,
} from './constants';
import { NEARBY_SORT_KEYS, type QuickFilterKey } from './catalogs';
import { crowdTagCount, placeComment, weeklyHoursInput } from './contrib-base';
import { placeStatusInput } from './contrib-api';
import { cuisineKey, crowdTag, hhmm, id, latLng, reportKind } from './schemas';

/** §15.1 filters shared by the nearby list, map labels and the quick chips. */
export const placeFilters = z.object({
  cuisines: z.array(cuisineKey).max(9).optional(),
  openNow: z.boolean().optional(),
  priceMax: z.number().int().min(1).max(PLACE_PRICE_FILTER_MAX).optional(),
  late: z.boolean().optional(),
  solo: z.boolean().optional(),
  noQueue: z.boolean().optional(),
  walkMaxMin: z.number().int().min(1).max(PLACE_WALK_FILTER_MAX_MIN).optional(),
  /**
   * Crowd tags a place must carry (each at `CROWD_TAG_MIN_VOTES` votes).
   * The advanced-filter modal sends these; `solo`/`noQueue` stay as the
   * quick-filter spellings of `solo_ok`/`no_queue`.
   */
  tags: z.array(crowdTag).max(6).optional(),
});

export type PlaceFilters = z.infer<typeof placeFilters>;

/** The filter a search quick chip applies (§14 map-search). */
export function quickFilterToFilters(key: QuickFilterKey): PlaceFilters {
  switch (key) {
    case 'late':
      return { late: true };
    case 'solo':
      return { solo: true };
    case 'under150':
      return { priceMax: QUICK_PRICE_MAX };
    case 'noQueue':
      return { noQueue: true };
    case 'near':
      return { walkMaxMin: QUICK_NEAR_WALK_MIN };
  }
}

export const placeSummary = z.object({
  id,
  name: z.string(),
  category: cuisineKey,
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  open: z.boolean().nullable(),
  closesAt: hhmm.nullable(),
  opensNext: hhmm.nullable(),
  walkMin: z.number().int().min(0),
  distanceM: z.number().min(0),
  priceMin: z.number().int().nullable(),
  priceMax: z.number().int().nullable(),
  revisit: z
    .object({ rate: z.number().min(0).max(1), visitors: z.number().int().min(0) })
    .nullable(),
  rating: z.number().min(0).max(5).nullable(),
  ratingCount: z.number().int().min(0).nullable(),
  topTag: z.object({ key: crowdTag, votes: z.number().int().min(0) }).nullable(),
  social: z.string().nullable(),
  score: z.number(),
});

export type PlaceSummary = z.infer<typeof placeSummary>;

/** Whole-result-set sort for `places.nearby`; omitted means `recommended`. */
export const nearbySort = z.enum(NEARBY_SORT_KEYS);

export type NearbySort = z.infer<typeof nearbySort>;

export const nearbyInput = placeFilters.extend({
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  radiusM: z.number().int().min(100).max(5000).default(NEARBY_RADIUS_M),
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(NEARBY_PAGE_SIZE),
  sort: nearbySort.optional(),
});

export type NearbyInput = z.infer<typeof nearbyInput>;

export const nearbyOutput = z.object({
  items: z.array(placeSummary),
  nextCursor: z.string().nullable(),
  /** Every place matching the filters, not just the loaded pages. */
  total: z.number().int().min(0),
});

export type NearbyOutput = z.infer<typeof nearbyOutput>;

export const placeDetail = placeSummary.extend({
  address: z.string().nullable(),
  source: z.enum(['mock', 'user', 'admin']),
  hoursCheckedDaysAgo: z.number().int().min(0).nullable(),
  favourite: z.boolean(),
  friendsVisited: z.number().int().min(0),
  latestFriendStamp: z.object({ name: z.string(), minutesAgo: z.number().int().min(0) }).nullable(),
  photos: z.array(z.object({ id, url: z.string() })).max(3),
  createdByName: z.string().nullable(),
  /** The place's weekly hours, or `null` when unknown (不確定). */
  hours: weeklyHoursInput,
  /** The creator's note, shown as the why line. */
  why: z.string().nullable(),
  status: placeStatusInput,
  isCreator: z.boolean(),
  /** Signed in: the fields may be edited (§21.2). */
  canEdit: z.boolean(),
  /** Creator within `PLACE_REMOVE_WINDOW_MS`, or an admin (§21.2). */
  canRemove: z.boolean(),
  /** Creator or a counted visit (§21.5); false for anonymous. */
  canAddPhoto: z.boolean(),
  /** All six crowd tags in catalog order (§21.3). */
  tags: z.array(crowdTagCount).length(6),
  /** The latest comments shown on the card (§21.4). */
  comments: z.array(placeComment).max(COMMENT_CARD_COUNT),
  commentCount: z.number().int().min(0),
});

export type PlaceDetail = z.infer<typeof placeDetail>;

export const placeGetInput = z.object({
  id,
  lat: latLng.shape.lat.optional(),
  lng: latLng.shape.lng.optional(),
});

export type PlaceGetInput = z.infer<typeof placeGetInput>;

export const picksInput = z.object({
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
});

export type PicksInput = z.infer<typeof picksInput>;

export const picksOutput = z.object({
  slot: z.enum(['breakfast', 'lunch', 'afternoon', 'dinner', 'late']),
  slotZh: z.string(),
  header: z.enum(['依再訪率', '依評分']),
  items: z.array(z.object({ place: placeSummary, hint: z.string() })),
});

export type PicksOutput = z.infer<typeof picksOutput>;

export const diceBounds = z.object({
  minLat: latLng.shape.lat,
  maxLat: latLng.shape.lat,
  minLng: latLng.shape.lng,
  maxLng: latLng.shape.lng,
});

export type DiceBounds = z.infer<typeof diceBounds>;

/** §17 dice: the §15.1 filters plus this session's exclusions and the widen option. */
export const diceInput = placeFilters.extend({
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  exclude: z.array(id).max(100).default([]),
  widen: z.boolean().optional(),
  bounds: diceBounds.optional(),
});

export type DiceInput = z.infer<typeof diceInput>;

export const diceOutput = z.object({
  place: placeSummary.nullable(),
  poolSize: z.number().int().min(0),
  widened: z.boolean(),
});

export type DiceOutput = z.infer<typeof diceOutput>;

export const favoriteInput = z.object({ id, on: z.boolean() });

export type FavoriteInput = z.infer<typeof favoriteInput>;

export const favoritesOutput = z.object({ items: z.array(placeSummary) });

export const placeReportInput = z.object({
  id,
  kind: reportKind,
  note: z.string().trim().max(200).optional(),
});

export type PlaceReportInput = z.infer<typeof placeReportInput>;

export const searchInput = z.object({
  q: z.string().max(50),
  lat: latLng.shape.lat.optional(),
  lng: latLng.shape.lng.optional(),
  /** Applied map filters the place hits must also match (cuisine hits stay). */
  filters: placeFilters.optional(),
});

export type SearchInput = z.infer<typeof searchInput>;

/** §14 match classes, best first. */
export const matchClass = z.enum([
  'initials-prefix',
  'initials',
  'exact',
  'prefix',
  'substring',
  'keyword',
  'fuzzy',
]);

export type MatchClass = z.infer<typeof matchClass>;

export const searchOutput = z.object({
  query: z.string(),
  bopomofo: z.boolean(),
  tip: z.object({ query: z.string(), match: z.string() }).nullable(),
  places: z.array(placeSummary.extend({ matchClass })),
  cuisines: z.array(
    z.object({ category: cuisineKey, label: z.string(), count: z.number().int().min(0) }),
  ),
  locations: z.array(
    z.object({
      kind: z.enum(['street', 'zone', 'spot']),
      id: z.string(),
      name: z.string(),
      lat: latLng.shape.lat,
      lng: latLng.shape.lng,
      openCount: z.number().int().min(0),
    }),
  ),
  recent: z.array(z.string()),
});

export type SearchOutput = z.infer<typeof searchOutput>;

export const recentSearchInput = z.object({
  q: z.string().trim().min(1).max(50),
});

export type RecentSearchInput = z.infer<typeof recentSearchInput>;

export const clearRecentSearchInput = z.object({
  q: z.string().trim().min(1).max(50).optional(),
});

export type ClearRecentSearchInput = z.infer<typeof clearRecentSearchInput>;
