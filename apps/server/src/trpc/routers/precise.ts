/**
 * Precise-share procedures (`rules.md` §3.7, `data-and-api.md` §2 `precise`):
 * temporary exact-location sharing with friends.
 */
import {
  okOutput,
  preciseActiveOutput,
  preciseStartInput,
  preciseStartOutput,
} from '@bitemap/shared';

import { preciseActive, startPreciseShare, stopPreciseShares } from '../../privacy/precise';
import { router, userProcedure } from '../init';

export const preciseRouter = router({
  active: userProcedure
    .output(preciseActiveOutput)
    .query(({ ctx }) =>
      preciseActive(
        ctx.h,
        ctx.presence,
        ctx.userId,
        Math.trunc(ctx.clock.now()),
        ctx.mockWorld ?? true,
      ),
    ),

  start: userProcedure
    .input(preciseStartInput)
    .output(preciseStartOutput)
    .mutation(({ ctx, input }) =>
      startPreciseShare({
        h: ctx.h,
        hub: ctx.hub,
        clock: ctx.clock,
        userId: ctx.userId,
        friendIds: input.friendIds,
        duration: input.duration,
        mockWorld: ctx.mockWorld ?? true,
        push: ctx.push ?? null,
        ...(input.mealId === undefined ? {} : { mealId: input.mealId }),
      }),
    ),

  stop: userProcedure
    .output(okOutput)
    .mutation(({ ctx }) => stopPreciseShares(ctx.h, ctx.hub, ctx.userId, ctx.clock.now())),
});
