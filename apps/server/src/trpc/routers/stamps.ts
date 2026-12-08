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

import { router, userProcedure } from '../init';

export const stampsRouter = router({
  current: userProcedure.output(visitSummarySchema.nullable()).query(() => {
    throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: stamps.current' });
  }),

  visit: userProcedure
    .input(stampsVisitInput)
    .output(stampsVisitOutput)
    .query(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: stamps.visit' });
    }),

  press: userProcedure
    .input(stampsPressInput)
    .output(visitSummarySchema)
    .mutation(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: stamps.press' });
    }),

  skip: userProcedure
    .input(stampsSkipInput)
    .output(visitSummarySchema)
    .mutation(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: stamps.skip' });
    }),

  switchCandidates: userProcedure
    .input(stampsSwitchCandidatesInput)
    .output(stampsSwitchCandidatesOutput)
    .query(() => {
      throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: 'not implemented: stamps.switchCandidates',
      });
    }),

  switchPlace: userProcedure
    .input(stampsSwitchPlaceInput)
    .output(visitSummarySchema)
    .mutation(() => {
      throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: 'not implemented: stamps.switchPlace',
      });
    }),

  comment: userProcedure
    .input(stampsCommentInput)
    .output(stampsCommentOutput)
    .mutation(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: stamps.comment' });
    }),

  notifyWhenCounted: userProcedure
    .input(stampsNotifyInput)
    .output(okOutput)
    .mutation(() => {
      throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: 'not implemented: stamps.notifyWhenCounted',
      });
    }),
});
