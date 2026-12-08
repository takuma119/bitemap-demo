import { haversineM, openState, placeFilters, walkMinutes, type LatLng } from '@bitemap/shared';
import { and, eq, gte, lte } from 'drizzle-orm';
import { z } from 'zod';

import { places, towns } from '../../db/schema';
import { PLACE_COLUMNS, loadPlaceExtras, placeMatches, type PlaceRow } from '../../places/browse';
import { mergeRouters, publicProcedure, router } from '../init';
import { placesBrowseRouter } from './places-browse';
import { placesContribRouter } from './places-contrib';
import { placesDiceRouter } from './places-dice';
import { placesPhotosRouter } from './places-photos';
import { placesSearchRouter } from './places-search';

const bboxInput = z.object({
  south: z.number().min(-90).max(90),
  west: z.number().min(-180).max(180),
  north: z.number().min(-90).max(90),
  east: z.number().min(-180).max(180),
});

/** The map's place query: bbox or town scoped, with current open state. */
export const forMapInput = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  bbox: bboxInput.optional(),
  townId: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
  /** §15.1 filters; accepted now, applied by WP2.4. */
  filters: placeFilters.optional(),
});

interface TownRow {
  id: string;
  slug: string;
  name: string;
  short: string;
  centerLat: number;
  centerLng: number;
  radiusM: number;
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

function townDistanceM(town: TownRow, point: LatLng): number {
  return haversineM(point, { lat: town.centerLat, lng: town.centerLng });
}

/**
 * The public `places` API: `forMap` here plus the WP2.4 browse and WP2.5
 * search procedures, so neither work package edits this file again.
 */
export const placesRouter = mergeRouters(
  router({
    forMap: publicProcedure.input(forMapInput).query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const townRows = ctx.h.db.select().from(towns).all();
      const point =
        input.lat !== undefined && input.lng !== undefined
          ? { lat: input.lat, lng: input.lng }
          : null;

      const explicitTown =
        input.townId === undefined
          ? null
          : (townRows.find((town) => town.id === input.townId) ??
            townRows.find((town) => town.slug === input.townId) ??
            null);
      const nearest = point === null ? null : nearestTown(townRows, point);
      const cycu = townRows.find((town) => town.slug === 'cycu') ?? townRows[0] ?? null;
      const town = explicitTown ?? nearest ?? cycu;

      const where = [eq(places.status, 'active')];
      if (input.bbox !== undefined) {
        where.push(
          gte(places.lat, input.bbox.south),
          lte(places.lat, input.bbox.north),
          gte(places.lng, input.bbox.west),
          lte(places.lng, input.bbox.east),
        );
      } else if (town !== null) {
        where.push(eq(places.townId, town.id));
      }

      const rows = ctx.h.db
        .select(PLACE_COLUMNS)
        .from(places)
        .where(and(...where))
        .all() as PlaceRow[];
      const extras = loadPlaceExtras(
        ctx.h,
        rows.map((row) => row.id),
      );

      const origin: LatLng =
        point ??
        (town === null ? { lat: 0, lng: 0 } : { lat: town.centerLat, lng: town.centerLng });

      const ranked: Array<{
        row: PlaceRow;
        entry: NonNullable<ReturnType<typeof extras.get>>;
        distanceM: number;
      }> = [];
      for (const row of rows) {
        const entry = extras.get(row.id);
        if (entry === undefined) continue;
        const distanceM = haversineM(origin, { lat: row.lat, lng: row.lng });
        if (
          input.filters !== undefined &&
          !placeMatches(row, entry, input.filters, now, distanceM)
        ) {
          continue;
        }
        ranked.push({ row, entry, distanceM });
      }
      ranked.sort((a, b) => {
        const scoreDelta = (b.entry.stats?.score ?? 0) - (a.entry.stats?.score ?? 0);
        if (scoreDelta !== 0) return scoreDelta;
        return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0;
      });
      ranked.splice(input.limit ?? 200);

      let openCount = 0;
      const items = ranked.map(({ row, entry, distanceM }) => {
        const state = openState(entry.hours, now);
        const open = state?.open ?? false;
        if (open) openCount += 1;
        return {
          id: row.id,
          name: row.name,
          category: row.category,
          lat: row.lat,
          lng: row.lng,
          open,
          closesAt: state?.closesAt ?? null,
          score: entry.stats?.score ?? 0,
          walkMin: walkMinutes(distanceM),
        };
      });

      const inTown =
        point !== null && nearest !== null && townDistanceM(nearest, point) <= nearest.radiusM * 2;

      return {
        town:
          town === null
            ? null
            : {
                id: town.id,
                slug: town.slug,
                name: town.name,
                short: town.short,
                centerLat: town.centerLat,
                centerLng: town.centerLng,
                radiusM: town.radiusM,
              },
        inTown,
        openCount,
        items,
      };
    }),
  }),
  placesBrowseRouter,
  placesSearchRouter,
  placesDiceRouter,
  placesContribRouter,
  placesPhotosRouter,
);
