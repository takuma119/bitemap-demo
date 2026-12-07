import type { QueryClient, QueryKey } from '@tanstack/react-query';

import type { ChatMessage } from '@bitemap/shared';

/** The prefix key tRPC builds for one `conversations` procedure. */
export function conversationsKey(procedure: string): QueryKey {
  return [['conversations', procedure]];
}

/** The cached messages queries that belong to one conversation. */
export function messagesKeysFor(queryClient: QueryClient, conversationId: string): QueryKey[] {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: conversationsKey('messages') })
    .filter((query) => JSON.stringify(query.queryKey[1] ?? null).includes(conversationId))
    .map((query) => query.queryKey);
}

/** The cached `conversations.get` queries for one conversation. */
export function conversationGetKeysFor(
  queryClient: QueryClient,
  conversationId: string,
): QueryKey[] {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: conversationsKey('get') })
    .filter((query) => JSON.stringify(query.queryKey[1] ?? null).includes(conversationId))
    .map((query) => query.queryKey);
}

export interface MessagesPage {
  items: ChatMessage[];
  nextCursor: string | null;
}

export interface MessagesPages {
  pages: MessagesPage[];
  pageParams: unknown[];
}

/**
 * Append one message to the newest page unless its id is already there.
 * The messages query pages backwards, so `pages[0]` holds the newest window.
 */
export function withMessage(data: MessagesPages, message: ChatMessage): MessagesPages {
  if (data.pages.some((page) => page.items.some((item) => item.id === message.id))) {
    return data;
  }
  const newest = data.pages[0];
  if (newest === undefined) return data;
  const pages = data.pages.slice();
  pages[0] = { ...newest, items: [...newest.items, message] };
  return { ...data, pages };
}

/** Replace a message (matched by clientId) with its stored row, deduping by id. */
export function withStoredMessage(
  data: MessagesPages,
  clientId: string,
  stored: ChatMessage,
): MessagesPages {
  let placed = false;
  const pages = data.pages.map((page) => ({
    ...page,
    items: page.items.flatMap((item) => {
      const matches =
        item.id === stored.id || (item.clientId !== null && item.clientId === clientId);
      if (!matches) return [item];
      if (placed) return [];
      placed = true;
      return [stored];
    }),
  }));
  return { ...data, pages };
}

/** Remove the optimistic row for a clientId. */
export function withoutClientMessage(data: MessagesPages, clientId: string): MessagesPages {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.filter((item) => item.clientId !== clientId || item.id !== clientId),
    })),
  };
}
