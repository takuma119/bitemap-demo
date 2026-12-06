/**
 * Duplicate detection for `places.create` (`rules.md` §21.1): active places
 * within `DUPLICATE_RADIUS_M` whose normalised name matches the new one.
 */
import {
  DUPLICATE_MAX_EDIT_DISTANCE,
  DUPLICATE_RADIUS_M,
  bboxAround,
  haversineM,
  type CuisineKey,
  type LatLng,
} from '@bitemap/shared';
import { and, eq, gte, lte } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { places } from '../db/schema';
import { normalizeQuery } from './matcher';

/** The duplicate key: normalised, whitespace-free name. */
export function dupKey(name: string): string {
  return normalizeQuery(name).replace(/\s/gu, '');
}

/** Levenshtein distance by code point. */
export function editDistance(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const substitution = (previous[j - 1] ?? 0) + (left[i - 1] === right[j - 1] ? 0 : 1);
      const insertion = (current[j - 1] ?? 0) + 1;
      const deletion = (previous[j] ?? 0) + 1;
      current[j] = Math.min(substitution, insertion, deletion);
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

/** True when the two names are equal, contain one another, or are close. */
export function namesDuplicate(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;
  return editDistance(a, b) <= DUPLICATE_MAX_EDIT_DISTANCE;
}

export interface DuplicateMatch {
  id: string;
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
  distanceM: number;
}

/** Active places near `point` whose name may duplicate `name`, nearest first. */
export function findDuplicates(
  h: DbHandle,
  name: string,
  point: LatLng,
  limit = 5,
): DuplicateMatch[] {
  const box = bboxAround(point, DUPLICATE_RADIUS_M);
  const rows = h.db
    .select({
      id: places.id,
      name: places.name,
      category: places.category,
      lat: places.lat,
      lng: places.lng,
    })
    .from(places)
    .where(
      and(
        eq(places.status, 'active'),
        gte(places.lat, box.minLat),
        lte(places.lat, box.maxLat),
        gte(places.lng, box.minLng),
        lte(places.lng, box.maxLng),
      ),
    )
    .all();

  const key = dupKey(name);
  const matches: DuplicateMatch[] = [];
  for (const row of rows) {
    const distanceM = haversineM(point, { lat: row.lat, lng: row.lng });
    if (distanceM > DUPLICATE_RADIUS_M) continue;
    if (!namesDuplicate(key, dupKey(row.name))) continue;
    matches.push({ ...row, distanceM });
  }
  matches.sort((a, b) => a.distanceM - b.distanceM || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return matches.slice(0, limit);
}
