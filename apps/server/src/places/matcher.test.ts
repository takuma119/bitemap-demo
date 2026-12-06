import { type LatLng, haversineM } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  FIXTURE_INDEX,
  FIXTURE_LOCATIONS,
  FIXTURE_ORIGIN,
  FIXTURE_PLACES,
} from './matcher.fixture';
import {
  type CuisineHit,
  type IndexPlace,
  type LocationHit,
  type MatchClass,
  type PlaceHit,
  type SearchIndex,
  type SearchResult,
  search,
} from './matcher';

// ---------------------------------------------------------------------------
// A deliberately small, independent reference implementation of rules.md §14.
// It is written straight from the prose, not shared with the matcher.
// ---------------------------------------------------------------------------

/**
 * Only the simplified characters the fixture and the spec cases exercise are
 * mapped. Every query generated below comes from Traditional fixture text, so
 * a reference table of one entry keeps the oracle readable.
 */
const SIMPLIFIED_TO_TRADITIONAL: Readonly<Record<string, string>> = { 面: '麵' };

function refNormalize(value: string): string {
  const base = value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  let result = '';
  for (const character of base) result += SIMPLIFIED_TO_TRADITIONAL[character] ?? character;
  return result;
}

/** ˉ ˊ ˇ ˋ ˙ — the tone marks a user may type after a 注音 symbol. */
const TONE_MARK = /[ˉˊˇˋ˙]/gu;
const BOPOMOFO_CHARACTER = /^[ㄅ-ㄯ]$/u;
const HAN = /\p{Script=Han}/u;

function refStripTonesAndSpaces(value: string): string {
  return value.replace(TONE_MARK, '').replace(/\s/gu, '');
}

function refIsBopomofo(value: string): boolean {
  const body = Array.from(refStripTonesAndSpaces(value));
  return body.length > 0 && body.every((character) => BOPOMOFO_CHARACTER.test(character));
}

interface RefQuery {
  readonly query: string;
  readonly bopomofo: boolean;
}

function refQuery(raw: string): RefQuery {
  const bopomofo = refIsBopomofo(raw);
  const normalized = refNormalize(raw);
  return { query: bopomofo ? refStripTonesAndSpaces(normalized) : normalized, bopomofo };
}

function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** Plain Levenshtein distance over code points. */
function refLevenshtein(left: readonly string[], right: readonly string[]): number {
  let previous: number[] = [];
  for (let column = 0; column <= right.length; column += 1) previous.push(column);
  for (let row = 1; row <= left.length; row += 1) {
    const current: number[] = [row];
    for (let column = 1; column <= right.length; column += 1) {
      const insertion = (previous[column] ?? 0) + 1;
      const deletion = (current[column - 1] ?? 0) + 1;
      const substitution =
        (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1);
      current.push(Math.min(insertion, deletion, substitution));
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

const PLACE_CLASS_RANK: Readonly<Record<MatchClass, number>> = {
  'initials-prefix': 0,
  initials: 1,
  exact: 2,
  prefix: 3,
  substring: 4,
  keyword: 5,
  fuzzy: 6,
};

function refPlaceClass(place: IndexPlace, query: string, bopomofo: boolean): MatchClass | null {
  if (bopomofo) {
    const runStart = place.searchInitials.indexOf(query);
    if (runStart < 0) return null;
    return runStart === 0 ? 'initials-prefix' : 'initials';
  }
  if (place.searchName === query) return 'exact';
  if (place.searchName.startsWith(query)) return 'prefix';
  if (place.searchName.includes(query)) return 'substring';
  if (place.keywords.some((keyword) => refNormalize(keyword).includes(query))) return 'keyword';
  const target = Array.from(query);
  if (target.length >= 3) {
    const name = Array.from(place.searchName);
    for (let start = 0; start < name.length; start += 1) {
      for (let end = start + 1; end <= name.length; end += 1) {
        // Levenshtein distance is at least the length difference.
        if (Math.abs(end - start - target.length) > 1) continue;
        if (refLevenshtein(name.slice(start, end), target) <= 1) return 'fuzzy';
      }
    }
  }
  return null;
}

interface RankedPlace {
  readonly place: IndexPlace;
  readonly hit: PlaceHit;
}

function refPlaceHits(
  index: SearchIndex,
  query: string,
  bopomofo: boolean,
  origin?: LatLng,
): RankedPlace[] {
  if (query === '') return [];
  const ranked: RankedPlace[] = [];
  for (const place of index.places) {
    const matchClass = refPlaceClass(place, query, bopomofo);
    if (matchClass === null) continue;
    const distanceM =
      origin === undefined ? null : haversineM(origin, { lat: place.lat, lng: place.lng });
    ranked.push({ place, hit: { id: place.id, matchClass, distanceM } });
  }
  ranked.sort((left, right) => {
    const byClass = PLACE_CLASS_RANK[left.hit.matchClass] - PLACE_CLASS_RANK[right.hit.matchClass];
    if (byClass !== 0) return byClass;
    if (origin !== undefined) {
      const byDistance = (left.hit.distanceM ?? 0) - (right.hit.distanceM ?? 0);
      if (byDistance !== 0) return byDistance;
    }
    const byName = compareCodePoints(left.place.searchName, right.place.searchName);
    if (byName !== 0) return byName;
    return compareCodePoints(left.hit.id, right.hit.id);
  });
  return ranked;
}

/** The Han characters whose initials form the first occurrence of the run. */
function refTipMatch(place: IndexPlace, query: string): string {
  const runStart = place.searchInitials.indexOf(query);
  if (runStart < 0) return '';
  const hanCharacters: string[] = [];
  for (const character of place.name) if (HAN.test(character)) hanCharacters.push(character);
  return hanCharacters.slice(runStart, runStart + Array.from(query).length).join('');
}

interface RankedCuisine {
  readonly hit: CuisineHit;
  readonly rank: number;
}

function refCuisineHits(index: SearchIndex, query: string, bopomofo: boolean): RankedCuisine[] {
  if (query === '') return [];
  const queryLength = Array.from(query).length;
  const ranked: RankedCuisine[] = [];
  for (const cuisine of index.cuisineLabels) {
    const matched = bopomofo
      ? cuisine.initials.includes(query)
      : cuisine.label.includes(query) || (queryLength >= 2 && query.includes(cuisine.label));
    if (!matched) continue;
    let rank = 2;
    if (!bopomofo) {
      if (cuisine.label === query) rank = 0;
      else if (cuisine.label.startsWith(query)) rank = 1;
    }
    const count = index.places.filter((place) => place.category === cuisine.category).length;
    ranked.push({
      hit: { category: cuisine.category, label: cuisine.label, count },
      rank,
    });
  }
  ranked.sort((left, right) => {
    if (left.rank !== right.rank) return left.rank - right.rank;
    if (left.hit.count !== right.hit.count) return right.hit.count - left.hit.count;
    return compareCodePoints(left.hit.label, right.hit.label);
  });
  return ranked;
}

interface RankedLocation {
  readonly hit: LocationHit;
  readonly rank: number;
}

function refLocationHits(index: SearchIndex, query: string, bopomofo: boolean): RankedLocation[] {
  if (query === '') return [];
  const ranked: RankedLocation[] = [];
  for (const location of index.locations) {
    const matched = bopomofo ? location.initials.includes(query) : location.name.includes(query);
    if (!matched) continue;
    let rank = 2;
    if (!bopomofo) {
      if (location.name === query) rank = 0;
      else if (location.name.startsWith(query)) rank = 1;
    }
    ranked.push({
      hit: {
        kind: location.kind,
        id: location.id,
        name: location.name,
        openCount: location.openCount,
      },
      rank,
    });
  }
  ranked.sort((left, right) => {
    if (left.rank !== right.rank) return left.rank - right.rank;
    if (left.hit.openCount !== right.hit.openCount) {
      return right.hit.openCount - left.hit.openCount;
    }
    return compareCodePoints(left.hit.name, right.hit.name);
  });
  return ranked;
}

function refSearch(
  index: SearchIndex,
  raw: string,
  opts: { origin?: LatLng; recent?: readonly string[] } = {},
): SearchResult {
  const { query, bopomofo } = refQuery(raw);
  if (query === '') {
    return {
      query: '',
      bopomofo: false,
      tip: null,
      places: [],
      cuisines: [],
      locations: [],
      recent: (opts.recent ?? []).slice(0, 5),
    };
  }
  const places = refPlaceHits(index, query, bopomofo, opts.origin);
  const cuisines = refCuisineHits(index, query, bopomofo);
  const locations = refLocationHits(index, query, bopomofo);
  const best = places[0];
  return {
    query,
    bopomofo,
    tip: bopomofo && best !== undefined ? { query, match: refTipMatch(best.place, query) } : null,
    places: places.slice(0, 5).map((entry) => entry.hit),
    cuisines: cuisines.slice(0, 3).map((entry) => entry.hit),
    locations: locations.slice(0, 3).map((entry) => entry.hit),
    recent: [],
  };
}

// ---------------------------------------------------------------------------
// Query corpus for the oracle tests.
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function buildQueries(): string[] {
  const queries = new Set<string>();
  for (const place of FIXTURE_INDEX.places) {
    const name = Array.from(place.name);
    for (let length = 1; length <= 4; length += 1) {
      for (let start = 0; start + length <= name.length; start += 1) {
        queries.add(name.slice(start, start + length).join(''));
      }
    }
    const initials = Array.from(place.searchInitials);
    for (let length = 1; length <= 4; length += 1) {
      for (let start = 0; start + length <= initials.length; start += 1) {
        const run = initials.slice(start, start + length).join('');
        if (run !== '') queries.add(run);
      }
    }
    for (const keyword of place.keywords) queries.add(keyword);
  }

  const random = mulberry32(0x5eed);
  const hanPool = FIXTURE_INDEX.places
    .flatMap((place) => Array.from(place.name))
    .filter((character) => HAN.test(character));
  const pick = (): string => {
    const character = hanPool[Math.floor(random() * hanPool.length)];
    if (character === undefined) throw new Error('empty Han pool');
    return character;
  };
  const names = FIXTURE_INDEX.places.map((place) => Array.from(place.name));
  for (let count = 0; count < 200; count += 1) {
    const source = names[Math.floor(random() * names.length)];
    if (source === undefined) throw new Error('empty name list');
    const characters = [...source];
    const operation = Math.floor(random() * 3);
    if (operation === 0 && characters.length > 1) {
      characters.splice(Math.floor(random() * characters.length), 1);
    } else if (operation === 1) {
      characters.splice(Math.floor(random() * (characters.length + 1)), 0, pick());
    } else {
      characters[Math.floor(random() * characters.length)] = pick();
    }
    const query = characters.join('');
    if (refNormalize(query) !== '') queries.add(query);
  }
  return [...queries];
}

const QUERIES: readonly string[] = buildQueries();

const ORIGINS = [undefined, FIXTURE_ORIGIN] as const;

function optionsFor(origin: LatLng | undefined): { origin?: LatLng } {
  return origin === undefined ? {} : { origin };
}

function expectSamePlaces(actual: readonly PlaceHit[], expected: readonly PlaceHit[]): void {
  expect(actual.map((hit) => ({ id: hit.id, matchClass: hit.matchClass }))).toEqual(
    expected.map((hit) => ({ id: hit.id, matchClass: hit.matchClass })),
  );
  for (let index = 0; index < expected.length; index += 1) {
    const actualHit = actual[index];
    const expectedHit = expected[index];
    if (actualHit === undefined || expectedHit === undefined) {
      throw new Error('place hit lists differ in length');
    }
    if (expectedHit.distanceM === null) {
      expect(actualHit.distanceM, actualHit.id).toBeNull();
    } else {
      expect(actualHit.distanceM, actualHit.id).not.toBeNull();
      expect(
        Math.abs((actualHit.distanceM ?? 0) - expectedHit.distanceM),
        actualHit.id,
      ).toBeLessThanOrEqual(1e-6);
    }
  }
}

// ---------------------------------------------------------------------------
// Spec cases (§14).
// ---------------------------------------------------------------------------

describe('search matcher §14', () => {
  it('puts every 牛肉麵 place before other hits for ㄋㄖㄇ and tips 牛肉麵', () => {
    // Preconditions that make the case unambiguous: the run belongs only to
    // 牛肉麵 names, and each Han character yields exactly one initial symbol
    // (so the tip can be mapped back to characters).
    for (const place of FIXTURE_PLACES) {
      const hanCount = Array.from(place.name).filter((character) => HAN.test(character)).length;
      expect(Array.from(place.searchInitials), place.name).toHaveLength(hanCount);
      if (!place.name.includes('牛肉麵')) {
        expect(place.searchInitials.includes('ㄋㄖㄇ'), place.name).toBe(false);
      }
    }

    const result = search(FIXTURE_INDEX, 'ㄋㄖㄇ');
    const beefIds = new Set(
      FIXTURE_PLACES.filter((place) => place.name.includes('牛肉麵')).map((place) => place.id),
    );
    expect(result.bopomofo).toBe(true);
    expect(result.query).toBe('ㄋㄖㄇ');
    expect(result.tip).toEqual({ query: 'ㄋㄖㄇ', match: '牛肉麵' });
    expect(result.places.length).toBeGreaterThan(0);
    // No other place is a hit, so every 牛肉麵 hit precedes every other hit.
    expect(result.places.filter((hit) => !beefIds.has(hit.id))).toEqual([]);
    expect(result.places[0]?.id).toBe('p01');
    expect(result.places[0]?.matchClass).toBe('initials-prefix');
  });

  it('ranks 拉麵職人 first for ㄌㄇ', () => {
    // Precondition: exactly one fixture place has a prefix run ㄌㄇ.
    const prefixHits = FIXTURE_PLACES.filter((place) => place.searchInitials.startsWith('ㄌㄇ'));
    expect(prefixHits.map((place) => place.name)).toEqual(['拉麵職人']);

    const result = search(FIXTURE_INDEX, 'ㄌㄇ');
    expect(result.bopomofo).toBe(true);
    expect(result.places[0]?.id).toBe(
      FIXTURE_PLACES.find((place) => place.name === '拉麵職人')?.id,
    );
    expect(result.places[0]?.matchClass).toBe('initials-prefix');
  });

  it('matches every ramen place and the ramen cuisine for 拉麵', () => {
    const ramenPlaces = FIXTURE_PLACES.filter((place) => place.category === 'ramen');
    const namedPlaces = FIXTURE_PLACES.filter((place) => place.name.includes('拉麵'));
    const expectedIds = new Set([...ramenPlaces, ...namedPlaces].map((place) => place.id));

    const result = search(FIXTURE_INDEX, '拉麵');
    expect(result.places.length).toBeLessThanOrEqual(5);

    const actualIds = new Set(result.places.map((hit) => hit.id));
    expect([...actualIds].sort()).toEqual([...expectedIds].sort());
    for (const place of ramenPlaces) {
      expect(actualIds.has(place.id), place.name).toBe(true);
    }
    expect(result.cuisines[0]).toEqual({
      category: 'ramen',
      label: '拉麵',
      count: ramenPlaces.length,
    });
  });

  it('normalises simplified, full-width and case variants', () => {
    expect(search(FIXTURE_INDEX, '拉面')).toEqual(search(FIXTURE_INDEX, '拉麵'));
    expect(search(FIXTURE_INDEX, '牛肉面')).toEqual(search(FIXTURE_INDEX, '牛肉麵'));
    expect(search(FIXTURE_INDEX, 'MIA')).toEqual(search(FIXTURE_INDEX, 'mia'));
    expect(search(FIXTURE_INDEX, 'ＭＩＡ')).toEqual(search(FIXTURE_INDEX, 'mia'));
    expect(search(FIXTURE_INDEX, 'ＭＩＡ　的店')).toEqual(search(FIXTURE_INDEX, 'mia 的店'));
  });

  it('returns recent searches for an empty query', () => {
    const recent = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (const query of ['', '   ']) {
      expect(search(FIXTURE_INDEX, query, { recent })).toEqual({
        query: '',
        bopomofo: false,
        tip: null,
        places: [],
        cuisines: [],
        locations: [],
        recent: ['a', 'b', 'c', 'd', 'e'],
      });
    }
    expect(search(FIXTURE_INDEX, '', { recent: recent.slice(0, 2) }).recent).toEqual(['a', 'b']);
    expect(search(FIXTURE_INDEX, '').recent).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // Oracle and invariant tests.
  // -------------------------------------------------------------------------

  it('matches the brute-force reference for generated queries', () => {
    for (const query of QUERIES) {
      for (const origin of ORIGINS) {
        const actual = search(FIXTURE_INDEX, query, origin === undefined ? undefined : { origin });
        const expected = refSearch(FIXTURE_INDEX, query, optionsFor(origin));
        expectSamePlaces(actual.places, expected.places);
        expect(actual.query).toBe(expected.query);
        expect(actual.bopomofo).toBe(expected.bopomofo);
        expect(actual.tip).toEqual(expected.tip);
      }
    }
  });

  it('only applies fuzzy matching to queries of at least three code points', () => {
    // One edit from the 牛肉 substring of 牛肉麵, but only two characters.
    expect(search(FIXTURE_INDEX, '牛內').places).toEqual([]);

    const ramenMaster = FIXTURE_PLACES.find((place) => place.name === '拉麵職人');
    if (ramenMaster === undefined) throw new Error('fixture is missing 拉麵職人');
    // One edit from the 拉麵職 substring of 拉麵職人: three characters.
    const oneEdit = search(FIXTURE_INDEX, '拉麵直');
    expect(oneEdit.places.find((hit) => hit.id === ramenMaster.id)?.matchClass).toBe('fuzzy');

    // Two edits from 拉麵職: no fuzzy hit.
    expect(search(FIXTURE_INDEX, '拉牛直').places).toEqual([]);
  });

  it('ignores tone marks and spaces in 注音 queries and never treats a mixture as 注音', () => {
    const base = search(FIXTURE_INDEX, 'ㄋㄖㄇ');
    expect(base.bopomofo).toBe(true);
    expect(search(FIXTURE_INDEX, 'ㄋㄖˊㄇ')).toEqual(base);
    expect(search(FIXTURE_INDEX, 'ㄋ ㄖ ㄇ')).toEqual(base);

    const mixed = search(FIXTURE_INDEX, 'ㄋㄖㄇ牛肉');
    expect(mixed.bopomofo).toBe(false);
    for (const hit of mixed.places) {
      expect(hit.matchClass === 'initials' || hit.matchClass === 'initials-prefix').toBe(false);
    }
  });

  it('caps each section at the prefix of the full ordering', () => {
    for (const query of QUERIES) {
      const parts = refQuery(query);
      for (const origin of ORIGINS) {
        const actual = search(FIXTURE_INDEX, query, origin === undefined ? undefined : { origin });
        const fullPlaces = refPlaceHits(FIXTURE_INDEX, parts.query, parts.bopomofo, origin);
        expect(actual.places.length).toBeLessThanOrEqual(5);
        expectSamePlaces(
          actual.places,
          fullPlaces.slice(0, 5).map((entry) => entry.hit),
        );
      }
      const actual = search(FIXTURE_INDEX, query);
      expect(actual.cuisines.length).toBeLessThanOrEqual(3);
      expect(actual.cuisines).toEqual(
        refCuisineHits(FIXTURE_INDEX, parts.query, parts.bopomofo)
          .slice(0, 3)
          .map((entry) => entry.hit),
      );
      expect(actual.locations.length).toBeLessThanOrEqual(3);
      expect(actual.locations).toEqual(
        refLocationHits(FIXTURE_INDEX, parts.query, parts.bopomofo)
          .slice(0, 3)
          .map((entry) => entry.hit),
      );
    }
  });

  it('orders cuisines and locations like the reference', () => {
    // Precondition: at least four locations, two of which tie on openCount.
    expect(FIXTURE_LOCATIONS.length).toBeGreaterThanOrEqual(4);
    const openCountTally = new Map<number, number>();
    for (const location of FIXTURE_LOCATIONS) {
      openCountTally.set(location.openCount, (openCountTally.get(location.openCount) ?? 0) + 1);
    }
    expect([...openCountTally.values()].some((count) => count >= 2)).toBe(true);

    for (const query of QUERIES) {
      const parts = refQuery(query);
      const actual = search(FIXTURE_INDEX, query);
      expect(actual.cuisines).toEqual(
        refCuisineHits(FIXTURE_INDEX, parts.query, parts.bopomofo)
          .slice(0, 3)
          .map((entry) => entry.hit),
      );
      expect(actual.locations).toEqual(
        refLocationHits(FIXTURE_INDEX, parts.query, parts.bopomofo)
          .slice(0, 3)
          .map((entry) => entry.hit),
      );
    }
  });
});
