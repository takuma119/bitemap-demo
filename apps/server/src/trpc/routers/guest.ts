/**
 * Guest-link procedures (`rules.md` §8.7, `data-and-api.md` §2 `guest`). A
 * public visitor previews and joins a meal through a share token; WP4.2 fixes
 * the contract only.
 */
import {
  guestJoinInputSchema,
  guestJoinOutputSchema,
  guestPreviewInputSchema,
  guestPreviewOutputSchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'WP4.2' });
}

export const guestRouter = router({
  preview: publicProcedure
    .input(guestPreviewInputSchema)
    .output(guestPreviewOutputSchema)
    .query(() => notImplemented()),

  join: publicProcedure
    .input(guestJoinInputSchema)
    .output(guestJoinOutputSchema)
    .mutation(() => notImplemented()),
});
