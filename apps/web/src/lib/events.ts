import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { ServerEvent } from '@bitemap/server';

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

/** Changes that make the map labels and place lists stale, not just the card. */
const LIST_CHANGING: ReadonlySet<string> = new Set(['info', 'status', 'hours', 'tags']);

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
  badge: () => {
    /* WP3.6: update the tab badges */
  },
  notification: () => {
    /* WP6.1: prepend to the bell list and toast */
  },
  'meal.changed': () => {
    /* WP4.2: refetch meals.get when the version is newer */
  },
  'meal.decided': () => {
    /* WP4.2: route members to deck-win, roulette or chat */
  },
  'meal.chengju': () => {
    /* WP5.3: show the chengju sheet */
  },
  message: () => {
    /* WP3.6: append the message and bump unread */
  },
  'conversation.read': () => {
    /* WP3.6: update the read state */
  },
  request: () => {
    /* WP3.4: bump the message-request badge */
  },
  friend: () => {
    /* WP3.5: refetch friends */
  },
  invite: () => {
    /* WP4.2: refetch the invites list */
  },
  visit: () => {
    /* WP5.2: drive the arrival and stamp screens */
  },
  rewards: () => {
    /* WP5.4: queue reward toasts */
  },
  precise: () => {
    /* WP3.7: move or remove the friend's live pin */
  },
  'place.changed': (queryClient, event) => {
    void queryClient.invalidateQueries({ queryKey: placesKey('get') });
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
