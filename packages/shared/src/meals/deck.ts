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
  void p;
  throw new Error('not implemented: WP4.1');
}

/** The 6-card deck for one round: pool, widening, diversity cap (L1–L3). */
export function buildDeck(req: DeckRequest): Deck {
  void req;
  throw new Error('not implemented: WP4.1');
}
