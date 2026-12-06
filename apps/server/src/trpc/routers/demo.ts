/**
 * Demo location and clock (`rules.md` §18, `data-and-api.md` §2 `demo`).
 * WP2.8 implements them; the stubs fix the wire contract.
 */
import {
  demoSetClockSpeedInput,
  demoSetClockSpeedOutput,
  demoSetLocationInput,
  demoSetLocationOutput,
  demoState,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const demoRouter = router({
  /** The settings rows: whether 示範位置 is available, its state and the spots. */
  get: userProcedure.output(demoState).query(() => notImplemented()),

  setLocation: userProcedure
    .input(demoSetLocationInput)
    .output(demoSetLocationOutput)
    .mutation(() => notImplemented()),

  setClockSpeed: userProcedure
    .input(demoSetClockSpeedInput)
    .output(demoSetClockSpeedOutput)
    .mutation(() => notImplemented()),
});
