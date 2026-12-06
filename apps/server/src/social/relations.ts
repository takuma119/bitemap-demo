/**
 * Friend and block relation reads (`rules.md` §5–§6). Friendships store the
 * pair ordered low/high and DMs key on the same order, so every helper here
 * goes through `pairKey`/`dmKey`.
 */
import { and, eq, or } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { blocks, friendships } from '../db/schema';

/** The two ids in the lexicographic order `friendships` and conversations use. */
export function pairKey(a: string, b: string): { low: string; high: string } {
  return a < b ? { low: a, high: b } : { low: b, high: a };
}

/** The `conversations.dm_key` of a DM between two users. */
export function dmKey(a: string, b: string): string {
  const { low, high } = pairKey(a, b);
  return `${low}|${high}`;
}

/** True when either side blocked the other (`rules.md` §5 hides both ways). */
export function isBlockedEitherWay(h: DbHandle, a: string, b: string): boolean {
  const row = h.db
    .select({ blockerId: blocks.blockerId })
    .from(blocks)
    .where(
      or(
        and(eq(blocks.blockerId, a), eq(blocks.blockedId, b)),
        and(eq(blocks.blockerId, b), eq(blocks.blockedId, a)),
      ),
    )
    .get();
  return row !== undefined;
}

/** Everyone this user blocked, plus everyone who blocked them. */
export function blockedEitherWaySet(h: DbHandle, userId: string): Set<string> {
  const blocked = h.db
    .select({ id: blocks.blockedId })
    .from(blocks)
    .where(eq(blocks.blockerId, userId))
    .all();
  const blockers = h.db
    .select({ id: blocks.blockerId })
    .from(blocks)
    .where(eq(blocks.blockedId, userId))
    .all();
  return new Set([...blocked, ...blockers].map((row) => row.id));
}

/** True when a friendship row exists for the pair. */
export function areFriends(h: DbHandle, a: string, b: string): boolean {
  const { low, high } = pairKey(a, b);
  const row = h.db
    .select({ userLow: friendships.userLow })
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)))
    .get();
  return row !== undefined;
}

/** When the friendship started, or `null` when the pair are not friends. */
export function friendshipCreatedAt(h: DbHandle, a: string, b: string): number | null {
  const { low, high } = pairKey(a, b);
  const row = h.db
    .select({ createdAt: friendships.createdAt })
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)))
    .get();
  return row?.createdAt ?? null;
}

/** The ids of everyone this user is friends with. */
export function friendIds(h: DbHandle, userId: string): Set<string> {
  const rows = h.db
    .select({ low: friendships.userLow, high: friendships.userHigh })
    .from(friendships)
    .where(or(eq(friendships.userLow, userId), eq(friendships.userHigh, userId)))
    .all();
  return new Set(rows.map((row) => (row.low === userId ? row.high : row.low)));
}
