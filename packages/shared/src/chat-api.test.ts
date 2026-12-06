import { describe, expect, it } from 'vitest';

import {
  CHAT_ERRORS,
  badgeOutput,
  chatMessageSchema,
  conversationGetOutput,
  conversationSummarySchema,
  conversationsListInput,
  conversationsListOutput,
  markReadInput,
  messagesInput,
  messagesOutput,
  sendInput,
} from './chat-api';
import { DM_BODY_MAX_CHARS } from './constants';

const ID = '01901234-5678-7abc-8def-0123456789ab';
const OTHER_ID = '01901234-5678-7abc-8def-0123456789ac';
const CLIENT_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

const MESSAGE = {
  id: ID,
  conversationId: OTHER_ID,
  senderKey: `u:${ID}`,
  mine: true,
  senderName: '阿哲',
  kind: 'text' as const,
  body: '今晚吃拉麵',
  createdAt: 1_800_000_000_000,
  clientId: CLIENT_ID,
};

const PEER = {
  userId: ID,
  displayName: '阿哲',
  handle: 'ajer01',
  species: 'pig' as const,
  colour: 'orig' as const,
  hat: null,
  acc: null,
  titleKey: 'newbie',
};

describe('chat api schemas', () => {
  it('round-trips a message and a page', () => {
    expect(chatMessageSchema.parse(MESSAGE)).toEqual(MESSAGE);
    expect(messagesOutput.parse({ items: [MESSAGE], nextCursor: null })).toEqual({
      items: [MESSAGE],
      nextCursor: null,
    });
  });

  it('round-trips a conversation summary and list', () => {
    const summary = {
      id: ID,
      kind: 'dm' as const,
      title: '阿哲',
      peer: PEER,
      mealId: null,
      mealState: null,
      lastMessage: { body: '晚安', senderName: '阿哲', at: 1_800_000_000_000 },
      unread: 2,
      lastMessageAt: 1_800_000_000_000,
      muted: false,
    };
    expect(conversationSummarySchema.parse(summary)).toEqual(summary);
    expect(conversationsListOutput.parse({ items: [summary], nextCursor: 'c1' })).toEqual({
      items: [summary],
      nextCursor: 'c1',
    });
    expect(conversationsListInput.parse({})).toEqual({ limit: 30 });
    expect(conversationsListInput.safeParse({ limit: 51 }).success).toBe(false);
  });

  it('round-trips a DM header with a plan', () => {
    const header = {
      id: ID,
      kind: 'meal' as const,
      title: '拉麵職人',
      peer: null,
      newConnection: false,
      showSafetyTip: true,
      plan: {
        mealId: ID,
        placeId: OTHER_ID,
        placeName: '拉麵職人',
        cuisine: 'ramen' as const,
        meetAt: 1_800_000_000_000,
        memberCount: 4,
      },
      muted: true,
      lastReadMessageId: OTHER_ID,
    };
    expect(conversationGetOutput.parse(header)).toEqual(header);
  });

  it('bounds the DM body after trimming', () => {
    expect(sendInput.parse({ conversationId: ID, body: ' 嗨 ', clientId: CLIENT_ID })).toEqual({
      conversationId: ID,
      body: '嗨',
      clientId: CLIENT_ID,
    });
    expect(
      sendInput.safeParse({ conversationId: ID, body: '   ', clientId: CLIENT_ID }).success,
    ).toBe(false);
    expect(
      sendInput.safeParse({
        conversationId: ID,
        body: '字'.repeat(DM_BODY_MAX_CHARS + 1),
        clientId: CLIENT_ID,
      }).success,
    ).toBe(false);
    expect(
      sendInput.safeParse({ conversationId: ID, body: '嗨', clientId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('parses the remaining paging and badge shapes', () => {
    expect(messagesInput.parse({ conversationId: ID })).toEqual({
      conversationId: ID,
      limit: 30,
    });
    expect(markReadInput.parse({ conversationId: ID, messageId: 'm1' })).toEqual({
      conversationId: ID,
      messageId: 'm1',
    });
    expect(badgeOutput.parse({ meals: 1, requests: 0, bell: 3 })).toEqual({
      meals: 1,
      requests: 0,
      bell: 3,
    });
    expect(badgeOutput.safeParse({ meals: -1, requests: 0, bell: 0 }).success).toBe(false);
  });

  it('ships short Chinese error messages', () => {
    expect(CHAT_ERRORS.BLOCKED).toBe('無法傳送訊息');
    for (const message of Object.values(CHAT_ERRORS)) expect(message.length).toBeGreaterThan(0);
  });
});
