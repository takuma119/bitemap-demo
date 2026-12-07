import { describe, expect, it } from 'vitest';

import type { ChatMessage } from '@bitemap/shared';

import type { MessagesPages } from './chat-cache';
import { withMessage, withStoredMessage } from './chat-cache';

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'row-1',
    conversationId: 'conv-1',
    senderKey: 'u:me',
    mine: true,
    senderName: '我',
    kind: 'text',
    body: 'hello',
    createdAt: 1,
    clientId: null,
    ...overrides,
  };
}

function pagesOf(items: ChatMessage[]): MessagesPages {
  return { pages: [{ items, nextCursor: null }], pageParams: [null] };
}

function ids(data: MessagesPages): string[] {
  return data.pages.flatMap((page) => page.items.map((item) => item.id));
}

describe('withStoredMessage', () => {
  it('replaces an optimistic row when the event stream has not delivered the stored row', () => {
    const optimistic = message({ id: 'client-1', clientId: 'client-1', createdAt: 2 });
    const before = message({ id: 'row-0', createdAt: 1 });
    const data = pagesOf([before, optimistic]);
    const stored = message({ id: 'stored-1', clientId: 'client-1', createdAt: 2 });

    const next = withStoredMessage(data, 'client-1', stored);

    expect(ids(next)).toEqual(['row-0', 'stored-1']);
    expect(next.pages[0]?.items.filter((item) => item.id === 'stored-1')).toHaveLength(1);
  });

  it('keeps a single stored row when the event stream already inserted it', () => {
    const optimistic = message({ id: 'client-1', clientId: 'client-1', createdAt: 2 });
    const before = message({ id: 'row-0', createdAt: 1 });
    const eventRow = message({ id: 'stored-1', clientId: 'client-1', createdAt: 2 });
    const data = pagesOf([before, optimistic, eventRow]);
    const stored = message({ id: 'stored-1', clientId: 'client-1', createdAt: 2 });

    const next = withStoredMessage(data, 'client-1', stored);

    expect(
      next.pages.flatMap((page) => page.items.filter((item) => item.id === 'stored-1')),
    ).toHaveLength(1);
    expect(ids(next)).toEqual(['row-0', 'stored-1']);
  });

  it('stays deduped when the same event row arrives after the store', () => {
    const optimistic = message({ id: 'client-1', clientId: 'client-1', createdAt: 2 });
    const data = pagesOf([message({ id: 'row-0', createdAt: 1 }), optimistic]);
    const stored = message({ id: 'stored-1', clientId: 'client-1', createdAt: 2 });

    const next = withMessage(withStoredMessage(data, 'client-1', stored), stored);

    expect(
      next.pages.flatMap((page) => page.items.filter((item) => item.id === 'stored-1')),
    ).toHaveLength(1);
  });
});
