/**
 * How a contributor's name appears (`rules.md` §21): the display name to the
 * author and their friends, 「BiteMap 使用者」 to everyone else. Shared by the
 * edit history (WP2.2) and comments (WP2.7).
 */
import { ANON_CONTRIBUTOR_NAME } from '@bitemap/shared';
import { and, eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { friendships, profiles } from '../db/schema';

function displayNameOf(h: DbHandle, userId: string): string {
  return (
    h.db
      .select({ displayName: profiles.displayName })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .get()?.displayName ?? ANON_CONTRIBUTOR_NAME
  );
}

/** True when `a` and `b` are friends (the pair is stored ordered low/high). */
export function areFriends(h: DbHandle, a: string, b: string): boolean {
  if (a === b) return false;
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  const row = h.db
    .select({ low: friendships.userLow })
    .from(friendships)
    .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)))
    .get();
  return row !== undefined;
}

/** The author's display name to the viewer when allowed, else the anon label. */
export function contributorLabel(h: DbHandle, viewerId: string | null, authorId: string): string {
  if (viewerId !== null && (viewerId === authorId || areFriends(h, viewerId, authorId))) {
    return displayNameOf(h, authorId);
  }
  return ANON_CONTRIBUTOR_NAME;
}

/**
 * The same label rule as `contributorLabel`, for callers that already loaded
 * the author's profile row and the viewer's friend ids in one query (the
 * comment list must not turn into an N+1).
 */
export function contributorLabelOf(
  viewerId: string | null,
  authorId: string,
  displayName: string,
  friendIds: ReadonlySet<string>,
): string {
  if (viewerId !== null && (viewerId === authorId || friendIds.has(authorId))) {
    return displayName;
  }
  return ANON_CONTRIBUTOR_NAME;
}
