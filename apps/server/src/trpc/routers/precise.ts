/**
 * Precise-share procedures (`rules.md` §3.7, `data-and-api.md` §2 `precise`):
 * temporary exact-location sharing with friends. WP3.7 implements the bodies.
 */
import {
  okOutput,
  preciseActiveOutput,
  preciseStartInput,
  preciseStartOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const preciseRouter = router({
  active: userProcedure.output(preciseActiveOutput).query(notImplemented),

  start: userProcedure.input(preciseStartInput).output(preciseStartOutput).mutation(notImplemented),

  stop: userProcedure.output(okOutput).mutation(notImplemented),
});
