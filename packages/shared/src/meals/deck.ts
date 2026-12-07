import {
  DECK_MAX_PER_CUISINE,
  DECK_MIN_PLACES,
  DECK_RADIUS_M,
  DECK_SIZE,
  DECK_UNKNOWN_RATING,
  DECK_WALK_DIVISOR_MIN,
  DECK_WEIGHT_FAMILIAR,
  DECK_WEIGHT_RATING,
  DECK_WEIGHT_REVISIT,
  DECK_WEIGHT_TASTE,
  DECK_WEIGHT_WALK,
  DECK_WIDEN_RADIUS_M,
} from '../constants';
import type { CuisineKey, FoodKey } from '../catalogs';

/** A place as the deck scorer sees it (§8.3). */
export interface DeckPlace {
  id: string;
  cuisine: CuisineKey;
  active: boolean;
  walkM: number;
  walkMin: number;
  openAtMeet: boolean | null;
  priceMin: number | null;
  revisitScore: number;
  rating: number | null;
  familiar: boolean;
  tasteShare: number;
}

/** The pool request for one deck round (§8.3, L1–L3). */
export interface DeckRequest {
  places: readonly DeckPlace[];
  foodFilters: readonly FoodKey[];
  budgetMax: number | null;
  excludePlaceIds: readonly string[];
}

export interface DeckCard {
  placeId: string;
  position: number;
  score: number;
}

export interface Deck {
  cards: DeckCard[];
  radiusM: number;
  diversityCap: boolean;
  fewMatches: boolean;
}

/** §8.3 deck score: 0.45·R + 0.20·G + 0.15·F + 0.10·T − 0.10·(walkMin/10). */
export function deckScore(p: DeckPlace): number {
  const g = p.rating === null ? DECK_UNKNOWN_RATING : p.rating / 5;
  return (
    DECK_WEIGHT_REVISIT * p.revisitScore +
    DECK_WEIGHT_RATING * g +
    DECK_WEIGHT_FAMILIAR * (p.familiar ? 1 : 0) +
    DECK_WEIGHT_TASTE * p.tasteShare -
    DECK_WEIGHT_WALK * (p.walkMin / DECK_WALK_DIVISOR_MIN)
  );
}

/** L2: no filter, or `'any'` anywhere in it, matches every cuisine. */
function cuisineMatches(filters: readonly FoodKey[], cuisine: CuisineKey): boolean {
  if (filters.length === 0) return true;
  if (filters.includes('any')) return true;
  return filters.includes(cuisine);
}

/** L2: exactly one cuisine and no `'any'` disables the diversity cap. */
function namesOneCuisine(filters: readonly FoodKey[]): boolean {
  if (filters.includes('any')) return false;
  return filters.length === 1;
}

/** L1: unknown hours (and unknown price when a budget is set) rank one tier lower. */
function tierOf(place: DeckPlace, budgetMax: number | null): number {
  return (
    (place.openAtMeet === null ? 1 : 0) + (budgetMax !== null && place.priceMin === null ? 1 : 0)
  );
}

function comparePlaces(a: DeckPlace, b: DeckPlace, budgetMax: number | null): number {
  const tier = tierOf(a, budgetMax) - tierOf(b, budgetMax);
  if (tier !== 0) return tier;
  const score = deckScore(b) - deckScore(a);
  if (score !== 0) return score;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** §8.3 pool: active, within `radiusM`, open or unknown, matching food and budget. */
function pool(req: DeckRequest, radiusM: number): DeckPlace[] {
  return req.places.filter(
    (place) =>
      place.active &&
      place.walkM <= radiusM &&
      place.openAtMeet !== false &&
      cuisineMatches(req.foodFilters, place.cuisine) &&
      (req.budgetMax === null || place.priceMin === null || place.priceMin <= req.budgetMax) &&
      !req.excludePlaceIds.includes(place.id),
  );
}

/** L1: rank the pool, then walk it taking at most `DECK_MAX_PER_CUISINE` if capped. */
function selectCards(
  places: readonly DeckPlace[],
  cap: boolean,
  budgetMax: number | null,
): DeckCard[] {
  const sorted = [...places].sort((a, b) => comparePlaces(a, b, budgetMax));
  const perCuisine = new Map<CuisineKey, number>();
  const cards: DeckCard[] = [];
  for (const place of sorted) {
    if (cards.length >= DECK_SIZE) break;
    const count = perCuisine.get(place.cuisine) ?? 0;
    if (cap && count >= DECK_MAX_PER_CUISINE) continue;
    perCuisine.set(place.cuisine, count + 1);
    cards.push({ placeId: place.id, position: cards.length, score: deckScore(place) });
  }
  return cards;
}

/** The 6-card deck for one round: pool, widening, diversity cap (L1–L3). */
export function buildDeck(req: DeckRequest): Deck {
  const capAllowed = !namesOneCuisine(req.foodFilters);
  let radiusM = DECK_RADIUS_M;
  let diversityCap = capAllowed;
  let cards = selectCards(pool(req, radiusM), diversityCap, req.budgetMax);
  if (cards.length < DECK_SIZE) {
    radiusM = DECK_WIDEN_RADIUS_M;
    diversityCap = capAllowed;
    cards = selectCards(pool(req, radiusM), diversityCap, req.budgetMax);
    if (cards.length < DECK_SIZE) {
      diversityCap = false;
      cards = selectCards(pool(req, radiusM), diversityCap, req.budgetMax);
    }
  }
  return { cards, radiusM, diversityCap, fewMatches: cards.length < DECK_MIN_PLACES };
}
