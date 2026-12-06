import { describe, expect, it } from 'vitest';

import {
  FRIEND_ERRORS,
  addByQrInput,
  addByQrOutput,
  friendIncomingOutput,
  friendRowSchema,
  friendSearchInput,
  friendSearchOutput,
  friendSuggestionsOutput,
  friendsListOutput,
  friendsOverviewOutput,
  myQrOutput,
} from './friends-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';
const MEAL_ID = '01901234-5678-7abc-8def-0123456789ac';

const USER = {
  userId: ID,
  displayName: '阿哲',
  handle: 'ajer01',
  species: 'pig' as const,
  colour: 'orig' as const,
  hat: null,
  acc: null,
  titleKey: 'newbie',
};

describe('friends api schemas', () => {
  it('round-trips a friend row and list', () => {
    const row = { ...USER, ateTogether: 4, newConnection: true, since: 1_800_000_000_000 };
    expect(friendRowSchema.parse(row)).toEqual(row);
    expect(friendsListOutput.parse({ items: [row] })).toEqual({ items: [row] });
    expect(
      friendsOverviewOutput.parse({ friendCount: 3, inviteCount: 0, requestCount: 2 }),
    ).toEqual({ friendCount: 3, inviteCount: 0, requestCount: 2 });
  });

  it('trims the search query and bounds it', () => {
    expect(friendSearchInput.parse({ q: '  ajer01 ' })).toEqual({ q: 'ajer01' });
    expect(friendSearchInput.safeParse({ q: '   ' }).success).toBe(false);
    expect(friendSearchInput.safeParse({ q: 'x'.repeat(41) }).success).toBe(false);
  });

  it('returns a search hit with its relation, or null', () => {
    expect(friendSearchOutput.parse({ user: { ...USER, relation: 'incoming' } })).toEqual({
      user: { ...USER, relation: 'incoming' },
    });
    expect(friendSearchOutput.parse({ user: null })).toEqual({ user: null });
    expect(friendSearchOutput.safeParse({ user: { ...USER, relation: 'blocked' } }).success).toBe(
      false,
    );
  });

  it('parses incoming requests and suggestions', () => {
    const request = { requestId: ID, from: USER, createdAt: 1_800_000_000_000 };
    expect(friendIncomingOutput.parse({ items: [request] })).toEqual({ items: [request] });
    expect(
      friendSuggestionsOutput.parse({
        items: [{ user: USER, placeName: '拉麵職人', mealId: MEAL_ID, at: 1_800_000_000_000 }],
      }),
    ).toMatchObject({ items: [{ placeName: '拉麵職人' }] });
  });

  it('parses the QR pair', () => {
    const qr = {
      token: 'token-value',
      url: 'bitemap://friend?token=token-value',
      expiresAt: 1_800_000_000_000,
    };
    expect(myQrOutput.parse(qr)).toEqual(qr);
    expect(addByQrInput.parse({ token: 't'.repeat(512) })).toEqual({ token: 't'.repeat(512) });
    expect(addByQrInput.safeParse({ token: 't'.repeat(513) }).success).toBe(false);
    expect(addByQrOutput.parse({ user: USER, status: 'friends' })).toEqual({
      user: USER,
      status: 'friends',
    });
  });

  it('ships short Chinese error messages', () => {
    for (const message of Object.values(FRIEND_ERRORS)) {
      expect(message.length).toBeGreaterThan(0);
      expect(message.length).toBeLessThanOrEqual(20);
    }
  });
});
