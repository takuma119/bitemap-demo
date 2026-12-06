import { haversineM } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { router, userProcedure } from '../init';

/** `data-and-api.md` §2 presence.update input. */
export const presenceUpdateInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0),
  heading: z.number().nullable().optional(),
  speed: z.number().nullable().optional(),
  at: z.number().int(),
  spoofed: z.boolean().optional(),
});

interface TownRow {
  id: string;
  center_lat: number;
  center_lng: number;
  radius_m: number;
}

export const presenceRouter = router({
  update: userProcedure.input(presenceUpdateInput).mutation(({ ctx, input }) => {
    const now = ctx.clock.now();
    const result = ctx.presence.record(
      ctx.userId,
      {
        lat: input.lat,
        lng: input.lng,
        accuracy: input.accuracy,
        heading: input.heading ?? null,
        speed: input.speed ?? null,
        at: input.at,
        spoofed: input.spoofed ?? false,
      },
      now,
    );
    if (!result.accepted) {
      throw new TRPCError({
        code: 'TOO_MANY_REQUESTS',
        message: 'presence.update is limited to one fix per 5 seconds',
        cause: { retryAfterMs: result.retryAfterMs },
      });
    }

    const townRows = ctx.h.sqlite
      .prepare('SELECT id, center_lat, center_lng, radius_m FROM towns')
      .all() as TownRow[];
    const point = { lat: input.lat, lng: input.lng };
    let nearest: TownRow | null = null;
    let nearestM = Number.POSITIVE_INFINITY;
    for (const town of townRows) {
      const distanceM = haversineM(point, { lat: town.center_lat, lng: town.center_lng });
      if (distanceM < nearestM) {
        nearest = town;
        nearestM = distanceM;
      }
    }

    const inTown = nearest !== null && nearestM <= nearest.radius_m * 2;
    return { townId: inTown && nearest !== null ? nearest.id : null, inTown };
  }),
});
