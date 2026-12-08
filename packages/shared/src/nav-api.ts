import { z } from 'zod';

import { id, latLng } from './schemas';

export const navStepSchema = z.object({
  maneuver: z.string().max(32),
  modifier: z.string().max(32).nullable(),
  street: z.string().nullable(),
  distanceM: z.number().min(0),
  durationS: z.number().min(0),
  location: latLng,
  textZh: z.string(),
});
export type NavStep = z.infer<typeof navStepSchema>;

export const navRouteInput = z.object({
  from: latLng,
  to: latLng,
  placeId: id.optional(),
  placeName: z.string().max(60).optional(),
});
export type NavRouteInput = z.infer<typeof navRouteInput>;

export const navRouteOutput = z.object({
  coords: z.array(latLng).min(2),
  distanceM: z.number(),
  durationS: z.number(),
  steps: z.array(navStepSchema),
  fallback: z.boolean(),
});
export type NavRouteOutput = z.infer<typeof navRouteOutput>;
