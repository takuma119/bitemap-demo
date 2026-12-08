import { ROUTE_CACHE_DECIMALS, ROUTE_CACHE_TTL_MS, type Clock, type LatLng } from '@bitemap/shared';

import { realClock } from '../clock';
import type { ProviderRoute, RouteRequest } from './provider';

export interface RouteCacheOptions {
  clock?: Clock;
  ttlMs?: number;
  maxEntries?: number;
  decimals?: number;
}

interface CacheEntry {
  route: ProviderRoute;
  storedAt: number;
}

const DEFAULT_MAX_ENTRIES = 500;

function roundCoord(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return Number(fixed) === 0 ? (0).toFixed(decimals) : fixed;
}

function cacheKey(from: LatLng, to: LatLng, decimals: number): string {
  return (
    `${roundCoord(from.lat, decimals)},${roundCoord(from.lng, decimals)}|` +
    `${roundCoord(to.lat, decimals)},${roundCoord(to.lng, decimals)}`
  );
}

/**
 * In-memory TTL + bounded FIFO cache for successful walking routes (`rules.md` §10).
 */
export class RouteCache {
  private readonly clock: Clock;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly decimals: number;
  private readonly entries = new Map<string, CacheEntry>();

  constructor(opts: RouteCacheOptions = {}) {
    this.clock = opts.clock ?? realClock;
    this.ttlMs = opts.ttlMs ?? ROUTE_CACHE_TTL_MS;
    this.maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.decimals = opts.decimals ?? ROUTE_CACHE_DECIMALS;
  }

  get(req: RouteRequest): ProviderRoute | undefined {
    const key = cacheKey(req.from, req.to, this.decimals);
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (this.clock.now() - entry.storedAt >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.route;
  }

  set(req: RouteRequest, route: ProviderRoute): void {
    const key = cacheKey(req.from, req.to, this.decimals);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { route, storedAt: this.clock.now() });
  }

  get size(): number {
    return this.entries.size;
  }
}
