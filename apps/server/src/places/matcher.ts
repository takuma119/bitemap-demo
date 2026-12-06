/**
 * §14 pure search matcher: normalises a query and matches it against the
 * prebuilt place / cuisine / location index.
 *
 * The implementation lands in a later work package; the types below are the
 * agreed interface and every function throws until then.
 */
import type { CuisineKey, LatLng } from '@bitemap/shared';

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

export function normalizeQuery(q: string): string {
  void q;
  throw new Error('not implemented');
}

export function isBopomofoQuery(q: string): boolean {
  void q;
  throw new Error('not implemented');
}

export function search(
  index: SearchIndex,
  q: string,
  opts?: { origin?: LatLng; recent?: readonly string[] },
): SearchResult {
  void index;
  void q;
  void opts;
  throw new Error('not implemented');
}
