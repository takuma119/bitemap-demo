/** Formatting and origin helpers shared by the WP2.4 browse screens. */
import { CUISINES } from '@bitemap/shared';
import type { CuisineKey } from '@bitemap/shared';

import { DEFAULT_MAP_CENTER } from '../../map/cameras';
import type { MapEngine } from '../../map/MapContext';

/**
 * The point a browse query asks about: the settled fix, else my latest fix,
 * else the town centre. Preferring the settled fix keeps browse queries off
 * the raw GPS jitter that arrives every few seconds.
 */
export function browseOrigin(engine: MapEngine | null): { lat: number; lng: number } {
  const point = engine?.settledFix ?? engine?.fix;
  if (point !== null && point !== undefined) {
    return { lat: point.lat, lng: point.lng };
  }
  if (engine?.town !== null && engine?.town !== undefined) {
    return { lat: engine.town.centerLat, lng: engine.town.centerLng };
  }
  return { lat: DEFAULT_MAP_CENTER.lat, lng: DEFAULT_MAP_CENTER.lng };
}

/** A cuisine key as v5 spells it (拉麵, 甜點 …). */
export function cuisineZh(category: CuisineKey): string {
  return CUISINES.find((entry) => entry.key === category)?.zh ?? category;
}

/** `$150–250`, `$140 內` when only the maximum is known, else null. */
export function priceLabel(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return `$${min}–${max}`;
  if (max !== null) return `$${max} 內`;
  if (min !== null) return `$${min} 起`;
  return null;
}

/** `1.9k` for counts ≥ 1,000, as v5 prints them. */
export function formatRatingCount(count: number): string {
  if (count < 1000) return String(count);
  return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`;
}

/** The second list line: cuisine · price · revisit, omitting unknown parts. */
export function placeMeta(
  category: CuisineKey,
  priceMin: number | null,
  priceMax: number | null,
): string {
  const parts = [cuisineZh(category)];
  const price = priceLabel(priceMin, priceMax);
  if (price !== null) parts.push(price);
  return parts.join(' · ');
}
