import {
  notificationHref,
  type Clock,
  type NotificationKind,
  type PushPayload,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { notifications, pushSubscriptions, users } from '../db/schema';
import { createRuntimeIds } from '../ids';
import { hidesMock, isMockUser } from '../mock/visibility';
import type { EventHub } from '../realtime/hub';
import { computeBadge } from '../social/conversations';
import { isBlockedEitherWay } from '../social/relations';

export interface PushTransport {
  send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
  ): Promise<'ok' | 'gone' | 'error'>;
}

export interface NotifyDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  push: PushTransport | null;
  mockWorld?: boolean;
}

export interface NotifyInput {
  userId: string;
  kind: NotificationKind;
  refType: string | null;
  refId: string | null;
  title?: string;
  body: string;
  tag?: string;
  actorId?: string;
  push?: 'always' | 'auto';
  bell?: boolean;
}

export const DEFAULT_NOTIFICATION_TITLES: Record<NotificationKind, string> = {
  'meal.invite': '飯局邀請',
  'meal.joinRequest': '想加入',
  'meal.approved': '加入成功',
  'meal.decided': '決定了',
  'meal.soon': '快集合',
  'request.message': '陌生訊息',
  'message.dm': '新訊息',
  'message.meal': '新訊息',
  'stamp.counted': '印章乾了',
  'friend.request': '好友邀請',
  'friend.accepted': '好友',
  'precise.started': '分享位置',
  'place.firstVisitor': '你的店',
  'content.hidden': '內容被隱藏',
};

const inFlightPushes = new Set<Promise<void>>();

/** Waits for every in-flight web push delivery to settle (for tests). */
export async function drainPushes(): Promise<void> {
  while (inFlightPushes.size > 0) {
    await Promise.allSettled([...inFlightPushes]);
  }
}

/** Formats an epoch-ms instant as `HH:MM` in `Asia/Taipei`. */
export function formatTaipeiHHMM(ms: number): string {
  const taipei = new Date(ms + 8 * 60 * 60 * 1000);
  const hh = String(taipei.getUTCHours()).padStart(2, '0');
  const mm = String(taipei.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Creates an in-app notification (unless `bell === false`), publishes SSE
 * `notification` + `badge` events synchronously before any `await`, and
 * dispatches web push notifications when the recipient has no open stream.
 */
export function notify(deps: NotifyDeps, input: NotifyInput): Promise<void> {
  const mockWorld = deps.mockWorld ?? true;
  const recipient = deps.h.db
    .select({ id: users.id, isMock: users.isMock, status: users.status })
    .from(users)
    .where(eq(users.id, input.userId))
    .get();
  if (!recipient || recipient.isMock || recipient.status !== 'active') {
    return Promise.resolve();
  }

  if (input.actorId !== undefined) {
    if (isBlockedEitherWay(deps.h, input.userId, input.actorId)) {
      return Promise.resolve();
    }
    if (hidesMock(deps.h, input.userId, mockWorld) && isMockUser(deps.h, input.actorId)) {
      return Promise.resolve();
    }
  }

  const now = deps.clock.now();
  const title = input.title ?? DEFAULT_NOTIFICATION_TITLES[input.kind];
  const href = notificationHref(input.kind, input.refType, input.refId);

  if (input.bell !== false) {
    const id = createRuntimeIds(deps.clock).next();
    deps.h.db
      .insert(notifications)
      .values({
        id,
        userId: input.userId,
        kind: input.kind,
        refType: input.refType,
        refId: input.refId,
        title,
        body: input.body,
        readAt: null,
        createdAt: now,
      })
      .run();

    deps.hub.publishToUser(input.userId, {
      type: 'notification',
      notification: {
        id,
        kind: input.kind,
        refType: input.refType,
        refId: input.refId,
        title,
        body: input.body,
        createdAt: now,
        readAt: null,
        href,
      },
    });

    const badge = computeBadge(deps.h, input.userId, now, mockWorld);
    deps.hub.publishToUser(input.userId, { type: 'badge', ...badge });
  }

  const shouldPush =
    deps.push !== null && (input.push === 'always' || deps.hub.listenerCount(input.userId) === 0);

  if (!shouldPush || deps.push === null) {
    return Promise.resolve();
  }

  const subs = deps.h.db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, input.userId))
    .all();

  if (subs.length === 0) {
    return Promise.resolve();
  }

  const payload: PushPayload = {
    title: 'BiteMap',
    body: input.body,
    href,
    ...(input.tag !== undefined ? { tag: input.tag } : {}),
  };

  const transport = deps.push;
  const delivery = Promise.all(
    subs.map(async (sub) => {
      try {
        const result = await transport.send(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          payload,
        );
        if (result === 'gone') {
          deps.h.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id)).run();
        } else if (result === 'ok') {
          deps.h.db
            .update(pushSubscriptions)
            .set({ lastOkAt: deps.clock.now() })
            .where(eq(pushSubscriptions.id, sub.id))
            .run();
        }
      } catch {
        // Keep subscription; never log endpoint or keys.
      }
    }),
  ).then(() => undefined);

  inFlightPushes.add(delivery);
  void delivery.finally(() => {
    inFlightPushes.delete(delivery);
  });
  return delivery;
}

/**
 * Helper for §19 content-hidden notifications (photo auto-hide here; place and
 * comment auto-hide in WP6.7).
 */
export function notifyContentHidden(
  deps: NotifyDeps,
  input: { userId: string; what: 'place' | 'photo' | 'comment'; placeId: string },
): Promise<void> {
  return notify(deps, {
    userId: input.userId,
    kind: 'content.hidden',
    refType: input.what,
    refId: input.placeId,
    body: '你新增的內容被檢舉隱藏，等待審核',
  });
}
