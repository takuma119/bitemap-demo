/**
 * Map-browse procedures (WP2.4): nearby list, place detail, today's picks,
 * favourite and report. Bodies land in WP2.4; the schemas fix the client types.
 */
import {
  favoriteInput,
  nearbyInput,
  nearbyOutput,
  placeDetail,
  placeGetInput,
  placeReportInput,
  picksInput,
  picksOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { publicProcedure, router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const placesBrowseRouter = router({
  nearby: publicProcedure
    .input(nearbyInput)
    .output(nearbyOutput)
    .query(() => notImplemented()),

  get: publicProcedure
    .input(placeGetInput)
    .output(placeDetail)
    .query(() => notImplemented()),

  picks: publicProcedure
    .input(picksInput)
    .output(picksOutput)
    .query(() => notImplemented()),

  favorite: userProcedure
    .input(favoriteInput)
    .output(z.object({ ok: z.boolean() }))
    .mutation(() => notImplemented()),

  report: userProcedure
    .input(placeReportInput)
    .output(z.object({ ok: z.boolean() }))
    .mutation(() => notImplemented()),
});
