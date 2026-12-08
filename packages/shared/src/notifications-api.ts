import { z } from 'zod';

import { id } from './schemas';

export const NOTIFICATION_KINDS = [
  'meal.invite',
  'meal.joinRequest',
  'meal.approved',
  'meal.decided',
  'meal.soon',
  'request.message',
  'message.dm',
  'message.meal',
  'stamp.counted',
  'friend.request',
  'friend.accepted',
  'precise.started',
  'place.firstVisitor',
  'content.hidden',
] as const;

export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

export const notificationItemSchema = z.object({
  id,
  kind: notificationKindSchema,
  refType: z.string().nullable(),
  refId: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  createdAt: z.number().int(),
  readAt: z.number().int().nullable(),
  href: z.string().startsWith('/'),
});
export type NotificationItem = z.infer<typeof notificationItemSchema>;

export const notificationsListInput = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type NotificationsListInput = z.infer<typeof notificationsListInput>;

export const notificationsListOutput = z.object({
  items: z.array(notificationItemSchema),
  nextCursor: z.string().nullable(),
});
export type NotificationsListOutput = z.infer<typeof notificationsListOutput>;

export const notificationsMarkReadInput = z.union([
  z.object({ ids: z.array(id).min(1).max(100) }),
  z.object({ all: z.literal(true) }),
]);
export type NotificationsMarkReadInput = z.infer<typeof notificationsMarkReadInput>;

export const notificationsMarkReadOutput = z.object({
  unread: z.number().int().min(0),
});
export type NotificationsMarkReadOutput = z.infer<typeof notificationsMarkReadOutput>;

const httpsEndpointSchema = z
  .string()
  .url()
  .max(1000)
  .refine((u) => {
    try {
      return new URL(u).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'endpoint must be https');

export const pushSubscriptionInput = z.object({
  subscription: z.object({
    endpoint: httpsEndpointSchema,
    keys: z.object({
      p256dh: z.string().min(1).max(200),
      auth: z.string().min(1).max(100),
    }),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInput>;

export const pushOkOutput = z.object({ ok: z.literal(true) });
export type PushOkOutput = z.infer<typeof pushOkOutput>;

export const pushUnsubscribeInput = z.object({
  endpoint: httpsEndpointSchema,
});
export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeInput>;

export const pushConfigOutput = z.object({
  publicKey: z.string().nullable(),
});
export type PushConfigOutput = z.infer<typeof pushConfigOutput>;

export const pushPayloadSchema = z.object({
  title: z.string(),
  body: z.string(),
  href: z.string().startsWith('/'),
  tag: z.string().optional(),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

/** Deep link for a notification (WP6.1). */
export function notificationHref(
  kind: NotificationKind,
  refType: string | null,
  refId: string | null,
): string {
  const id = refId && refId.trim().length > 0 ? encodeURIComponent(refId) : null;
  switch (kind) {
    case 'meal.invite':
      return '/meals-home';
    case 'meal.joinRequest':
      return id ? `/table?id=${id}` : '/meals-home';
    case 'meal.approved':
    case 'meal.decided':
    case 'meal.soon':
    case 'message.meal':
      return id ? `/meal-chat?id=${id}` : '/meals-home';
    case 'request.message':
      return '/friends?tab=req';
    case 'message.dm':
      return id ? `/dm?id=${id}` : '/friends';
    case 'stamp.counted':
    case 'place.firstVisitor':
      return id ? `/map-place?id=${id}` : '/';
    case 'friend.request':
    case 'friend.accepted':
      return '/friends';
    case 'precise.started':
      return '/';
    case 'content.hidden':
      if (refType === 'place' || refType === 'photo' || refType === 'comment') {
        return id ? `/map-place?id=${id}` : '/';
      }
      return id ? `/map-place?id=${id}` : '/';
  }
}
