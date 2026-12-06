/**
 * §17 dice. WP2.6 implements it; the stub fixes the wire contract.
 */
import { diceInput, diceOutput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router } from '../init';

export const placesDiceRouter = router({
  dice: publicProcedure
    .input(diceInput)
    .output(diceOutput)
    .query(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
    }),
});
