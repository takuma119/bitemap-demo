/**
 * Wire contracts for the `intents` router (`rules.md` §7,
 * `data-and-api.md` §2 `intents`): my open 想約飯 intent.
 */
import { z } from 'zod';

import { INTENT_MAX_SEATS, INTENT_MIN_SEATS } from './constants';
import { foodKey, id } from './schemas';

/** Who may see an intent: strangers nearby, or friends only. */
export const INTENT_AUDIENCES = ['nearby', 'friends'] as const;

export type IntentAudience = (typeof INTENT_AUDIENCES)[number];

export const intentAudience = z.enum(INTENT_AUDIENCES);

/** `intents.upsert` input. */
export const intentUpsertInput = z.object({
  foodKey,
  untilAt: z.number().int(),
  seats: z.number().int().min(INTENT_MIN_SEATS).max(INTENT_MAX_SEATS),
  audience: intentAudience,
});

export type IntentUpsertInput = z.infer<typeof intentUpsertInput>;

/** My own active intent; the wire format carries no other identity. */
export const myIntentSchema = z
  .object({
    id,
    foodKey,
    untilAt: z.number().int(),
    seats: z.number().int().min(INTENT_MIN_SEATS).max(INTENT_MAX_SEATS),
    audience: intentAudience,
    createdAt: z.number().int(),
  })
  .strict();

export type MyIntent = z.infer<typeof myIntentSchema>;

/** `intents.mine` result: the active intent, or `null`. */
export const intentMineOutput = myIntentSchema.nullable();

export type IntentMineOutput = z.infer<typeof intentMineOutput>;

export const intentUpsertOutput = myIntentSchema;

export type IntentUpsertOutput = z.infer<typeof intentUpsertOutput>;

/** `TRPCError.message` values the `intents` procedures throw. */
export const INTENT_ERRORS = {
  untilInvalid: '時間要選 15 分鐘後到 22:45 之間',
  night: '深夜不能開想約飯',
} as const;

export type IntentError = (typeof INTENT_ERRORS)[keyof typeof INTENT_ERRORS];
