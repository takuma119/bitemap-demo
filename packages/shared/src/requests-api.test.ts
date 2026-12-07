import { describe, expect, it } from 'vitest';

import {
  REQUEST_ERRORS,
  requestInboxItemSchema,
  requestSendInput,
  requestSendOutput,
} from './requests-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';
const GHOST_ID = 'AbCdEfGh_-012345';

const ITEM = {
  id: ID,
  alias: '害羞的蛋餅',
  species: 'pig' as const,
  colour: 'orig' as const,
  hat: null,
  foodKey: 'ramen' as const,
  body: '要不要一起吃拉麵？',
  createdAt: 1_800_000_000_000,
};

describe('requests api schemas', () => {
  it('requires a non-blank body no longer than 80 characters', () => {
    expect(requestSendInput.parse({ ghostId: GHOST_ID, body: '  嗨  ' })).toEqual({
      ghostId: GHOST_ID,
      body: '嗨',
    });
    for (const body of ['', '   ', 'x'.repeat(81)]) {
      expect(requestSendInput.safeParse({ ghostId: GHOST_ID, body }).success, body).toBe(false);
    }
    expect(requestSendInput.safeParse({ ghostId: GHOST_ID, body: 'x'.repeat(80) }).success).toBe(
      true,
    );
    expect(requestSendInput.safeParse({ ghostId: 'short', body: '嗨' }).success).toBe(false);
  });

  it('keeps sender identity out of an inbox item', () => {
    expect(requestInboxItemSchema.parse(ITEM)).toEqual(ITEM);
    for (const key of ['userId', 'displayName', 'acc'] as const) {
      expect(requestInboxItemSchema.safeParse({ ...ITEM, [key]: 'x' }).success, key).toBe(false);
    }
  });

  it('accepts a ghost food key or none', () => {
    expect(requestInboxItemSchema.safeParse({ ...ITEM, foodKey: null }).success).toBe(true);
    expect(requestInboxItemSchema.safeParse({ ...ITEM, hat: 'ramen' }).success).toBe(true);
  });

  it('has the message-request error copy', () => {
    expect(REQUEST_ERRORS.daily).toBe('今天的訊息請求已經用完了');
    expect(requestSendOutput.parse({ ok: true })).toEqual({ ok: true });
  });
});
