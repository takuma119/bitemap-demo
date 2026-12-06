import { afterAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile, insertRow } from '../db/test-fixtures';
import {
  areFriends,
  blockedEitherWaySet,
  dmKey,
  friendIds,
  friendshipCreatedAt,
  isBlockedEitherWay,
  pairKey,
} from './relations';

const NOW = 1_800_000_000_000;

const handles: DbHandle[] = [];

afterAll(() => {
  for (const h of handles) if (h.sqlite.open) h.close();
  handles.length = 0;
});

function makeDb(): DbHandle {
  const h = createTestDb();
  handles.push(h);
  return h;
}

function befriend(h: DbHandle, a: string, b: string, createdAt = NOW): void {
  const { low, high } = pairKey(a, b);
  insertRow(h.sqlite, 'friendships', {
    user_low: low,
    user_high: high,
    source: 'request',
    created_at: createdAt,
  });
}

function block(h: DbHandle, blockerId: string, blockedId: string): void {
  insertRow(h.sqlite, 'blocks', { blocker_id: blockerId, blocked_id: blockedId, created_at: NOW });
}

describe('relations', () => {
  it('orders the pair lexicographically and keys DMs on it', () => {
    const a = '01901234-5678-7abc-8def-000000000001';
    const b = '01901234-5678-7abc-8def-000000000002';
    expect(pairKey(b, a)).toEqual({ low: a, high: b });
    expect(pairKey(a, b)).toEqual({ low: a, high: b });
    expect(dmKey(b, a)).toBe(`${a}|${b}`);
    expect(dmKey(a, b)).toBe(dmKey(b, a));
  });

  it('reads friendships from either side', () => {
    const h = makeDb();
    const a = createUserWithProfile(h.sqlite);
    const b = createUserWithProfile(h.sqlite);
    const c = createUserWithProfile(h.sqlite);
    befriend(h, a, b);

    expect(areFriends(h, a, b)).toBe(true);
    expect(areFriends(h, b, a)).toBe(true);
    expect(areFriends(h, a, c)).toBe(false);
    expect(friendshipCreatedAt(h, b, a)).toBe(NOW);
    expect(friendshipCreatedAt(h, a, c)).toBeNull();
    expect(friendIds(h, a)).toEqual(new Set([b]));
    expect(friendIds(h, b)).toEqual(new Set([a]));
    expect(friendIds(h, c)).toEqual(new Set());
  });

  it('sees blocks in either direction, and only those', () => {
    const h = makeDb();
    const me = createUserWithProfile(h.sqlite);
    const them = createUserWithProfile(h.sqlite);
    const stranger = createUserWithProfile(h.sqlite);
    block(h, them, me);

    expect(isBlockedEitherWay(h, me, them)).toBe(true);
    expect(isBlockedEitherWay(h, them, me)).toBe(true);
    expect(isBlockedEitherWay(h, me, stranger)).toBe(false);
    expect(blockedEitherWaySet(h, me)).toEqual(new Set([them]));
    expect(blockedEitherWaySet(h, them)).toEqual(new Set([me]));
    expect(blockedEitherWaySet(h, stranger)).toEqual(new Set());
  });

  it('collects blocks both ways in one set', () => {
    const h = makeDb();
    const me = createUserWithProfile(h.sqlite);
    const iBlocked = createUserWithProfile(h.sqlite);
    const blocksMe = createUserWithProfile(h.sqlite);
    block(h, me, iBlocked);
    block(h, blocksMe, me);

    expect(blockedEitherWaySet(h, me)).toEqual(new Set([iBlocked, blocksMe]));
  });
});
