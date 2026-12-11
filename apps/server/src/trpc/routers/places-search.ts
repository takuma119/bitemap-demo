/**
 * Map-search procedures (WP2.5): §14 search and the recent-search list.
 */
import {
  RECENT_SEARCHES_LIMIT,
  RECENT_SEARCHES_SHOWN,
  clearRecentSearchInput,
  haversineM,
  recentSearchInput,
  searchInput,
  searchOutput,
  type LatLng,
} from '@bitemap/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { places, profiles, recentSearches, towns } from '../../db/schema';
import {
  PLACE_COLUMNS,
  loadPlaceExtras,
  placeMatches,
  summarisePlace,
  type PlaceRow,
} from '../../places/browse';
import { search } from '../../places/matcher';
import { buildSearchIndex } from '../../places/search-service';
import { publicProcedure, router, userProcedure } from '../init';

const okOutput = z.object({ ok: z.boolean() });

interface TownRow {
  id: string;
  slug: string;
  centerLat: number;
  centerLng: number;
}

function nearestTown(townRows: readonly TownRow[], point: LatLng): TownRow | null {
  let best: TownRow | null = null;
  let bestM = Number.POSITIVE_INFINITY;
  for (const town of townRows) {
    const distanceM = haversineM(point, { lat: town.centerLat, lng: town.centerLng });
    if (distanceM < bestM) {
      best = town;
      bestM = distanceM;
    }
  }
  return best;
}

export const placesSearchRouter = router({
  search: publicProcedure
    .input(searchInput)
    .output(searchOutput)
    .query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const townRows = ctx.h.db
        .select({
          id: towns.id,
          slug: towns.slug,
          centerLat: towns.centerLat,
          centerLng: towns.centerLng,
        })
        .from(towns)
        .all();
      const cycu = townRows.find((town) => town.slug === 'cycu') ?? townRows[0] ?? null;

      const origin: LatLng | null =
        input.lat !== undefined && input.lng !== undefined
          ? { lat: input.lat, lng: input.lng }
          : null;

      let town: TownRow | null = null;
      if (origin !== null) {
        town = nearestTown(townRows, origin);
      } else if (ctx.userId !== null) {
        const profile = ctx.h.db
          .select({ townId: profiles.townId })
          .from(profiles)
          .where(eq(profiles.userId, ctx.userId))
          .get();
        town = townRows.find((row) => row.id === profile?.townId) ?? null;
      }
      town ??= cycu;
      if (town === null) {
        return {
          query: '',
          bopomofo: false,
          tip: null,
          places: [],
          cuisines: [],
          locations: [],
          recent: [],
        };
      }

      let recent: string[] = [];
      if (ctx.userId !== null) {
        const rows = ctx.h.db
          .select({ query: recentSearches.query })
          .from(recentSearches)
          .where(eq(recentSearches.userId, ctx.userId))
          .orderBy(desc(recentSearches.createdAt), desc(sql`rowid`))
          .limit(RECENT_SEARCHES_SHOWN)
          .all();
        recent = rows.map((row) => row.query);
      }

      const index = buildSearchIndex(ctx.h, town.id, now);
      const result = search(index, input.q, origin === null ? { recent } : { origin, recent });

      const hitIds = result.places.map((hit) => hit.id);
      const rowsById = new Map<string, PlaceRow>();
      if (hitIds.length > 0) {
        const rows = ctx.h.db
          .select(PLACE_COLUMNS)
          .from(places)
          .where(inArray(places.id, hitIds))
          .all() as PlaceRow[];
        for (const row of rows) rowsById.set(row.id, row);
      }
      const extras = loadPlaceExtras(ctx.h, hitIds);
      const fallbackPoint: LatLng = { lat: town.centerLat, lng: town.centerLng };

      // Applied map filters narrow the place hits; cuisine/location
      // suggestions stay, and match-class order is preserved.
      const searchFilters = input.filters;
      const matchedHits =
        searchFilters === undefined
          ? result.places
          : result.places.filter((hit) => {
              const row = rowsById.get(hit.id);
              const extra = extras.get(hit.id);
              if (row === undefined || extra === undefined) return false;
              const distanceM = haversineM(origin ?? fallbackPoint, {
                lat: row.lat,
                lng: row.lng,
              });
              return placeMatches(row, extra, searchFilters, now, distanceM);
            });
      const placeItems = matchedHits.map((hit) => {
        const row = rowsById.get(hit.id);
        const extra = extras.get(hit.id);
        if (row === undefined || extra === undefined) throw new Error('search hit missing a place');
        const distanceM = haversineM(origin ?? fallbackPoint, { lat: row.lat, lng: row.lng });
        const summary = summarisePlace({ place: row, extras: extra, distanceM }, now, null);
        return { ...summary, matchClass: hit.matchClass };
      });

      const byLocationId = new Map(index.locations.map((location) => [location.id, location]));
      const locations = result.locations.map((hit) => {
        const location = byLocationId.get(hit.id);
        if (location === undefined) throw new Error('search location hit missing its index row');
        return {
          kind: hit.kind,
          id: hit.id,
          name: hit.name,
          lat: location.lat,
          lng: location.lng,
          openCount: hit.openCount,
        };
      });

      return {
        query: result.query,
        bopomofo: result.bopomofo,
        tip: result.tip,
        places: placeItems,
        cuisines: result.cuisines,
        locations,
        recent: result.recent,
      };
    }),

  recentSearches: userProcedure.output(z.array(z.string())).query(({ ctx }) => {
    const rows = ctx.h.db
      .select({ query: recentSearches.query })
      .from(recentSearches)
      .where(eq(recentSearches.userId, ctx.userId))
      .orderBy(desc(recentSearches.createdAt), desc(sql`rowid`))
      .limit(RECENT_SEARCHES_SHOWN)
      .all();
    return rows.map((row) => row.query);
  }),

  addRecentSearch: userProcedure
    .input(recentSearchInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const now = ctx.clock.now();
      const userId = ctx.userId;
      ctx.h.db.transaction((tx) => {
        tx.delete(recentSearches)
          .where(and(eq(recentSearches.userId, userId), eq(recentSearches.query, input.q)))
          .run();
        tx.insert(recentSearches).values({ userId, query: input.q, createdAt: now }).run();
        const rows = tx
          .select({ query: recentSearches.query })
          .from(recentSearches)
          .where(eq(recentSearches.userId, userId))
          .orderBy(desc(recentSearches.createdAt), desc(sql`rowid`))
          .all();
        const stale = rows.slice(RECENT_SEARCHES_LIMIT).map((row) => row.query);
        if (stale.length > 0) {
          tx.delete(recentSearches)
            .where(and(eq(recentSearches.userId, userId), inArray(recentSearches.query, stale)))
            .run();
        }
      });
      return { ok: true };
    }),

  clearRecentSearch: userProcedure
    .input(clearRecentSearchInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const where =
        input.q === undefined
          ? eq(recentSearches.userId, ctx.userId)
          : and(eq(recentSearches.userId, ctx.userId), eq(recentSearches.query, input.q));
      ctx.h.db.delete(recentSearches).where(where).run();
      return { ok: true };
    }),
});
