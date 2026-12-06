/**
 * Place comments (`rules.md` §21.4): visible comments on counted visits,
 * newest first, with the author's creature. One joined query per page.
 */
import { COMMENT_CARD_COUNT, type PlaceComment } from '@bitemap/shared';
import { and, desc, eq, isNotNull, lt, or, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { friendships, profiles, users, visits } from '../db/schema';
import { contributorLabelOf } from './labels';

/** The keyset cursor is `(comment_at, id)` in this sort order. */
export interface CommentCursor {
  at: number;
  id: string;
}

export function encodeCommentCursor(cursor: CommentCursor): string {
  return Buffer.from(JSON.stringify([cursor.at, cursor.id]), 'utf8').toString('base64url');
}

/** Parses an opaque cursor; `null` means malformed. */
export function decodeCommentCursor(raw: string): CommentCursor | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [at, id] = parsed as unknown[];
  if (typeof at !== 'number' || !Number.isInteger(at) || typeof id !== 'string') return null;
  return { at, id };
}

/** True when mock commenters are visible to this viewer (§20.4). */
function includeMockComments(
  h: DbHandle,
  viewerId: string | null,
  mockWorld: boolean | undefined,
): boolean {
  if (mockWorld === false) return false;
  if (viewerId === null) return true;
  const row = h.db
    .select({ mockVisible: profiles.mockVisible })
    .from(profiles)
    .where(eq(profiles.userId, viewerId))
    .get();
  return row?.mockVisible ?? true;
}

/** The viewer's friends (the pair is stored ordered low/high). */
function friendIdsOf(h: DbHandle, viewerId: string | null): Set<string> {
  if (viewerId === null) return new Set();
  const rows = h.db
    .select({ low: friendships.userLow, high: friendships.userHigh })
    .from(friendships)
    .where(or(eq(friendships.userLow, viewerId), eq(friendships.userHigh, viewerId)))
    .all();
  return new Set(rows.map((row) => (row.low === viewerId ? row.high : row.low)));
}

/** The visibility conditions shared by the page query and the count. */
function visibleCommentsWhere(placeId: string, includeMock: boolean, cursor?: CommentCursor) {
  const conditions = [
    eq(visits.placeId, placeId),
    eq(visits.status, 'counted'),
    isNotNull(visits.comment),
    isNotNull(visits.commentAt),
    eq(visits.commentHidden, false),
  ];
  if (!includeMock) conditions.push(eq(users.isMock, false));
  if (cursor !== undefined) {
    conditions.push(
      or(
        lt(visits.commentAt, cursor.at),
        and(eq(visits.commentAt, cursor.at), lt(visits.id, cursor.id)),
      )!,
    );
  }
  return and(...conditions);
}

export interface CommentPage {
  items: PlaceComment[];
  nextCursor: string | null;
}

export interface CommentListOptions {
  placeId: string;
  viewerId: string | null;
  mockWorld?: boolean;
  limit: number;
  cursor?: CommentCursor;
}

/** `places.comments` (§21.4): one page of visible comments in card order. */
export function listPlaceComments(h: DbHandle, opts: CommentListOptions): CommentPage {
  const includeMock = includeMockComments(h, opts.viewerId, opts.mockWorld);
  const rows = h.db
    .select({
      id: visits.id,
      text: visits.comment,
      at: visits.commentAt,
      authorId: visits.userId,
      displayName: profiles.displayName,
      species: profiles.species,
      colour: profiles.colour,
      hat: profiles.hat,
      acc: profiles.acc,
    })
    .from(visits)
    .innerJoin(profiles, eq(profiles.userId, visits.userId))
    .innerJoin(users, eq(users.id, visits.userId))
    .where(visibleCommentsWhere(opts.placeId, includeMock, opts.cursor))
    .orderBy(desc(visits.commentAt), desc(visits.id))
    .limit(opts.limit + 1)
    .all();

  if (rows.length === 0) return { items: [], nextCursor: null };
  const friendIds = friendIdsOf(h, opts.viewerId);
  const page = rows.slice(0, opts.limit);
  const items: PlaceComment[] = [];
  for (const row of page) {
    if (row.text === null || row.at === null) continue;
    items.push({
      id: row.id,
      text: row.text,
      at: row.at,
      name: contributorLabelOf(opts.viewerId, row.authorId, row.displayName, friendIds),
      species: row.species,
      colour: row.colour,
      hat: row.hat,
      acc: row.acc,
      isMe: opts.viewerId === row.authorId,
      isFriend: opts.viewerId !== null && friendIds.has(row.authorId),
    });
  }
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > opts.limit && last !== undefined && last.at !== null
      ? encodeCommentCursor({ at: last.at, id: last.id })
      : null;
  return { items, nextCursor };
}

/** The card's 「大家說」 slice plus the total visible count. */
export function loadCommentCard(
  h: DbHandle,
  opts: { placeId: string; viewerId: string | null; mockWorld?: boolean },
): { comments: PlaceComment[]; commentCount: number } {
  const includeMock = includeMockComments(h, opts.viewerId, opts.mockWorld);
  const page = listPlaceComments(h, {
    placeId: opts.placeId,
    viewerId: opts.viewerId,
    mockWorld: opts.mockWorld,
    limit: COMMENT_CARD_COUNT,
  });
  const counted = h.db
    .select({ n: sql<number>`count(*)` })
    .from(visits)
    .innerJoin(users, eq(users.id, visits.userId))
    .where(visibleCommentsWhere(opts.placeId, includeMock))
    .get();
  return { comments: page.items, commentCount: counted?.n ?? 0 };
}
