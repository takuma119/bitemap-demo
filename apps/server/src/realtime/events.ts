import { z } from 'zod';

/** A row pushed to the bell list (`notification`). */
export const notificationRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  refType: z.string().nullish(),
  refId: z.string().nullish(),
  title: z.string(),
  body: z.string(),
  createdAt: z.number().int(),
  readAt: z.number().int().nullish(),
  href: z.string().optional(),
});

/** A chat message carried by the `message` event. */
export const messageRowSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  senderKey: z.string().nullish(),
  kind: z.enum(['text', 'system', 'quick']),
  body: z.string(),
  createdAt: z.number().int(),
});

const readyEventSchema = z.object({ type: z.literal('ready') });
const resyncEventSchema = z.object({ type: z.literal('resync') });
const debugEventSchema = z.object({ type: z.literal('debug'), n: z.number().int() });

const badgeEventSchema = z.object({
  type: z.literal('badge'),
  meals: z.number().int(),
  requests: z.number().int(),
  bell: z.number().int(),
});

const notificationEventSchema = z.object({
  type: z.literal('notification'),
  notification: notificationRowSchema,
});

const mealChangedEventSchema = z.object({
  type: z.literal('meal.changed'),
  mealId: z.string(),
  version: z.number().int(),
});

const mealDecidedEventSchema = z.object({
  type: z.literal('meal.decided'),
  mealId: z.string(),
  kind: z.enum(['unanimous', 'most', 'roulette', 'host', 'fixed', 'fallback']),
  placeId: z.string(),
  roulette: z
    .object({
      placeIds: z.array(z.string()),
      winnerId: z.string(),
      spinStartAt: z.number().int(),
    })
    .optional(),
});

const mealChengjuEventSchema = z.object({
  type: z.literal('meal.chengju'),
  mealId: z.string(),
  arrivedMemberKeys: z.array(z.string()),
});

const messageEventSchema = z.object({
  type: z.literal('message'),
  conversationId: z.string(),
  message: messageRowSchema,
});

const conversationReadEventSchema = z.object({
  type: z.literal('conversation.read'),
  conversationId: z.string(),
  memberKey: z.string(),
  messageId: z.string(),
});

const requestEventSchema = z.object({
  type: z.literal('request'),
  requestId: z.string(),
});

const friendEventSchema = z.object({
  type: z.literal('friend'),
  kind: z.enum(['request', 'accepted']),
  userId: z.string(),
});

const inviteEventSchema = z.object({
  type: z.literal('invite'),
  inviteId: z.string(),
  mealId: z.string(),
});

const visitEventSchema = z.object({
  type: z.literal('visit'),
  visitId: z.string(),
  placeId: z.string(),
  status: z.enum(['dwelling', 'counted', 'voided', 'skipped']),
  arrivedAt: z.number().int(),
  dwellMs: z.number().int().nonnegative(),
  countedAt: z.number().int().nullish(),
});

const rewardsEventSchema = z.object({
  type: z.literal('rewards'),
  bites: z.number().int(),
  xp: z.number().int(),
  items: z.array(z.string()),
  levelUp: z
    .object({
      level: z.number().int(),
      rewards: z.array(z.string()),
    })
    .optional(),
});

/** A moved pin, a privacy-zone crossing, or the end of a share. */
const preciseEventSchema = z.union([
  z
    .object({
      type: z.literal('precise'),
      sharerId: z.string(),
      lat: z.number(),
      lng: z.number(),
      at: z.number().int(),
    })
    .strict(),
  z
    .object({
      type: z.literal('precise'),
      sharerId: z.string(),
      privacyZone: z.literal(true),
      at: z.number().int(),
    })
    .strict(),
  z
    .object({
      type: z.literal('precise'),
      sharerId: z.string(),
      ended: z.literal(true),
    })
    .strict(),
]);

const placeChangedEventSchema = z.object({
  type: z.literal('place.changed'),
  placeId: z.string(),
  what: z.enum(['info', 'hours', 'tags', 'comments', 'photos', 'status']),
});

/**
 * Every event that can cross the per-user SSE stream (`data-and-api.md` §3)
 * plus the stream's own `ready`/`resync` markers and the dev `debug` event.
 */
export const serverEventSchema = z.union([
  readyEventSchema,
  resyncEventSchema,
  debugEventSchema,
  badgeEventSchema,
  notificationEventSchema,
  mealChangedEventSchema,
  mealDecidedEventSchema,
  mealChengjuEventSchema,
  messageEventSchema,
  conversationReadEventSchema,
  requestEventSchema,
  friendEventSchema,
  inviteEventSchema,
  visitEventSchema,
  rewardsEventSchema,
  preciseEventSchema,
  placeChangedEventSchema,
]);

export type ServerEvent = z.infer<typeof serverEventSchema>;
