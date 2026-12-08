import { z } from 'zod';

import { TITLE_KEYS } from './catalogs';
import { acc, colour, cuisineKey, hat, id, species, tasteTag } from './schemas';

export const meCardInput = z
  .object({
    userId: id.optional(),
  })
  .optional();
export type MeCardInput = z.infer<typeof meCardInput>;

export const meCardStatsSchema = z.object({
  stamps: z.number().int().min(0),
  cuisines: z.number().int().min(0),
  meals: z.number().int().min(0),
});
export type MeCardStats = z.infer<typeof meCardStatsSchema>;

export const meCardOutput = z.object({
  userId: id,
  isMe: z.boolean(),
  displayName: z.string(),
  handle: z.string(),
  school: z.string().nullable(),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  level: z.number().int().min(1),
  titleKey: z.enum(TITLE_KEYS),
  tasteTags: z.array(tasteTag).max(3),
  stats: meCardStatsSchema,
});
export type MeCardOutput = z.infer<typeof meCardOutput>;

export const yearMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const meMonthRecapInput = z
  .object({
    month: yearMonthSchema.optional(),
  })
  .optional();
export type MeMonthRecapInput = z.infer<typeof meMonthRecapInput>;

export const meMonthRecapTopCuisineSchema = z.object({
  category: cuisineKey,
  count: z.number().int().min(1),
});
export type MeMonthRecapTopCuisine = z.infer<typeof meMonthRecapTopCuisineSchema>;

export const meMonthRecapOutput = z.object({
  month: yearMonthSchema,
  stamps: z.number().int().min(0),
  places: z.number().int().min(0),
  newPlaces: z.number().int().min(0),
  topCuisine: meMonthRecapTopCuisineSchema.nullable(),
  meals: z.number().int().min(0),
});
export type MeMonthRecapOutput = z.infer<typeof meMonthRecapOutput>;
