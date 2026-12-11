/**
 * Wire contracts for the `conversations` router (`data-and-api.md` §2
 * `conversations`): DM and meal-chat summaries, paged messages, sending,
 * read markers, muting and the unread badge.
 */
import { z } from 'zod';

import { CHAT_PAGE_SIZE, DM_BODY_MAX_CHARS } from './constants';
import { friendUserSchema } from './friends-api';
import { cuisineKey, id } from './schemas';

/** One message in a conversation. */
export const chatMessageSchema = z.object({
  id,
  conversationId: id,
  /** `u:<id>` / `g:<id>`, or `null` for the system. */
  senderKey: z.string().nullable(),
  mine: z.boolean(),
  senderName: z.string().nullable(),
  kind: z.enum(['text', 'system', 'quick']),
  body: z.string(),
  createdAt: z.number().int(),
  clientId: z.string().nullable(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;

/** One row of `conversations.list`. */
export const conversationSummarySchema = z.object({
  id,
  kind: z.enum(['dm', 'meal']),
  title: z.string(),
  peer: friendUserSchema.nullable(),
  mealId: id.nullable(),
  mealState: z.string().nullable(),
  lastMessage: z
    .object({
      body: z.string(),
      senderName: z.string().nullable(),
      at: z.number().int(),
    })
    .nullable(),
  unread: z.number().int().min(0),
  lastMessageAt: z.number().int().nullable(),
  muted: z.boolean(),
});

export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationsListInput = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(CHAT_PAGE_SIZE),
  kind: z.enum(['meal', 'dm']).optional(),
  search: z.string().trim().max(200).optional(),
});

export type ConversationsListInput = z.infer<typeof conversationsListInput>;

export const conversationsListOutput = z.object({
  items: z.array(conversationSummarySchema),
  nextCursor: z.string().nullable(),
});

export type ConversationsListOutput = z.infer<typeof conversationsListOutput>;

export const conversationGetInput = z.object({ conversationId: id });

export type ConversationGetInput = z.infer<typeof conversationGetInput>;

/** A meal conversation's plan, as the chat header shows it. */
export const conversationPlanSchema = z.object({
  mealId: id,
  placeId: id,
  placeName: z.string(),
  cuisine: cuisineKey.nullable(),
  meetAt: z.number().int(),
  memberCount: z.number().int().min(0),
});

/** `conversations.get` result. */
export const conversationGetOutput = z.object({
  id,
  kind: z.enum(['dm', 'meal']),
  title: z.string(),
  peer: friendUserSchema.nullable(),
  newConnection: z.boolean(),
  showSafetyTip: z.boolean(),
  plan: conversationPlanSchema.nullable(),
  muted: z.boolean(),
  lastReadMessageId: z.string().nullable(),
});

export type ConversationGetOutput = z.infer<typeof conversationGetOutput>;

export const messagesInput = z.object({
  conversationId: id,
  before: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(CHAT_PAGE_SIZE),
});

export type MessagesInput = z.infer<typeof messagesInput>;

export const messagesOutput = z.object({
  /** Oldest first. */
  items: z.array(chatMessageSchema),
  nextCursor: z.string().nullable(),
});

export type MessagesOutput = z.infer<typeof messagesOutput>;

export const sendInput = z.object({
  conversationId: id,
  body: z.string().trim().min(1).max(DM_BODY_MAX_CHARS),
  clientId: z.uuid(),
});

export type SendInput = z.infer<typeof sendInput>;

export const markReadInput = z.object({ conversationId: id, messageId: z.string().min(1) });

export type MarkReadInput = z.infer<typeof markReadInput>;

export const muteInput = z.object({ conversationId: id, on: z.boolean() });

export type MuteInput = z.infer<typeof muteInput>;

export const openDmInput = z.object({ userId: id });

export type OpenDmInput = z.infer<typeof openDmInput>;

export const openDmOutput = z.object({ conversationId: id });

export type OpenDmOutput = z.infer<typeof openDmOutput>;

/** The tab-bar badge counts: meals, message requests, the bell. */
export const badgeOutput = z.object({
  meals: z.number().int().min(0),
  requests: z.number().int().min(0),
  bell: z.number().int().min(0),
});

export type BadgeOutput = z.infer<typeof badgeOutput>;

/** `TRPCError.message` values the chat procedures throw. */
export const CHAT_ERRORS = {
  BLOCKED: '無法傳送訊息',
  NOT_FOUND: '找不到對話',
  CLIENT_ID_CONFLICT: '訊息已送出',
} as const;

export type ChatError = (typeof CHAT_ERRORS)[keyof typeof CHAT_ERRORS];
