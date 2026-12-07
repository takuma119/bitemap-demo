/**
 * Intent procedures (`rules.md` §7, `data-and-api.md` §2 `intents`): my open
 * 想約飯 intent. WP3.2 implements the bodies; every stub throws
 * NOT_IMPLEMENTED so the contracts can be built against now.
 */
import { intentMineOutput, intentUpsertInput, intentUpsertOutput, okOutput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const intentsRouter = router({
  mine: userProcedure.output(intentMineOutput).query(notImplemented),

  upsert: userProcedure
    .input(intentUpsertInput)
    .output(intentUpsertOutput)
    .mutation(notImplemented),

  end: userProcedure.output(okOutput).mutation(notImplemented),
});
