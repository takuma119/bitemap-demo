/**
 * Wire contracts for the demo location and clock (`rules.md` §18,
 * `data-and-api.md` §2 `demo`). WP2.8 implements the client joystick; the
 * server procedures land with it.
 */
import { z } from 'zod';

import { latLng } from './schemas';

/**
 * Turning the demo position on names either a town spot or a point; turning it
 * off names neither.
 */
export const demoSetLocationInput = z
  .object({
    on: z.boolean(),
    spotId: z.string().optional(),
    lat: latLng.shape.lat.optional(),
    lng: latLng.shape.lng.optional(),
  })
  .refine((input) => {
    if (!input.on) return true;
    const bySpot = input.spotId !== undefined;
    const byPoint = input.lat !== undefined || input.lng !== undefined;
    if (bySpot && byPoint) return false;
    if (bySpot) return true;
    return input.lat !== undefined && input.lng !== undefined;
  }, 'give exactly one of spotId or lat+lng when turning the demo position on');

export type DemoSetLocationInput = z.infer<typeof demoSetLocationInput>;

/** The settings screen's view of 示範位置 and 計時加快. */
export const demoState = z.object({
  available: z.boolean(),
  /** True only on a `DEMO_SCENARIO=on` staging deployment, where the 1-tap scenario reset exists. */
  scenarioAvailable: z.boolean(),
  on: z.boolean(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  spotName: z.string().nullable(),
  clockSpeed: z.union([z.literal(1), z.literal(16)]),
  spots: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      lat: latLng.shape.lat,
      lng: latLng.shape.lng,
    }),
  ),
});

export type DemoState = z.infer<typeof demoState>;

/** `demo.setLocation` result. */
export const demoSetLocationOutput = demoState;

export type DemoSetLocationOutput = z.infer<typeof demoSetLocationOutput>;

/** `demo.setClockSpeed` input: ×1 or the demo ×16 (§18). */
export const demoSetClockSpeedInput = z.object({
  x: z.union([z.literal(1), z.literal(16)]),
});

export type DemoSetClockSpeedInput = z.infer<typeof demoSetClockSpeedInput>;

/** `demo.setClockSpeed` result: the speed now in force. */
export const demoSetClockSpeedOutput = demoSetClockSpeedInput;

export type DemoSetClockSpeedOutput = z.infer<typeof demoSetClockSpeedOutput>;

/** `demo.resetScenario` result: the stage-demo scenario was restored to its pristine state. */
export const demoResetScenarioOutput = z.object({
  ok: z.literal(true),
  scenarioAvailable: z.literal(true),
});

export type DemoResetScenarioOutput = z.infer<typeof demoResetScenarioOutput>;
