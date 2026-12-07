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

import { guestJoin, guestPreview } from '../../meals/guests';
import { publicProcedure, router } from '../init';

export const guestRouter = router({
  preview: publicProcedure
    .input(guestPreviewInputSchema)
    .output(guestPreviewOutputSchema)
    .query(({ ctx, input }) => guestPreview(ctx, input.token)),

  join: publicProcedure
    .input(guestJoinInputSchema)
    .output(guestJoinOutputSchema)
    .mutation(({ ctx, input }) => guestJoin(ctx, input.token, input.nickname)),
});
