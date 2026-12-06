/**
 * Schema pieces shared by the contribution API (`contrib-api.ts`) and the
 * place detail (`places-api.ts`), so neither file has to import the other.
 * `rules.md` §21.
 */
import { z } from 'zod';

import { COMMENT_MAX_CHARS } from './constants';
import { acc, colour, crowdTag, hat, id, species } from './schemas';

/**
 * One weekly opening interval. `closeMin` runs past 1440 for a close after
 * midnight (§2).
 */
export const hoursIntervalInput = z
  .object({
    weekday: z.number().int().min(0).max(6),
    openMin: z.number().int().min(0).max(1439),
    closeMin: z.number().int().min(1).max(2880),
  })
  .refine((interval) => interval.closeMin > interval.openMin, 'closeMin must be after openMin');

export type HoursIntervalInput = z.infer<typeof hoursIntervalInput>;

/** A place's weekly hours: `null` = 不確定/unknown, `[]` = never open. */
export const weeklyHoursInput = z.array(hoursIntervalInput).max(28).nullable();

export type WeeklyHoursInput = z.infer<typeof weeklyHoursInput>;

/** One crowd tag's votes on a place (`rules.md` §21.3). */
export const crowdTagCount = z.object({
  key: crowdTag,
  votes: z.number().int().min(0),
  mine: z.boolean(),
  /** `votes ≥ CROWD_TAG_MIN_VOTES`: the tag shows on the card. */
  shown: z.boolean(),
});

export type CrowdTagCount = z.infer<typeof crowdTagCount>;

/** One comment on a place (§21.4), with its author's creature for the card. */
export const placeComment = z.object({
  id,
  text: z.string().max(COMMENT_MAX_CHARS),
  at: z.number().int(),
  name: z.string(),
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  isMe: z.boolean(),
  isFriend: z.boolean(),
});

export type PlaceComment = z.infer<typeof placeComment>;
