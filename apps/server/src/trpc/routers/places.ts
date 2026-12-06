import {
  haversineM,
  openState,
  placeFilters,
  walkMinutes,
  type HoursInterval,
  type LatLng,
} from '@bitemap/shared';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';

import { placeHours, placeStats, places, towns } from '../../db/schema';
import { mergeRouters, publicProcedure, router } from '../init';
import { placesBrowseRouter } from './places-browse';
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

      const filters = [eq(places.status, 'active')];
      if (input.bbox !== undefined) {
        filters.push(
          gte(places.lat, input.bbox.south),
          lte(places.lat, input.bbox.north),
          gte(places.lng, input.bbox.west),
          lte(places.lng, input.bbox.east),
        );
      } else if (town !== null) {
        filters.push(eq(places.townId, town.id));
      }

      const rows = ctx.h.db
        .select({
          id: places.id,
          name: places.name,
          category: places.category,
          lat: places.lat,
          lng: places.lng,
          score: placeStats.score,
          revisitRate: placeStats.revisitRate,
        })
        .from(places)
        .leftJoin(placeStats, eq(placeStats.placeId, places.id))
        .where(and(...filters))
        .orderBy(desc(placeStats.score), places.id)
        .limit(input.limit ?? 200)
        .all();

      const ids = rows.map((row) => row.id);
      const hourRows =
        ids.length === 0
          ? []
          : ctx.h.db.select().from(placeHours).where(inArray(placeHours.placeId, ids)).all();
      const hoursByPlace = new Map<string, HoursInterval[]>();
      for (const row of hourRows) {
        const list = hoursByPlace.get(row.placeId) ?? [];
        list.push({ weekday: row.weekday, openMin: row.openMin, closeMin: row.closeMin });
        hoursByPlace.set(row.placeId, list);
      }

      const origin: LatLng =
        point ??
        (town === null ? { lat: 0, lng: 0 } : { lat: town.centerLat, lng: town.centerLng });
      let openCount = 0;
      const items = rows.map((row) => {
        const state = openState(hoursByPlace.get(row.id) ?? [], now);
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
          score: row.score ?? 0,
          walkMin: walkMinutes(haversineM(origin, { lat: row.lat, lng: row.lng })),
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
);
