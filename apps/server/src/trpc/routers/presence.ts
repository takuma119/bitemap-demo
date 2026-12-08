import {
  haversineM,
  id,
  presenceSnapshotInput,
  presenceSnapshotOutput,
  presenceUpdateOutput,
  type VisitSummary,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { acceptSpoofedFix, assertSpoofedFix } from '../../demo/demo';
import { buildSnapshot, loadViewer } from '../../privacy/assemble';
import { recordPreciseFix } from '../../privacy/precise';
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
  navPlaceId: id.nullish(),
});

interface TownRow {
  id: string;
  center_lat: number;
  center_lng: number;
  radius_m: number;
}

export const presenceRouter = router({
  /**
   * The map's social snapshot (`rules.md` §3). WP3.1 fills the privacy
   * engine behind it; the wire shape is fixed here.
   */
  snapshot: userProcedure
    .input(presenceSnapshotInput)
    .output(presenceSnapshotOutput)
    .query(({ ctx, input }) => {
      const keys = ctx.keys;
      if (keys === undefined) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'social keys unavailable',
        });
      }
      const now = ctx.clock.now();
      const viewer = loadViewer(ctx.h, ctx.presence, ctx.userId, now);
      return buildSnapshot({
        h: ctx.h,
        presence: ctx.presence,
        viewer,
        now,
        keys: { alias: keys.alias, ghost: keys.ghost, jitter: keys.jitter },
        mockWorld: ctx.mockWorld,
        bbox: input.bbox,
        townId: input.townId,
      });
    }),

  update: userProcedure
    .input(presenceUpdateInput)
    .output(presenceUpdateOutput)
    .mutation(({ ctx, input }) => {
      const now = ctx.clock.now();
      const point = { lat: input.lat, lng: input.lng };
      const spoofed = input.spoofed ?? false;
      if (spoofed) assertSpoofedFix(ctx.h, ctx.presence, ctx.userId, point, now, ctx.mockWorld);

      const result = ctx.presence.record(
        ctx.userId,
        {
          lat: input.lat,
          lng: input.lng,
          accuracy: input.accuracy,
          heading: input.heading ?? null,
          speed: input.speed ?? null,
          at: input.at,
          spoofed,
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
      if (spoofed) acceptSpoofedFix(ctx.h, ctx.presence, ctx.userId, point, now);
      recordPreciseFix({
        h: ctx.h,
        hub: ctx.hub,
        presence: ctx.presence,
        userId: ctx.userId,
        fix: { lat: input.lat, lng: input.lng, at: input.at },
        now,
      });

      const townRows = ctx.h.sqlite
        .prepare('SELECT id, center_lat, center_lng, radius_m FROM towns')
        .all() as TownRow[];
      let nearest: TownRow | null = null;
      let nearestM = Number.POSITIVE_INFINITY;
      for (const town of townRows) {
        const distanceM = haversineM(point, { lat: town.center_lat, lng: town.center_lng });
        if (distanceM < nearestM) {
          nearest = town;
          nearestM = distanceM;
        }
      }

      let visit: VisitSummary | null = null;
      if (ctx.visits !== undefined) {
        try {
          visit = ctx.visits.onFix(
            ctx.userId,
            { lat: input.lat, lng: input.lng, accuracy: input.accuracy, spoofed },
            input.navPlaceId ?? null,
            now,
          );
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('not implemented')) {
            ctx.req.log.debug({ err: error }, 'visits.onFix stub');
          } else {
            throw error;
          }
        }
      }

      const inTown = nearest !== null && nearestM <= nearest.radius_m * 2;
      return { townId: inTown && nearest !== null ? nearest.id : null, inTown, visit };
    }),
});
