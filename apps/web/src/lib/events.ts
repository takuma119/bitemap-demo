import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type {
  ChatMessage,
  NotificationItem,
  NotificationKind,
  PreciseActiveOutput,
  PreciseVisible,
} from '@bitemap/shared';
import type { ServerEvent } from '@bitemap/server';

import {
  conversationGetKeysFor,
  conversationsKey,
  messagesKeysFor,
  withMessageInCache,
} from './chat-cache';
import { enqueueChengju, isChengjuSeen } from './chengjuQueue';
import { enqueueLevelUp } from './levelUpQueue';
import { emitMealDecided } from './meal-events';
import { emitNotificationArrived } from './notification-events';
import { emitVisitUpdate } from './visit-events';
import { sanitizeNotificationHref } from '../pwa/sw-logic';

declare global {
  interface Window {
    /** Debug log of received events, read by the realtime e2e. */
    __bmEvents?: Array<{ id: string; type: string; n?: number }>;
  }
}

type EventOf<T extends ServerEvent['type']> = Extract<ServerEvent, { type: T }>;

/** The prefix key tRPC builds for one `places` procedure (`trpc.*.queryKey()`). */
function placesKey(procedure: string): QueryKey {
  return [['places', procedure]];
}

/** The prefix key tRPC builds for one `meals` procedure. */
function mealsKey(procedure: string): QueryKey {
  return [['meals', procedure]];
}

/** The cached queries for one `meals` procedure whose input carries `mealId`. */
function mealQueryKeysFor(queryClient: QueryClient, procedure: string, mealId: string): QueryKey[] {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: mealsKey(procedure) })
    .filter((query) => JSON.stringify(query.queryKey[1] ?? null).includes(mealId))
    .map((query) => query.queryKey);
}

/** Changes that make the map labels and place lists stale, not just the card. */
const LIST_CHANGING: ReadonlySet<string> = new Set(['info', 'status', 'hours', 'tags']);

/** The cached `auth.session` data, if the stream's user is already known. */
function viewerIdOf(queryClient: QueryClient): string | null {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: [['auth', 'session']] })) {
    const data = query.state.data as { userId?: unknown } | null | undefined;
    if (data != null && typeof data.userId === 'string') return data.userId;
  }
  return null;
}

/** The `message` event row as a cached `ChatMessage`. */
function messageFromEvent(
  queryClient: QueryClient,
  event: Extract<ServerEvent, { type: 'message' }>,
): ChatMessage {
  const viewerId = viewerIdOf(queryClient);
  return {
    id: event.message.id,
    conversationId: event.message.conversationId,
    senderKey: event.message.senderKey ?? null,
    mine: viewerId !== null && event.message.senderKey === `u:${viewerId}`,
    // The event carries no display name; the DM falls back to the peer's name.
    senderName: null,
    kind: event.message.kind,
    body: event.message.body,
    createdAt: event.message.createdAt,
    clientId: null,
  };
}

type EventHandlers = {
  [K in ServerEvent['type']]: (queryClient: QueryClient, event: EventOf<K>) => void;
};

/**
 * One handler per event type. Everything except `resync` is still a no-op;
 * the WP named in each comment fills it in.
 */
export const eventHandlers: EventHandlers = {
  resync: (queryClient) => {
    void queryClient.invalidateQueries();
  },
  ready: () => {
    /* the cursor event carries no data to apply */
  },
  debug: () => {
    /* WP0.2 debug event; the page records it itself */
  },
  badge: (queryClient, event) => {
    queryClient.setQueriesData(
      { queryKey: conversationsKey('badge') },
      {
        meals: event.meals,
        requests: event.requests,
        bell: event.bell,
      },
    );
    // The 陌生訊息 tab badge and its list read their own queries.
    void queryClient.invalidateQueries({ queryKey: [['requests', 'inbox']] });
    void queryClient.invalidateQueries({ queryKey: [['friends', 'overview']] });
  },
  notification: (queryClient, event) => {
    const raw = event.notification as (typeof event.notification & { href?: unknown }) | undefined;
    if (raw == null || typeof raw.id !== 'string') return;
    const item: NotificationItem = {
      id: raw.id,
      kind: raw.kind as NotificationKind,
      refType: raw.refType ?? null,
      refId: raw.refId ?? null,
      title: raw.title,
      body: raw.body,
      createdAt: raw.createdAt,
      readAt: raw.readAt ?? null,
      href: sanitizeNotificationHref(raw.href ?? '/notifications'),
    };
    queryClient.setQueriesData({ queryKey: [['notifications', 'list']] }, (old: unknown) => {
      if (old == null || typeof old !== 'object') return old;
      const obj = old as Record<string, unknown>;
      // Infinite query shape: { pages: [{ items: [...] }, ...], pageParams: [...] }
      if (Array.isArray(obj.pages)) {
        const pages = obj.pages as Array<{
          items?: NotificationItem[];
          nextCursor?: string | null;
        }>;
        if (pages.length === 0) return old;
        const already = pages.some(
          (p) => Array.isArray(p?.items) && p.items.some((x) => x.id === item.id),
        );
        if (already) return old;
        const first = pages[0];
        if (first == null || !Array.isArray(first.items)) return old;
        return {
          ...obj,
          pages: [{ ...first, items: [item, ...first.items] }, ...pages.slice(1)],
        };
      }
      // Single-page shape: { items: [...], nextCursor?: ... }
      if (Array.isArray(obj.items)) {
        const items = obj.items as NotificationItem[];
        if (items.some((x) => x.id === item.id)) return old;
        return { ...obj, items: [item, ...items] };
      }
      return old;
    });
    emitNotificationArrived(item);
  },
  'meal.changed': (queryClient, event) => {
    // A `meals.get` already at this version (or newer) is current; refetching
    // it would only flash the screen. Everything else about the meal moved.
    for (const queryKey of mealQueryKeysFor(queryClient, 'get', event.mealId)) {
      const cached = queryClient.getQueryData<{ version: number }>(queryKey);
      if (cached !== undefined && cached.version >= event.version) continue;
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
    for (const procedure of ['deck', 'table']) {
      for (const queryKey of mealQueryKeysFor(queryClient, procedure, event.mealId)) {
        void queryClient.invalidateQueries({ queryKey, exact: true });
      }
    }
    void queryClient.invalidateQueries({ queryKey: mealsKey('listMine') });
    void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
  },
  'meal.decided': (queryClient, event) => {
    for (const procedure of ['get', 'deck']) {
      for (const queryKey of mealQueryKeysFor(queryClient, procedure, event.mealId)) {
        void queryClient.invalidateQueries({ queryKey, exact: true });
      }
    }
    emitMealDecided(event);
  },
  'meal.chengju': (queryClient, event) => {
    if (event.mealId == null) return;
    for (const queryKey of mealQueryKeysFor(queryClient, 'get', event.mealId)) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
    void queryClient.invalidateQueries({ queryKey: mealsKey('listMine') });
    const viewerId = viewerIdOf(queryClient);
    if (
      viewerId !== null &&
      Array.isArray(event.arrivedMemberKeys) &&
      event.arrivedMemberKeys.includes(`u:${viewerId}`) &&
      !isChengjuSeen(event.mealId)
    ) {
      enqueueChengju(event.mealId);
    }
  },
  message: (queryClient, event) => {
    // The router's unit test dispatches bare `{ type }` events; a real message
    // always carries its row.
    if (event.message == null) return;
    const message = messageFromEvent(queryClient, event);
    for (const queryKey of messagesKeysFor(queryClient, event.conversationId)) {
      // A cached messages query can be the DM's infinite pages or the meal
      // screen's single page; a shape this handler cannot patch must not throw
      // (a throw in `onData` closes the whole event stream).
      queryClient.setQueryData(queryKey, (current: unknown) =>
        withMessageInCache(current, message),
      );
    }
    void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
    void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
  },
  'conversation.read': (queryClient, event) => {
    // Read pointers update conversation previews and unread counts too.
    for (const queryKey of conversationGetKeysFor(queryClient, event.conversationId)) {
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
    void queryClient.invalidateQueries({ queryKey: conversationsKey('list') });
    void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
  },
  request: (queryClient) => {
    void queryClient.invalidateQueries({ queryKey: [['requests', 'inbox']] });
    void queryClient.invalidateQueries({ queryKey: [['friends', 'overview']] });
    void queryClient.invalidateQueries({ queryKey: conversationsKey('badge') });
  },
  friend: (queryClient) => {
    // WP3.5: an accepted request or a new request changes every friends view.
    for (const procedure of ['list', 'overview', 'incoming', 'suggestions']) {
      void queryClient.invalidateQueries({ queryKey: [['friends', procedure]] });
    }
  },
  invite: (queryClient) => {
    for (const procedure of ['invitesForMe', 'listMine', 'joinable']) {
      void queryClient.invalidateQueries({ queryKey: mealsKey(procedure) });
    }
  },
  visit: (_queryClient, event) => {
    // The visit store subscribes to this registry; the router unit test also
    // dispatches a bare `{ type: 'visit' }` event, which carries no payload.
    if (event.visitId == null || event.placeId == null) return;
    emitVisitUpdate({
      visitId: event.visitId,
      placeId: event.placeId,
      status: event.status,
      arrivedAt: event.arrivedAt,
      dwellMs: event.dwellMs,
      countedAt: event.countedAt ?? null,
    });
  },
  rewards: (queryClient, event) => {
    // Bites and level progress changed; a stale balance would show on every
    // screen that reads them. Enqueue any level-up celebration for LevelUpWatcher.
    void queryClient.invalidateQueries({ queryKey: [['bites', 'summary']] });
    void queryClient.invalidateQueries({ queryKey: [['me', 'get']] });
    if (event.levelUp !== undefined) {
      enqueueLevelUp({ level: event.levelUp.level, rewards: event.levelUp.rewards });
    }
  },
  precise: (queryClient, event) => {
    if (event.type !== 'precise') return;
    // The recipient pin reads `precise.active`; patch it in place so a moved
    // share follows immediately instead of waiting for the 20 s poll. The
    // cached key is tRPC's own (`[path, input]`), not just the path prefix.
    const cached = queryClient
      .getQueryCache()
      .find({ queryKey: [['precise', 'active']], exact: false });
    if (cached === undefined) return;
    const key = cached.queryKey;
    const current = queryClient.getQueryData<PreciseActiveOutput>(key);
    if (current === undefined) return;
    if ('ended' in event) {
      queryClient.setQueryData<PreciseActiveOutput>(key, {
        ...current,
        visible: current.visible.filter((item) => item.sharerId !== event.sharerId),
      });
      return;
    }
    const index = current.visible.findIndex((item) => item.sharerId === event.sharerId);
    const item = current.visible[index];
    if (item === undefined) {
      // A share we had not seen yet: fetch it once instead of guessing its
      // creature and name from a position-only event.
      void queryClient.invalidateQueries({ queryKey: key });
      return;
    }
    const next: PreciseVisible =
      'privacyZone' in event
        ? { ...item, privacyZone: true, position: null }
        : {
            ...item,
            privacyZone: false,
            position: { lat: event.lat, lng: event.lng, at: event.at },
          };
    queryClient.setQueryData<PreciseActiveOutput>(key, {
      ...current,
      visible: current.visible.map((entry, at) => (at === index ? next : entry)),
    });
  },
  'place.changed': (queryClient, event) => {
    void queryClient.invalidateQueries({ queryKey: placesKey('get') });
    // §21.5: a photo upload, deletion or third-report hide changes the viewer.
    void queryClient.invalidateQueries({ queryKey: placesKey('photos') });
    if (!LIST_CHANGING.has(event.what)) return;
    for (const procedure of ['nearby', 'forMap', 'picks', 'search']) {
      void queryClient.invalidateQueries({ queryKey: placesKey(procedure) });
    }
  },
};

export interface EventRouter {
  dispatch(event: ServerEvent): void;
}

/** Dispatches an event to its handler; unknown types are ignored. */
export function createEventRouter(queryClient: QueryClient): EventRouter {
  return {
    dispatch(event) {
      const handler = (eventHandlers as Record<string, unknown>)[event.type];
      if (typeof handler !== 'function') return;
      (handler as (client: QueryClient, received: ServerEvent) => void)(queryClient, event);
    },
  };
}

/**
 * Dispatches one stream event with its handler guarded. The SSE consumer closes
 * the subscription when `onData` throws, so one bad handler must not silence
 * every later event: the failure is logged (loudly, so e2e console checks and
 * the unit tests catch it) and the stream carries on.
 */
export function dispatchStreamEvent(router: EventRouter, event: ServerEvent): void {
  try {
    router.dispatch(event);
  } catch (error) {
    console.error('[events] handler failed', event.type, error);
  }
}
