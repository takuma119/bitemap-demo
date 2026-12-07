/**
 * Wire contracts for the `requests` router (`rules.md` §6,
 * `data-and-api.md` §2 `requests`): stranger message requests to a ghost.
 */
import { z } from 'zod';

import { MESSAGE_REQUEST_MAX_CHARS } from './constants';
import { peopleGhostInput } from './people-api';
import { colour, foodKey, hat, id, species } from './schemas';

/** The request body, trimmed; blank requests are rejected. */
export const requestBody = z.string().trim().min(1).max(MESSAGE_REQUEST_MAX_CHARS);

export type RequestBody = z.infer<typeof requestBody>;

export const requestSendInput = z.object({
  ghostId: peopleGhostInput.shape.ghostId,
  body: requestBody,
});

export type RequestSendInput = z.infer<typeof requestSendInput>;

export const requestSendOutput = z.object({ ok: z.literal(true) });

export type RequestSendOutput = z.infer<typeof requestSendOutput>;

/** One incoming request: the sender's alias and creature, never an identity. */
export const requestInboxItemSchema = z
  .object({
    id,
    alias: z.string().min(1),
    species,
    colour,
    hat: hat.nullable(),
    foodKey: foodKey.nullable(),
    body: z.string(),
    createdAt: z.number().int(),
  })
  .strict();

export type RequestInboxItem = z.infer<typeof requestInboxItemSchema>;

export const requestInboxOutput = z.object({ items: z.array(requestInboxItemSchema) });

export type RequestInboxOutput = z.infer<typeof requestInboxOutput>;

export const requestAcceptInput = z.object({ id });

export type RequestAcceptInput = z.infer<typeof requestAcceptInput>;

export const requestAcceptOutput = z.object({ conversationId: id });

export type RequestAcceptOutput = z.infer<typeof requestAcceptOutput>;

export const requestRemoveInput = z.object({ id });

export type RequestRemoveInput = z.infer<typeof requestRemoveInput>;

/** `TRPCError.message` values the `requests` procedures throw. */
export const REQUEST_ERRORS = {
  noIntent: '對方沒開想約飯，現在不能邀請',
  daily: '今天的訊息請求已經用完了',
  pending: '已經送出，等對方接受',
  cooldown: '對方暫時不想收到你的訊息',
  notFound: '找不到這個食靈',
  gone: '這個訊息請求已經不在了',
} as const;

export type RequestError = (typeof REQUEST_ERRORS)[keyof typeof REQUEST_ERRORS];
