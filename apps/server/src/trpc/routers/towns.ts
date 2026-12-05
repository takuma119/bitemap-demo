import { haversineM } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

import { towns, townSpots, townZones } from '../../db/schema';
import { publicProcedure, router } from '../init';

const nearestInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const townsRouter = router({
  nearest: publicProcedure.input(nearestInput).query(({ ctx, input }) => {
    const here = { lat: input.lat, lng: input.lng };
    const rows = ctx.h.db.select().from(towns).all();
    const first = rows[0];
    if (first === undefined) return null;

    let best = first;
    let bestDistance = haversineM(here, { lat: first.centerLat, lng: first.centerLng });
    for (const row of rows.slice(1)) {
      const distance = haversineM(here, { lat: row.centerLat, lng: row.centerLng });
      if (distance < bestDistance) {
        best = row;
        bestDistance = distance;
      }
    }

    return {
      town: {
        id: best.id,
        slug: best.slug,
        name: best.name,
        short: best.short,
        districtLabel: best.districtLabel,
        centerLat: best.centerLat,
        centerLng: best.centerLng,
        radiusM: best.radiusM,
      },
      distanceM: bestDistance,
      inTown: bestDistance <= best.radiusM * 2,
    };
  }),

  get: publicProcedure.input(z.object({ id: z.string().min(1) })).query(({ ctx, input }) => {
    const town = ctx.h.db.select().from(towns).where(eq(towns.id, input.id)).get();
    if (town === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'town not found' });
    }
    const zones = ctx.h.db
      .select()
      .from(townZones)
      .where(eq(townZones.townId, town.id))
      .orderBy(asc(townZones.createdAt))
      .all();
    const spots = ctx.h.db
      .select()
      .from(townSpots)
      .where(eq(townSpots.townId, town.id))
      .orderBy(asc(townSpots.sort))
      .all();
    return { town, zones, spots };
  }),
});
