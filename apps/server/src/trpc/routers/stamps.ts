import {
  okOutput,
  stampsCommentInput,
  stampsCommentOutput,
  stampsNotifyInput,
  stampsPressInput,
  stampsSkipInput,
  stampsSwitchCandidatesInput,
  stampsSwitchCandidatesOutput,
  stampsSwitchPlaceInput,
  stampsVisitInput,
  stampsVisitOutput,
  visitSummarySchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { VisitService } from '../../visits/service';
import type { Context } from '../context';
import { router, userProcedure } from '../init';

function requireVisits(ctx: Pick<Context, 'visits'>): VisitService {
  if (ctx.visits === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'visits service unavailable',
    });
  }
  return ctx.visits;
}

export const stampsRouter = router({
  current: userProcedure.output(visitSummarySchema.nullable()).query(({ ctx }) => {
    return requireVisits(ctx).current(ctx.userId, ctx.clock.now());
  }),

  visit: userProcedure
    .input(stampsVisitInput)
    .output(stampsVisitOutput)
    .query(({ ctx, input }) => {
      return requireVisits(ctx).visit(ctx.userId, input.visitId, ctx.clock.now());
    }),

  press: userProcedure
    .input(stampsPressInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).press(ctx.userId, input.visitId, ctx.clock.now());
    }),

  skip: userProcedure
    .input(stampsSkipInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).skip(ctx.userId, input.visitId, ctx.clock.now());
    }),

  switchCandidates: userProcedure
    .input(stampsSwitchCandidatesInput)
    .output(stampsSwitchCandidatesOutput)
    .query(({ ctx, input }) => {
      return requireVisits(ctx).switchCandidates(ctx.userId, input.visitId, ctx.clock.now());
    }),

  switchPlace: userProcedure
    .input(stampsSwitchPlaceInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).switchPlace(
        ctx.userId,
        input.visitId,
        input.placeId,
        ctx.clock.now(),
      );
    }),

  comment: userProcedure
    .input(stampsCommentInput)
    .output(stampsCommentOutput)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).comment(ctx.userId, input.visitId, input.text, ctx.clock.now());
    }),

  notifyWhenCounted: userProcedure
    .input(stampsNotifyInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      requireVisits(ctx).notifyWhenCounted(ctx.userId, input.visitId);
      return { ok: true };
    }),
});
