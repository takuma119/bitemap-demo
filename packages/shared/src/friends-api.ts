/**
 * Wire contracts for the `friends` router (`rules.md` §6,
 * `data-and-api.md` §2 `friends`): list, overview, handle/phone search,
 * requests, suggestions, QR codes and removal.
 */
import { z } from 'zod';

import { acc, colour, displayName, handle, hat, id, species } from './schemas';

/** The public face of a friend (or a search hit): no coordinates, no phone. */
export const friendUserSchema = z.object({
  userId: id,
  displayName,
  handle,
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
  titleKey: z.string().min(1),
});

export type FriendUser = z.infer<typeof friendUserSchema>;

/** One row of `friends.list`. */
export const friendRowSchema = friendUserSchema.extend({
  /** Done meals where both arrived (「一起吃過 N 次」). */
  ateTogether: z.number().int().min(0),
  /** True while the friendship is younger than `NEW_FRIEND_DAYS`. */
  newConnection: z.boolean(),
  since: z.number().int(),
});

export type FriendRow = z.infer<typeof friendRowSchema>;

export const friendsListOutput = z.object({ items: z.array(friendRowSchema) });

export type FriendsListOutput = z.infer<typeof friendsListOutput>;

/** The three counters the friends tab shows on its entry points. */
export const friendsOverviewOutput = z.object({
  friendCount: z.number().int().min(0),
  inviteCount: z.number().int().min(0),
  requestCount: z.number().int().min(0),
});

export type FriendsOverviewOutput = z.infer<typeof friendsOverviewOutput>;

/** `friends.search` input: a handle, or an exact searchable phone number. */
export const friendSearchInput = z.object({
  q: z.string().trim().min(1).max(40),
});

export type FriendSearchInput = z.infer<typeof friendSearchInput>;

/** My relation to a search hit. */
export const friendRelation = z.enum(['none', 'friend', 'requested', 'incoming']);

export type FriendRelation = z.infer<typeof friendRelation>;

/** A search hit, or `null` when nobody matches. */
export const friendSearchOutput = z.object({
  user: friendUserSchema.extend({ relation: friendRelation }).nullable(),
});

export type FriendSearchOutput = z.infer<typeof friendSearchOutput>;

export const friendRequestInput = z.object({ userId: id });

export type FriendRequestInput = z.infer<typeof friendRequestInput>;

/** `friends` = they already were; `requested` = a new pending request. */
export const friendRequestOutput = z.object({ status: z.enum(['requested', 'friends']) });

export type FriendRequestOutput = z.infer<typeof friendRequestOutput>;

export const friendRespondInput = z.object({ requestId: id, accept: z.boolean() });

export type FriendRespondInput = z.infer<typeof friendRespondInput>;

export const friendRespondOutput = z.object({ status: z.enum(['friends', 'declined']) });

export type FriendRespondOutput = z.infer<typeof friendRespondOutput>;

/** The incoming requests a user may accept or decline. */
export const friendIncomingOutput = z.object({
  items: z.array(
    z.object({
      requestId: id,
      from: friendUserSchema,
      createdAt: z.number().int(),
    }),
  ),
});

export type FriendIncomingOutput = z.infer<typeof friendIncomingOutput>;

/** A co-arrival suggestion from a recent 成局 meal. */
export const friendSuggestionSchema = z.object({
  user: friendUserSchema,
  placeName: z.string(),
  mealId: id,
  at: z.number().int(),
});

export type FriendSuggestion = z.infer<typeof friendSuggestionSchema>;

export const friendSuggestionsOutput = z.object({ items: z.array(friendSuggestionSchema) });

export type FriendSuggestionsOutput = z.infer<typeof friendSuggestionsOutput>;

export const friendRemoveInput = z.object({ userId: id });

export type FriendRemoveInput = z.infer<typeof friendRemoveInput>;

/** `friends.myQr`: a signed token and the URL the QR encodes. */
export const myQrOutput = z.object({
  token: z.string().min(1),
  url: z.string().min(1),
  /** `now + FRIEND_QR_TTL_MS`. */
  expiresAt: z.number().int(),
});

export type MyQrOutput = z.infer<typeof myQrOutput>;

export const addByQrInput = z.object({ token: z.string().min(1).max(512) });

export type AddByQrInput = z.infer<typeof addByQrInput>;

export const addByQrOutput = z.object({
  user: friendUserSchema,
  status: z.literal('friends'),
});

export type AddByQrOutput = z.infer<typeof addByQrOutput>;

/** `TRPCError.message` values the `friends` procedures throw (short Chinese copy). */
export const FRIEND_ERRORS = {
  SEARCH_RATE_LIMITED: '搜尋太頻繁，請稍後再試',
  QR_INVALID: 'QR 碼無效',
  QR_EXPIRED: 'QR 碼已過期',
  QR_SELF: '這是你自己的 QR 碼',
  NOT_FOUND: '找不到使用者',
} as const;

export type FriendError = (typeof FRIEND_ERRORS)[keyof typeof FRIEND_ERRORS];
