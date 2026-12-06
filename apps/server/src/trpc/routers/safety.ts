/**
 * Safety procedures (`rules.md` §5, `data-and-api.md` §2 `safety`). WP3.6
 * implements blocks and reports; the bodies still throw NOT_IMPLEMENTED.
 */
import {
  blockAddInput,
  blockListOutput,
  blockRemoveInput,
  okOutput,
  reportCreateInput,
  reportCreateOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

/** A stub body that keeps the procedure's type while the WP3.6 body is missing. */
function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const safetyRouter = router({
  blocks: router({
    list: userProcedure.output(blockListOutput).query(notImplemented),

    add: userProcedure.input(blockAddInput).output(okOutput).mutation(notImplemented),

    remove: userProcedure.input(blockRemoveInput).output(okOutput).mutation(notImplemented),
  }),

  reports: router({
    create: userProcedure
      .input(reportCreateInput)
      .output(reportCreateOutput)
      .mutation(notImplemented),
  }),
});
