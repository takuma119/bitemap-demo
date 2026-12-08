import {
  bitesCheckInResultSchema,
  bitesLedgerInputSchema,
  bitesLedgerPageSchema,
  bitesSummarySchema,
} from '@bitemap/shared';

import { bitesSummary, checkIn } from '../../rewards/checkin';
import { router, userProcedure } from '../init';

export const bitesRouter = router({
  summary: userProcedure.output(bitesSummarySchema).query(({ ctx }) => {
    return bitesSummary(ctx.h, ctx.userId, ctx.clock.now());
  }),
  checkIn: userProcedure.output(bitesCheckInResultSchema).mutation(({ ctx }) => {
    return checkIn(ctx.h, ctx.userId, ctx.clock.now());
  }),
  ledger: userProcedure
    .input(bitesLedgerInputSchema.optional())
    .output(bitesLedgerPageSchema)
    .query(({ ctx, input }) => {
      void ctx;
      void input;
      throw new Error('not implemented');
    }),
});
