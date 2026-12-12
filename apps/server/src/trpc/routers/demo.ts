/**
 * Demo location and clock (`rules.md` §18, `data-and-api.md` §2 `demo`).
 */
import {
  demoResetScenarioOutput,
  demoSetClockSpeedInput,
  demoSetClockSpeedOutput,
  demoSetLocationInput,
  demoSetLocationOutput,
  demoState,
} from '@bitemap/shared';

import {
  demoState as readDemoState,
  resetDemoScenario,
  setDemoClockSpeed,
  setDemoLocation,
} from '../../demo/demo';
import { router, userProcedure } from '../init';

export const demoRouter = router({
  /** The settings rows: whether 示範位置 is available, its state and the spots. */
  get: userProcedure
    .output(demoState)
    .query(({ ctx }) => readDemoState(ctx.h, ctx.userId, ctx.mockWorld, Boolean(ctx.demoScenario))),

  setLocation: userProcedure
    .input(demoSetLocationInput)
    .output(demoSetLocationOutput)
    .mutation(({ ctx, input }) =>
      setDemoLocation(
        ctx.h,
        ctx.presence,
        ctx.userId,
        ctx.clock.now(),
        ctx.mockWorld,
        input,
        Boolean(ctx.demoScenario),
      ),
    ),

  setClockSpeed: userProcedure
    .input(demoSetClockSpeedInput)
    .output(demoSetClockSpeedOutput)
    .mutation(({ ctx, input }) =>
      setDemoClockSpeed(ctx.h, ctx.userId, ctx.clock.now(), ctx.mockWorld, input.x),
    ),

  /**
   * Stage-demo 1-tap reset (staging only, `DEMO_SCENARIO=on`): restores the
   * pristine scenario so a rehearsal can restart from `/settings` without
   * losing the signed-in session.
   */
  resetScenario: userProcedure
    .output(demoResetScenarioOutput)
    .mutation(({ ctx }) =>
      resetDemoScenario(ctx.h, ctx.presence, ctx.clock.now(), Boolean(ctx.demoScenario)),
    ),
});
