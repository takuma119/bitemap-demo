import { describe, expect, it } from 'vitest';

import { CUISINE_KEYS, type CuisineKey, type FoodKey } from '../catalogs';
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
import { mulberry32, type Rng } from '../ids';
import {
  buildDeck,
  deckScore,
  type Deck,
  type DeckCard,
  type DeckPlace,
  type DeckRequest,
} from './deck';

const SCORE_TOLERANCE = 1e-12;

function randInt(rng: Rng, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

function randomCuisine(rng: Rng): CuisineKey {
  return CUISINE_KEYS[randInt(rng, CUISINE_KEYS.length)]!;
}

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randInt(rng, i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/** §8.3 deck score transcribed with the shared constants. */
function referenceScore(place: DeckPlace): number {
  const g = place.rating === null ? DECK_UNKNOWN_RATING : place.rating / 5;
  return (
    DECK_WEIGHT_REVISIT * place.revisitScore +
    DECK_WEIGHT_RATING * g +
    DECK_WEIGHT_FAMILIAR * (place.familiar ? 1 : 0) +
    DECK_WEIGHT_TASTE * place.tasteShare -
    DECK_WEIGHT_WALK * (place.walkMin / DECK_WALK_DIVISOR_MIN)
  );
}

function cuisineMatches(filters: readonly FoodKey[], cuisine: CuisineKey): boolean {
  if (filters.length === 0) return true;
  if (filters.includes('any')) return true;
  return filters.includes(cuisine);
}

/** L2: exactly one cuisine and no `'any'` disables the diversity cap. */
function namesOneCuisine(filters: readonly FoodKey[]): boolean {
  if (filters.includes('any')) return false;
  return filters.filter((key) => key !== 'any').length === 1;
}

/** L1: unknown hours rank one tier lower, an unknown price (with budget) too. */
function tierOf(place: DeckPlace, budgetMax: number | null): number {
  return (
    (place.openAtMeet === null ? 1 : 0) + (budgetMax !== null && place.priceMin === null ? 1 : 0)
  );
}

function comparePlaces(a: DeckPlace, b: DeckPlace, budgetMax: number | null): number {
  const tier = tierOf(a, budgetMax) - tierOf(b, budgetMax);
  if (tier !== 0) return tier;
  const score = referenceScore(b) - referenceScore(a);
  if (score !== 0) return score;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function selectCards(
  pool: readonly DeckPlace[],
  cap: boolean,
  budgetMax: number | null,
): DeckCard[] {
  const sorted = [...pool].sort((a, b) => comparePlaces(a, b, budgetMax));
  const perCuisine = new Map<CuisineKey, number>();
  const cards: DeckCard[] = [];
  for (const place of sorted) {
    if (cards.length >= DECK_SIZE) break;
    const count = perCuisine.get(place.cuisine) ?? 0;
    if (cap && count >= DECK_MAX_PER_CUISINE) continue;
    perCuisine.set(place.cuisine, count + 1);
    cards.push({ placeId: place.id, position: cards.length, score: referenceScore(place) });
  }
  return cards;
}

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

/** L1–L3 transcribed: widen to 1,200 m, then drop the diversity cap. */
function referenceBuildDeck(req: DeckRequest): Deck {
  const capAllowed = !namesOneCuisine(req.foodFilters);
  let radiusM = DECK_RADIUS_M;
  let cap = capAllowed;
  let cards = selectCards(pool(req, radiusM), cap, req.budgetMax);
  if (cards.length < DECK_SIZE) {
    radiusM = DECK_WIDEN_RADIUS_M;
    cap = capAllowed;
    cards = selectCards(pool(req, radiusM), cap, req.budgetMax);
    if (cards.length < DECK_SIZE) {
      cap = false;
      cards = selectCards(pool(req, radiusM), cap, req.budgetMax);
    }
  }
  return {
    cards,
    radiusM,
    diversityCap: cap,
    fewMatches: cards.length < DECK_MIN_PLACES,
  };
}

function makePlace(rng: Rng, index: number): DeckPlace {
  return {
    id: `p${index}`,
    cuisine: randomCuisine(rng),
    active: rng() < 0.85,
    walkM: rng() * 1_600,
    walkMin: rng() * 60,
    openAtMeet: [true, false, null][randInt(rng, 3)]!,
    priceMin: rng() < 0.5 ? null : 50 + randInt(rng, 451),
    revisitScore: rng(),
    rating: rng() < 0.5 ? null : rng() * 5,
    familiar: rng() < 0.5,
    tasteShare: rng(),
  };
}

function makeFilters(rng: Rng): FoodKey[] {
  const roll = randInt(rng, 5);
  if (roll === 0) return [];
  if (roll === 1) return ['any'];
  if (roll === 2) return [randomCuisine(rng)];
  if (roll === 3) {
    const cuisines = new Set<CuisineKey>();
    const count = 2 + randInt(rng, 2);
    while (cuisines.size < count) cuisines.add(randomCuisine(rng));
    return [...cuisines];
  }
  // `'any'` present: all cuisines match, but the cap still applies (L2).
  return ['any', randomCuisine(rng)];
}

function makeRequest(rng: Rng): DeckRequest {
  const places = Array.from({ length: randInt(rng, 61) }, (_, i) => makePlace(rng, i));
  const excludeCount = randInt(rng, 6);
  const excludePlaceIds = shuffled(
    places.map((place) => place.id),
    rng,
  ).slice(0, excludeCount);
  return {
    places,
    foodFilters: makeFilters(rng),
    budgetMax: rng() < 0.5 ? null : 100 + randInt(rng, 301),
    excludePlaceIds,
  };
}

/** A hand-built pool entry; distinct cuisines and open/known by default. */
function place(
  id: string,
  cuisine: CuisineKey,
  walkM: number,
  overrides: Partial<DeckPlace> = {},
): DeckPlace {
  return {
    id,
    cuisine,
    active: true,
    walkM,
    walkMin: walkM / 80,
    openAtMeet: true,
    priceMin: 100,
    revisitScore: 0.5,
    rating: 4,
    familiar: false,
    tasteShare: 0,
    ...overrides,
  };
}

function request(places: readonly DeckPlace[], overrides: Partial<DeckRequest> = {}): DeckRequest {
  return { places, foodFilters: [], budgetMax: null, excludePlaceIds: [], ...overrides };
}

const SIX_CUISINES = CUISINE_KEYS.slice(0, 6);
const SEVEN_CUISINES = CUISINE_KEYS.slice(0, 7);

describe('deckScore', () => {
  it('matches the §8.3 formula with the shared weights on 5,000 places', () => {
    const rng = mulberry32(0x51c9_e0a3);
    let unknownRatings = 0;
    for (let i = 0; i < 5_000; i += 1) {
      const candidate = makePlace(rng, i);
      if (candidate.rating === null) unknownRatings += 1;
      expect(Math.abs(deckScore(candidate) - referenceScore(candidate))).toBeLessThanOrEqual(
        SCORE_TOLERANCE,
      );
    }
    // The generator must exercise the unknown-rating branch.
    expect(unknownRatings).toBeGreaterThanOrEqual(500);
  });
});

describe('buildDeck', () => {
  it('matches the reference implementation and its invariants on 3,000 random pools', () => {
    const rng = mulberry32(0x7e21_44bf);
    for (let i = 0; i < 3_000; i += 1) {
      const req = makeRequest(rng);
      const deck = buildDeck(req);
      expect(deck).toEqual(referenceBuildDeck(req));

      const byId = new Map(req.places.map((entry) => [entry.id, entry]));
      expect(deck.cards.length).toBeLessThanOrEqual(DECK_SIZE);
      expect(deck.fewMatches).toBe(deck.cards.length < DECK_MIN_PLACES);
      expect([DECK_RADIUS_M, DECK_WIDEN_RADIUS_M]).toContain(deck.radiusM);

      const seen = new Set<string>();
      for (let position = 0; position < deck.cards.length; position += 1) {
        const card = deck.cards[position]!;
        expect(card.position).toBe(position);
        expect(seen.has(card.placeId)).toBe(false);
        seen.add(card.placeId);
        const entry = byId.get(card.placeId);
        if (entry === undefined) throw new Error('card is not in the pool');
        expect(entry.active).toBe(true);
        expect(entry.walkM).toBeLessThanOrEqual(deck.radiusM);
        expect(entry.openAtMeet).not.toBe(false);
        expect(cuisineMatches(req.foodFilters, entry.cuisine)).toBe(true);
        expect(
          entry.priceMin === null || req.budgetMax === null || entry.priceMin <= req.budgetMax,
        ).toBe(true);
        expect(req.excludePlaceIds.includes(entry.id)).toBe(false);
      }

      if (deck.diversityCap) {
        const perCuisine = new Map<CuisineKey, number>();
        for (const card of deck.cards) {
          const cuisine = byId.get(card.placeId)!.cuisine;
          perCuisine.set(cuisine, (perCuisine.get(cuisine) ?? 0) + 1);
        }
        for (const count of perCuisine.values()) {
          expect(count).toBeLessThanOrEqual(DECK_MAX_PER_CUISINE);
        }
      }
    }
  });

  it('widens in the L3 order and drops the cap last', () => {
    // (a) six qualifying places within 800 m, distinct cuisines.
    const six = SIX_CUISINES.map((cuisine, i) => place(`a${i}`, cuisine, 300));
    const deckA = buildDeck(request(six));
    expect(deckA.cards).toHaveLength(6);
    expect(deckA.radiusM).toBe(DECK_RADIUS_M);
    expect(deckA.diversityCap).toBe(true);
    expect(deckA.fewMatches).toBe(false);

    // (b) four within 800 m plus three in (800, 1200] m.
    const fourNear = SIX_CUISINES.slice(0, 4).map((cuisine, i) => place(`b${i}`, cuisine, 700));
    const threeFar = SEVEN_CUISINES.slice(4).map((cuisine, i) => place(`c${i}`, cuisine, 1_000));
    const deckB = buildDeck(request([...fourNear, ...threeFar]));
    expect(deckB.cards).toHaveLength(6);
    expect(deckB.radiusM).toBe(DECK_WIDEN_RADIUS_M);
    expect(deckB.diversityCap).toBe(true);

    // (c) eight one-cuisine places within 800 m and no filter: steps 1–2 leave
    // only two cards, so step 3 drops the cap.
    const oneCuisine = Array.from({ length: 8 }, (_, i) => place(`d${i}`, 'ramen', 100 + i * 50));
    const deckC = buildDeck(request(oneCuisine));
    expect(deckC.cards).toHaveLength(6);
    expect(deckC.radiusM).toBe(DECK_WIDEN_RADIUS_M);
    expect(deckC.diversityCap).toBe(false);

    // (d) the same pool with a filter naming that cuisine: no cap at step 1.
    const deckD = buildDeck(request(oneCuisine, { foodFilters: ['ramen'] }));
    expect(deckD.cards).toHaveLength(6);
    expect(deckD.radiusM).toBe(DECK_RADIUS_M);
    expect(deckD.diversityCap).toBe(false);

    // (e) only two qualifying places: deal what exists and say so.
    const deckE = buildDeck(
      request(SIX_CUISINES.slice(0, 2).map((cuisine, i) => place(`e${i}`, cuisine, 300))),
    );
    expect(deckE.cards).toHaveLength(2);
    expect(deckE.fewMatches).toBe(true);
  });

  it('includes a place exactly at each radius and excludes one just beyond', () => {
    const at800 = SIX_CUISINES.map((cuisine, i) => place(`f${i}`, cuisine, 800));
    const beyond800 = place('g', 'coffee', 800.001, { revisitScore: 1 });
    const deckAt800 = buildDeck(request([...at800, beyond800]));
    expect(deckAt800.radiusM).toBe(DECK_RADIUS_M);
    expect(deckAt800.cards).toHaveLength(6);
    expect(deckAt800.cards.map((card) => card.placeId)).not.toContain('g');

    const fiveAt800 = SIX_CUISINES.slice(0, 5).map((cuisine, i) => place(`h${i}`, cuisine, 800));
    const deckWidened = buildDeck(request([...fiveAt800, beyond800]));
    expect(deckWidened.radiusM).toBe(DECK_WIDEN_RADIUS_M);
    expect(deckWidened.cards).toHaveLength(6);
    expect(deckWidened.cards.map((card) => card.placeId)).toContain('g');

    const fiveNear = SIX_CUISINES.slice(0, 5).map((cuisine, i) => place(`i${i}`, cuisine, 700));
    const at1200 = place('j', 'coffee', 1_200);
    const deckAt1200 = buildDeck(request([...fiveNear, at1200]));
    expect(deckAt1200.radiusM).toBe(DECK_WIDEN_RADIUS_M);
    expect(deckAt1200.cards).toHaveLength(6);
    expect(deckAt1200.cards.map((card) => card.placeId)).toContain('j');

    const beyond1200 = place('k', 'coffee', 1_200.001);
    const deckBeyond1200 = buildDeck(request([...fiveNear, beyond1200]));
    expect(deckBeyond1200.radiusM).toBe(DECK_WIDEN_RADIUS_M);
    expect(deckBeyond1200.cards).toHaveLength(5);
    expect(deckBeyond1200.cards.map((card) => card.placeId)).not.toContain('k');
  });

  it('ranks unknown hours and unknown price lower, and ties by place id', () => {
    const budgetMax = 200;
    const tier0 = place('t0', 'ramen', 200, { openAtMeet: true, priceMin: 100, revisitScore: 0.1 });
    const tier1 = place('t1', 'curry', 200, { openAtMeet: null, priceMin: 100, revisitScore: 0.5 });
    const tier2 = place('t2', 'coffee', 200, {
      openAtMeet: null,
      priceMin: null,
      revisitScore: 0.9,
    });
    const deck = buildDeck(request([tier2, tier1, tier0], { budgetMax }));
    expect(deck.cards.map((card) => card.placeId)).toEqual(['t0', 't1', 't2']);

    const tiedA = place('b', 'ramen', 200, { revisitScore: 0.4 });
    const tiedB = place('a', 'curry', 200, { revisitScore: 0.4 });
    const tiedDeck = buildDeck(request([tiedA, tiedB]));
    expect(tiedDeck.cards.map((card) => card.placeId)).toEqual(['a', 'b']);
  });

  it('is deterministic when the pool order is shuffled', () => {
    const rng = mulberry32(0x3d17_9a05);
    for (let i = 0; i < 300; i += 1) {
      const req = makeRequest(rng);
      const expected = buildDeck(req);
      expect(buildDeck({ ...req, places: shuffled(req.places, rng) })).toEqual(expected);
    }
  });
});
