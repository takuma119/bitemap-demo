/**
 * Demo location and clock (`rules.md` §18, `data-and-api.md` §2 `demo`).
 */
import {
  demoSetClockSpeedInput,
  demoSetClockSpeedOutput,
  demoSetLocationInput,
  demoSetLocationOutput,
  demoState,
} from '@bitemap/shared';

import { demoState as readDemoState, setDemoClockSpeed, setDemoLocation } from '../../demo/demo';
import { router, userProcedure } from '../init';

export const demoRouter = router({
  /** The settings rows: whether 示範位置 is available, its state and the spots. */
  get: userProcedure
    .output(demoState)
    .query(({ ctx }) => readDemoState(ctx.h, ctx.userId, ctx.mockWorld)),

  setLocation: userProcedure
    .input(demoSetLocationInput)
    .output(demoSetLocationOutput)
    .mutation(({ ctx, input }) =>
      setDemoLocation(ctx.h, ctx.presence, ctx.userId, ctx.clock.now(), ctx.mockWorld, input),
    ),

  setClockSpeed: userProcedure
    .input(demoSetClockSpeedInput)
    .output(demoSetClockSpeedOutput)
    .mutation(({ ctx, input }) =>
      setDemoClockSpeed(ctx.h, ctx.userId, ctx.clock.now(), ctx.mockWorld, input.x),
    ),
});
