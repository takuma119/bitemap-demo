/**
 * Wire contracts for user contributions (`rules.md` §21, `data-and-api.md` §2
 * `places`): add, edit, confirm hours, history, revert, remove, crowd-tag votes
 * and comments. WP2.2 implements the procedures; WP2.7 fills tags and comments.
 */
import { z } from 'zod';

import {
  COMMENTS_PAGE_SIZE,
  EDIT_HISTORY_LIMIT,
  PLACE_NAME_MAX_CHARS,
  PLACE_NOTE_MAX_CHARS,
} from './constants';
import { crowdTagCount, hoursIntervalInput, placeComment, weeklyHoursInput } from './contrib-base';
import { crowdTag, cuisineKey, id, latLng, placeEditField } from './schemas';

/** `places.create` input (`rules.md` §21.1). */
export const placeCreateInput = z
  .object({
    name: z.string().trim().min(1).max(PLACE_NAME_MAX_CHARS),
    category: cuisineKey,
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
    priceMin: z.number().int().min(0).max(10_000).optional(),
    priceMax: z.number().int().min(0).max(10_000).optional(),
    hours: weeklyHoursInput.optional(),
    note: z.string().trim().max(PLACE_NOTE_MAX_CHARS).optional(),
    force: z.boolean().optional(),
  })
  .refine(
    (input) =>
      input.priceMin === undefined ||
      input.priceMax === undefined ||
      input.priceMin <= input.priceMax,
    'priceMin must not exceed priceMax',
  );

export type PlaceCreateInput = z.infer<typeof placeCreateInput>;

/** One place the new place may duplicate (§21.1). */
export const duplicateCandidate = z.object({
  id,
  name: z.string(),
  category: cuisineKey,
  lat: latLng.shape.lat,
  lng: latLng.shape.lng,
  distanceM: z.number().min(0),
});

export type DuplicateCandidate = z.infer<typeof duplicateCandidate>;

/** `places.create` result: the new place, or the duplicates to confirm first. */
export const placeCreateOutput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('created'),
    id,
    name: z.string(),
    lat: latLng.shape.lat,
    lng: latLng.shape.lng,
  }),
  z.object({
    kind: z.literal('duplicates'),
    duplicates: z.array(duplicateCandidate).min(1).max(5),
  }),
]);

export type PlaceCreateOutput = z.infer<typeof placeCreateOutput>;

/** A place's lifecycle as the API shows it: 歇業 is `closed`. */
export const placeStatusInput = z.enum(['active', 'closed']);

export type PlaceStatusInput = z.infer<typeof placeStatusInput>;

/** `places.edit` changes (§21.2); position moves as a pair, price `null` clears. */
export const placeEditChanges = z
  .object({
    name: z.string().trim().min(1).max(PLACE_NAME_MAX_CHARS).optional(),
    category: cuisineKey.optional(),
    lat: latLng.shape.lat.optional(),
    lng: latLng.shape.lng.optional(),
    priceMin: z.number().int().min(0).max(10_000).nullable().optional(),
    priceMax: z.number().int().min(0).max(10_000).nullable().optional(),
    hours: weeklyHoursInput.optional(),
    status: placeStatusInput.optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, 'at least one change is required')
  .refine(
    (changes) => (changes.lat === undefined) === (changes.lng === undefined),
    'lat and lng must be given together',
  );

export type PlaceEditChanges = z.infer<typeof placeEditChanges>;

export const placeEditInput = z.object({ id, changes: placeEditChanges });

export type PlaceEditInput = z.infer<typeof placeEditInput>;

/**
 * `places.edit` result. `applied` lists the fields actually changed (unchanged
 * fields are skipped); `held` = the user is shadow-restricted and nothing was
 * applied; `closeVotes` = distinct users asking for 歇業 so far when
 * `status: 'closed'` was requested, else `null`.
 */
export const placeEditOutput = z.object({
  applied: z.array(placeEditField),
  held: z.boolean(),
  closeVotes: z.number().int().min(0).nullable(),
});

export type PlaceEditOutput = z.infer<typeof placeEditOutput>;

/** A logged edit value: text, position, price range, hours, or cleared. */
export const placeEditValue = z.union([
  z.string(),
  latLng,
  z.object({ min: z.number().int().nullable(), max: z.number().int().nullable() }),
  z.array(hoursIntervalInput),
  z.null(),
]);

export type PlaceEditValue = z.infer<typeof placeEditValue>;

/** One row of `places.history` (§21.2). */
export const placeHistoryItem = z.object({
  editId: id,
  field: placeEditField,
  oldValue: placeEditValue,
  newValue: placeEditValue,
  byName: z.string(),
  byMe: z.boolean(),
  at: z.number().int(),
  reverted: z.boolean(),
  canRevert: z.boolean(),
});

export type PlaceHistoryItem = z.infer<typeof placeHistoryItem>;

export const placeHistoryOutput = z.object({
  items: z.array(placeHistoryItem).max(EDIT_HISTORY_LIMIT),
});

export type PlaceHistoryOutput = z.infer<typeof placeHistoryOutput>;

/** `{id}` for the procedures that take only a place. */
export const placeIdInput = z.object({ id });

export type PlaceIdInput = z.infer<typeof placeIdInput>;

/** `places.revertEdit` input (§21.2). */
export const revertEditInput = z.object({ editId: id });

export type RevertEditInput = z.infer<typeof revertEditInput>;

/** `places.confirmHours` result: the new 「{n} 天前確認」 anchor. */
export const confirmHoursOutput = z.object({ hoursCheckedAt: z.number().int() });

export type ConfirmHoursOutput = z.infer<typeof confirmHoursOutput>;

/** A trivial success result. */
export const okOutput = z.object({ ok: z.literal(true) });

export type OkOutput = z.infer<typeof okOutput>;

/** `places.vote` input: toggle my vote for one crowd tag (§21.3). */
export const voteInput = z.object({ id, tagKey: crowdTag, on: z.boolean() });

export type VoteInput = z.infer<typeof voteInput>;

/** `places.vote` result: all six tags, in catalog order. */
export const voteOutput = z.object({ tags: z.array(crowdTagCount).length(6) });

export type VoteOutput = z.infer<typeof voteOutput>;

/** `places.comments` input (§21.4). */
export const commentsInput = z.object({
  id,
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(COMMENTS_PAGE_SIZE),
});

export type CommentsInput = z.infer<typeof commentsInput>;

export const commentsOutput = z.object({
  items: z.array(placeComment),
  nextCursor: z.string().nullable(),
});

export type CommentsOutput = z.infer<typeof commentsOutput>;

/**
 * Domain failure messages the contribution procedures throw as
 * `TRPCError.message` (the code stays BAD_REQUEST/CONFLICT).
 */
export const CONTRIB_ERRORS = [
  'outside-town',
  'daily-limit',
  'too-far',
  'not-allowed',
  'stale-revert',
  'already-reverted',
  'not-found',
  'spoof-off',
  'spoof-speed',
  'mock-world-off',
] as const;

export type ContribError = (typeof CONTRIB_ERRORS)[number];
