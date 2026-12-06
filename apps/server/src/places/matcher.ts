/**
 * §14 pure search matcher: normalises a query and matches it against the
 * prebuilt place / cuisine / location index. Pure and clock-free.
 */
import {
  FUZZY_MAX_EDIT_DISTANCE,
  FUZZY_MIN_QUERY_CHARS,
  RECENT_SEARCHES_SHOWN,
  SEARCH_MAX_CUISINES,
  SEARCH_MAX_LOCATIONS,
  SEARCH_MAX_PLACES,
  haversineM,
  type CuisineKey,
  type LatLng,
} from '@bitemap/shared';
import { Converter, type ConverterFunction } from 'opencc-js';

export type MatchClass =
  'initials-prefix' | 'initials' | 'exact' | 'prefix' | 'substring' | 'keyword' | 'fuzzy';

export interface IndexPlace {
  id: string;
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
  searchName: string;
  searchInitials: string;
  keywords: readonly string[];
}

export interface IndexCuisineLabel {
  category: CuisineKey;
  label: string;
  initials: string;
}

export interface IndexLocation {
  kind: 'street' | 'zone' | 'spot';
  id: string;
  name: string;
  initials: string;
  lat: number;
  lng: number;
  openCount: number;
}

export interface SearchIndex {
  places: readonly IndexPlace[];
  cuisineLabels: readonly IndexCuisineLabel[];
  locations: readonly IndexLocation[];
}

export interface PlaceHit {
  id: string;
  matchClass: MatchClass;
  distanceM: number | null;
}

export interface CuisineHit {
  category: CuisineKey;
  label: string;
  count: number;
}

export interface LocationHit {
  kind: 'street' | 'zone' | 'spot';
  id: string;
  name: string;
  openCount: number;
}

export interface SearchResult {
  query: string;
  bopomofo: boolean;
  tip: { query: string; match: string } | null;
  places: PlaceHit[];
  cuisines: CuisineHit[];
  locations: LocationHit[];
  recent: string[];
}

const TONE_MARK = /[ˉˊˇˋ˙]/gu;
const BOPOMOFO_CHARACTER = /^[ㄅ-ㄯ]$/u;
const HAN = /\p{Script=Han}/u;

/** Built once at first use: the converter is expensive to construct. */
let converter: ConverterFunction | null = null;

function toTraditional(text: string): string {
  if (converter === null) converter = Converter({ from: 'cn', to: 'tw' });
  return converter(text);
}

/** NFKC, lowercase, trim, collapse whitespace, then Simplified → Traditional. */
export function normalizeQuery(q: string): string {
  const base = q.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  return toTraditional(base);
}

function stripTonesAndSpaces(value: string): string {
  return value.replace(TONE_MARK, '').replace(/\s/gu, '');
}

/** True when, after removing tones and spaces, every character is 注音. */
export function isBopomofoQuery(q: string): boolean {
  const body = Array.from(stripTonesAndSpaces(q));
  return body.length > 0 && body.every((character) => BOPOMOFO_CHARACTER.test(character));
}

/** Compares two strings by Unicode code point, then by length. */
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
function levenshtein(left: readonly string[], right: readonly string[]): number {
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

function matchPlaceClass(place: IndexPlace, query: string, bopomofo: boolean): MatchClass | null {
  if (bopomofo) {
    const runStart = place.searchInitials.indexOf(query);
    if (runStart < 0) return null;
    return runStart === 0 ? 'initials-prefix' : 'initials';
  }
  if (place.searchName === query) return 'exact';
  if (place.searchName.startsWith(query)) return 'prefix';
  if (place.searchName.includes(query)) return 'substring';
  if (place.keywords.some((keyword) => normalizeQuery(keyword).includes(query))) return 'keyword';
  if (Array.from(query).length >= FUZZY_MIN_QUERY_CHARS) {
    const target = Array.from(query);
    const name = Array.from(place.searchName);
    for (let start = 0; start < name.length; start += 1) {
      for (let end = start + 1; end <= name.length; end += 1) {
        // Levenshtein distance is at least the length difference.
        if (Math.abs(end - start - target.length) > FUZZY_MAX_EDIT_DISTANCE) continue;
        if (levenshtein(name.slice(start, end), target) <= FUZZY_MAX_EDIT_DISTANCE) {
          return 'fuzzy';
        }
      }
    }
  }
  return null;
}

interface RankedPlace {
  place: IndexPlace;
  hit: PlaceHit;
}

function placeHits(
  index: SearchIndex,
  query: string,
  bopomofo: boolean,
  origin: LatLng | undefined,
): RankedPlace[] {
  const ranked: RankedPlace[] = [];
  for (const place of index.places) {
    const matchClass = matchPlaceClass(place, query, bopomofo);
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

/** The Han characters of the best place whose initials form the first run. */
function tipMatch(place: IndexPlace, query: string): string {
  const runStart = place.searchInitials.indexOf(query);
  if (runStart < 0) return '';
  const characters: string[] = [];
  for (const character of place.name) if (HAN.test(character)) characters.push(character);
  return characters.slice(runStart, runStart + Array.from(query).length).join('');
}

interface RankedCuisine {
  hit: CuisineHit;
  rank: number;
}

function cuisineHits(index: SearchIndex, query: string, bopomofo: boolean): RankedCuisine[] {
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
  hit: LocationHit;
  rank: number;
}

function locationHits(index: SearchIndex, query: string, bopomofo: boolean): RankedLocation[] {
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
    if (left.hit.openCount !== right.hit.openCount) return right.hit.openCount - left.hit.openCount;
    return compareCodePoints(left.hit.name, right.hit.name);
  });
  return ranked;
}

export function search(
  index: SearchIndex,
  q: string,
  opts: { origin?: LatLng; recent?: readonly string[] } = {},
): SearchResult {
  const bopomofo = isBopomofoQuery(q);
  const normalized = bopomofo ? stripTonesAndSpaces(normalizeQuery(q)) : normalizeQuery(q);
  if (normalized === '') {
    return {
      query: '',
      bopomofo: false,
      tip: null,
      places: [],
      cuisines: [],
      locations: [],
      recent: (opts.recent ?? []).slice(0, RECENT_SEARCHES_SHOWN),
    };
  }

  const places = placeHits(index, normalized, bopomofo, opts.origin);
  const best = places[0];
  return {
    query: normalized,
    bopomofo,
    tip:
      bopomofo && best !== undefined
        ? { query: normalized, match: tipMatch(best.place, normalized) }
        : null,
    places: places.slice(0, SEARCH_MAX_PLACES).map((entry) => entry.hit),
    cuisines: cuisineHits(index, normalized, bopomofo)
      .slice(0, SEARCH_MAX_CUISINES)
      .map((entry) => entry.hit),
    locations: locationHits(index, normalized, bopomofo)
      .slice(0, SEARCH_MAX_LOCATIONS)
      .map((entry) => entry.hit),
    recent: [],
  };
}
