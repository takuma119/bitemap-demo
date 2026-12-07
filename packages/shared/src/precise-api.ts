/**
 * Wire contracts for the `precise` router (`rules.md` §3.7,
 * `data-and-api.md` §2 `precise`): temporary precise-location sharing with
 * friends. A non-target never receives coordinates; a visible share carries
 * the sharer's identity and, unless inside their home zone, a position.
 */
import { z } from 'zod';

import { PRECISE_SHARE_MAX_TARGETS } from './constants';
import { acc, colour, displayName, hat, id, latLng, species } from './schemas';

/** The four share durations the sheet offers. */
export const preciseDuration = z.enum(['15m', '1h', 'meal', '8h']);

export type PreciseDuration = z.infer<typeof preciseDuration>;

/** `precise.start` input; a meal share names the meal and the others do not. */
export const preciseStartInput = z
  .object({
    friendIds: z.array(id).min(1).max(PRECISE_SHARE_MAX_TARGETS),
    duration: preciseDuration,
    mealId: id.optional(),
    consent: z.literal(true),
  })
  .refine((input) => (input.duration === 'meal') === (input.mealId !== undefined), {
    message: 'a meal share needs exactly one meal',
  });

export type PreciseStartInput = z.infer<typeof preciseStartInput>;

export const preciseStartOutput = z.object({
  shareId: id,
  endsAt: z.number().int(),
});

export type PreciseStartOutput = z.infer<typeof preciseStartOutput>;

/** One target of my share. */
export const preciseTargetSchema = z.object({ userId: id, displayName }).strict();

/** My own active share. */
export const preciseMineSchema = z
  .object({
    shareId: id,
    duration: preciseDuration,
    startedAt: z.number().int(),
    endsAt: z.number().int(),
    targets: z.array(preciseTargetSchema),
  })
  .strict();

export type PreciseMine = z.infer<typeof preciseMineSchema>;

/** A shared position; already rounded server-side. */
export const precisePositionSchema = z
  .object({
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
    at: z.number().int(),
  })
  .strict();

export type PrecisePosition = z.infer<typeof precisePositionSchema>;

/** A friend's share as I may see it. */
export const preciseVisibleSchema = z
  .object({
    sharerId: id,
    displayName,
    species,
    colour,
    hat: hat.nullable(),
    acc: acc.nullable(),
    endsAt: z.number().int(),
    position: precisePositionSchema.nullable(),
    privacyZone: z.boolean(),
  })
  .strict();

export type PreciseVisible = z.infer<typeof preciseVisibleSchema>;

/** `precise.active`: my share (if any) plus the shares visible to me. */
export const preciseActiveOutput = z.object({
  mine: preciseMineSchema.nullable(),
  visible: z.array(preciseVisibleSchema),
});

export type PreciseActiveOutput = z.infer<typeof preciseActiveOutput>;

/** `TRPCError.message` values the `precise` procedures throw. */
export const PRECISE_ERRORS = {
  notFriend: '只能分享給好友',
  tooNew: '成為好友未滿 24 小時，還不能分享',
  duplicate: '分享對象重複了',
  mealNotActive: '這個飯局已經結束了',
  consent: '請先勾選同意',
} as const;

export type PreciseError = (typeof PRECISE_ERRORS)[keyof typeof PRECISE_ERRORS];
