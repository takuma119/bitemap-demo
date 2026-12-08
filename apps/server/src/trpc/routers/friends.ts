/**
 * Friend procedures (`rules.md` §6, `data-and-api.md` §2 `friends`): the
 * friend list, handle/phone search, requests, co-arrival suggestions, removal
 * and signed QR tokens.
 */
import {
  DAY_MS,
  FRIEND_ERRORS,
  FRIEND_QR_TTL_MS,
  FRIEND_SUGGESTION_WINDOW_DAYS,
  NEW_FRIEND_DAYS,
  addByQrInput,
  addByQrOutput,
  friendIncomingOutput,
  friendRemoveInput,
  friendRequestInput,
  friendRequestOutput,
  friendRespondInput,
  friendRespondOutput,
  friendSearchInput,
  friendSearchOutput,
  friendSuggestionsOutput,
  friendsListOutput,
  friendsOverviewOutput,
  myQrOutput,
  normalizePhone,
  okOutput,
  type AccKey,
  type ColourKey,
  type FriendRelation,
  type FriendRow,
  type FriendUser,
  type HatKey,
  type SpeciesKey,
  type TitleKey,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, count, desc, eq, gte, inArray, isNotNull, ne, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { notify } from '../../notifications/notify';

import type { DbHandle } from '../../db';
import {
  friendRequests,
  friendships,
  mealInvites,
  mealMembers,
  meals,
  messageRequests,
  places,
  profiles,
  users,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { hidesMock } from '../../mock/visibility';
import { FriendSearchLimitError, FriendSearchLimiter } from '../../social/friend-search-limiter';
import { areFriends, blockedEitherWaySet, friendIds, pairKey } from '../../social/relations';
import type { Context } from '../context';
import { router, userProcedure } from '../init';

const USER_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: FRIEND_ERRORS.NOT_FOUND });

function nowMs(ctx: Context): number {
  return Math.trunc(ctx.clock.now());
}

function mockWorldOn(ctx: Context): boolean {
  return ctx.mockWorld ?? true;
}

function requireLimiter(ctx: Context): FriendSearchLimiter {
  if (ctx.friendSearch === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'friend search limiter missing',
    });
  }
  return ctx.friendSearch;
}

function requireQrKey(ctx: Context): Buffer {
  if (ctx.keys === undefined) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'social keys unavailable' });
  }
  return ctx.keys.friendQr;
}

/** The profile-facing columns shared by friends, search hits and suggestions. */
const PERSON_COLUMNS = {
  userId: users.id,
  status: users.status,
  isMock: users.isMock,
  displayName: profiles.displayName,
  handle: profiles.handle,
  species: profiles.species,
  colour: profiles.colour,
  hat: profiles.hat,
  acc: profiles.acc,
  titleKey: profiles.titleKey,
} as const;

interface PersonRow {
  userId: string;
  status: string;
  isMock: boolean;
  displayName: string;
  handle: string;
  species: SpeciesKey;
  colour: ColourKey;
  hat: HatKey | null;
  acc: AccKey | null;
  titleKey: TitleKey;
}

interface ViewerFilter {
  viewerId: string;
  blocked: Set<string>;
  hidesMock: boolean;
}

function filterFor(h: DbHandle, viewerId: string, mockWorld: boolean): ViewerFilter {
  return {
    viewerId,
    blocked: blockedEitherWaySet(h, viewerId),
    hidesMock: hidesMock(h, viewerId, mockWorld),
  };
}

/** `rules.md` §5/§20.4: active, not me, not blocked either way, mock visible. */
function visiblePerson(person: PersonRow, filter: ViewerFilter): boolean {
  if (person.userId === filter.viewerId) return false;
  if (person.status !== 'active') return false;
  if (filter.blocked.has(person.userId)) return false;
  if (person.isMock && filter.hidesMock) return false;
  return true;
}

function toFriendUser(person: PersonRow): FriendUser {
  return {
    userId: person.userId,
    displayName: person.displayName,
    handle: person.handle,
    species: person.species,
    colour: person.colour,
    hat: person.hat,
    acc: person.acc,
    titleKey: person.titleKey,
  };
}

function loadPerson(h: DbHandle, userId: string): PersonRow | undefined {
  return h.db
    .select(PERSON_COLUMNS)
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .get();
}

function loadPersons(h: DbHandle, ids: readonly string[]): Map<string, PersonRow> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = h.db
    .select(PERSON_COLUMNS)
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(inArray(users.id, unique))
    .all();
  return new Map(rows.map((row) => [row.userId, row]));
}

/** Done meals where both the viewer and each friend arrived, keyed by friend id. */
function sharedMealCounts(h: DbHandle, viewerId: string): Map<string, number> {
  const myMember = alias(mealMembers, 'me_member');
  const theirMember = alias(mealMembers, 'them_member');
  const rows = h.db
    .select({ userId: theirMember.userId, n: count() })
    .from(meals)
    .innerJoin(
      myMember,
      and(
        eq(myMember.mealId, meals.id),
        eq(myMember.userId, viewerId),
        isNotNull(myMember.arrivedAt),
      ),
    )
    .innerJoin(
      theirMember,
      and(
        eq(theirMember.mealId, meals.id),
        isNotNull(theirMember.userId),
        isNotNull(theirMember.arrivedAt),
        ne(theirMember.userId, viewerId),
      ),
    )
    .where(eq(meals.state, 'done'))
    .groupBy(theirMember.userId)
    .all();
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.userId !== null) counts.set(row.userId, row.n);
  }
  return counts;
}

function listFriendRows(
  h: DbHandle,
  viewerId: string,
  mockWorld: boolean,
  now: number,
): FriendRow[] {
  const links = h.db
    .select({
      low: friendships.userLow,
      high: friendships.userHigh,
      createdAt: friendships.createdAt,
    })
    .from(friendships)
    .where(or(eq(friendships.userLow, viewerId), eq(friendships.userHigh, viewerId)))
    .all();
  if (links.length === 0) return [];

  const filter = filterFor(h, viewerId, mockWorld);
  const persons = loadPersons(
    h,
    links.map((link) => (link.low === viewerId ? link.high : link.low)),
  );
  const shared = sharedMealCounts(h, viewerId);
  const rows: FriendRow[] = [];
  for (const link of links) {
    const peerId = link.low === viewerId ? link.high : link.low;
    const person = persons.get(peerId);
    if (person === undefined || !visiblePerson(person, filter)) continue;
    rows.push({
      ...toFriendUser(person),
      ateTogether: shared.get(peerId) ?? 0,
      newConnection: now - link.createdAt < NEW_FRIEND_DAYS * DAY_MS,
      since: link.createdAt,
    });
  }
  rows.sort(
    (a, b) =>
      a.displayName.localeCompare(b.displayName, 'zh-Hant') || a.userId.localeCompare(b.userId),
  );
  return rows;
}

function pendingRequest(
  h: DbHandle,
  fromUserId: string,
  toUserId: string,
): { id: string } | undefined {
  return h.db
    .select({ id: friendRequests.id })
    .from(friendRequests)
    .where(
      and(
        eq(friendRequests.fromUserId, fromUserId),
        eq(friendRequests.toUserId, toUserId),
        eq(friendRequests.status, 'pending'),
      ),
    )
    .orderBy(desc(friendRequests.createdAt))
    .get();
}

function relationFor(h: DbHandle, viewerId: string, otherId: string): FriendRelation {
  if (areFriends(h, viewerId, otherId)) return 'friend';
  if (pendingRequest(h, viewerId, otherId) !== undefined) return 'requested';
  if (pendingRequest(h, otherId, viewerId) !== undefined) return 'incoming';
  return 'none';
}

function qrInvalid(): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_INVALID });
}

function qrExpired(): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_EXPIRED });
}

/** `base64url(JSON{u,e,n})`, signed with HMAC-SHA256 over the encoded payload. */
function signQrPayload(payloadPart: string, key: Buffer): string {
  return createHmac('sha256', key).update(payloadPart).digest('base64url');
}

export const friendsRouter = router({
  list: userProcedure.output(friendsListOutput).query(({ ctx }) => ({
    items: listFriendRows(ctx.h, ctx.userId, mockWorldOn(ctx), nowMs(ctx)),
  })),

  overview: userProcedure.output(friendsOverviewOutput).query(({ ctx }) => {
    const userId = ctx.userId;
    const now = nowMs(ctx);
    const mockWorld = mockWorldOn(ctx);
    const hides = hidesMock(ctx.h, userId, mockWorld);

    const friendCount = listFriendRows(ctx.h, userId, mockWorld, now).length;

    const inviteRows = ctx.h.db
      .select({ state: meals.state, meetAt: meals.meetAt, isMock: meals.isMock })
      .from(mealInvites)
      .innerJoin(meals, eq(meals.id, mealInvites.mealId))
      .where(and(eq(mealInvites.toUserId, userId), eq(mealInvites.status, 'pending')))
      .all();
    const inviteCount = inviteRows.filter(
      (row) =>
        row.state !== 'cancelled' &&
        row.state !== 'expired' &&
        row.meetAt > now &&
        !(hides && row.isMock),
    ).length;

    const blocked = blockedEitherWaySet(ctx.h, userId);
    const requestRows = ctx.h.db
      .select({ fromUserId: messageRequests.fromUserId, isMock: users.isMock })
      .from(messageRequests)
      .innerJoin(users, eq(users.id, messageRequests.fromUserId))
      .where(and(eq(messageRequests.toUserId, userId), eq(messageRequests.status, 'pending')))
      .all();
    const requestCount = requestRows.filter(
      (row) => !blocked.has(row.fromUserId) && !(hides && row.isMock),
    ).length;

    return { friendCount, inviteCount, requestCount };
  }),

  search: userProcedure
    .input(friendSearchInput)
    .output(friendSearchOutput)
    .query(({ ctx, input }) => {
      const userId = ctx.userId;
      const phone = normalizePhone(input.q);

      const limit = requireLimiter(ctx).record(userId, phone !== null);
      if (!limit.ok) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: FRIEND_ERRORS.SEARCH_RATE_LIMITED,
          cause: new FriendSearchLimitError(limit.retryAt),
        });
      }

      let person: PersonRow | undefined;
      if (phone !== null) {
        // Exact match only: never LIKE, prefix or substring.
        person = ctx.h.db
          .select(PERSON_COLUMNS)
          .from(users)
          .innerJoin(profiles, eq(profiles.userId, users.id))
          .where(and(eq(users.phoneE164, phone), eq(profiles.phoneSearchable, true)))
          .get();
      } else {
        const raw = input.q.startsWith('@') ? input.q.slice(1) : input.q;
        const needle = raw.toLowerCase();
        if (needle.length > 0) {
          person = ctx.h.db
            .select(PERSON_COLUMNS)
            .from(users)
            .innerJoin(profiles, eq(profiles.userId, users.id))
            .where(eq(profiles.handle, needle))
            .get();
        }
      }

      const filter = filterFor(ctx.h, userId, mockWorldOn(ctx));
      if (person === undefined || !visiblePerson(person, filter)) {
        return { user: null };
      }
      return {
        user: { ...toFriendUser(person), relation: relationFor(ctx.h, userId, person.userId) },
      };
    }),

  incoming: userProcedure.output(friendIncomingOutput).query(({ ctx }) => {
    const userId = ctx.userId;
    const rows = ctx.h.db
      .select({
        requestId: friendRequests.id,
        fromUserId: friendRequests.fromUserId,
        createdAt: friendRequests.createdAt,
      })
      .from(friendRequests)
      .where(and(eq(friendRequests.toUserId, userId), eq(friendRequests.status, 'pending')))
      .orderBy(desc(friendRequests.createdAt))
      .all();

    const filter = filterFor(ctx.h, userId, mockWorldOn(ctx));
    const persons = loadPersons(
      ctx.h,
      rows.map((row) => row.fromUserId),
    );
    const items = [];
    for (const row of rows) {
      const person = persons.get(row.fromUserId);
      if (person === undefined || !visiblePerson(person, filter)) continue;
      items.push({
        requestId: row.requestId,
        from: toFriendUser(person),
        createdAt: row.createdAt,
      });
    }
    return { items };
  }),

  suggestions: userProcedure.output(friendSuggestionsOutput).query(({ ctx }) => {
    const userId = ctx.userId;
    const now = nowMs(ctx);
    const windowStart = now - FRIEND_SUGGESTION_WINDOW_DAYS * DAY_MS;

    const myMember = alias(mealMembers, 'me_member');
    const theirMember = alias(mealMembers, 'them_member');
    const rows = ctx.h.db
      .select({
        userId: theirMember.userId,
        mealId: meals.id,
        at: meals.meetAt,
        placeName: places.name,
        mealTitle: meals.title,
      })
      .from(meals)
      .innerJoin(
        myMember,
        and(
          eq(myMember.mealId, meals.id),
          eq(myMember.userId, userId),
          isNotNull(myMember.arrivedAt),
        ),
      )
      .innerJoin(
        theirMember,
        and(
          eq(theirMember.mealId, meals.id),
          isNotNull(theirMember.userId),
          isNotNull(theirMember.arrivedAt),
          ne(theirMember.userId, userId),
        ),
      )
      .leftJoin(places, eq(places.id, meals.placeId))
      .where(and(eq(meals.state, 'done'), gte(meals.meetAt, windowStart)))
      .orderBy(desc(meals.meetAt))
      .all();

    const friends = friendIds(ctx.h, userId);
    const pendingRows = ctx.h.db
      .select({ fromUserId: friendRequests.fromUserId, toUserId: friendRequests.toUserId })
      .from(friendRequests)
      .where(
        and(
          eq(friendRequests.status, 'pending'),
          or(eq(friendRequests.fromUserId, userId), eq(friendRequests.toUserId, userId)),
        ),
      )
      .all();
    const pendingPeers = new Set(
      pendingRows.map((row) => (row.fromUserId === userId ? row.toUserId : row.fromUserId)),
    );

    const filter = filterFor(ctx.h, userId, mockWorldOn(ctx));
    const persons = loadPersons(
      ctx.h,
      rows.map((row) => row.userId).filter((id): id is string => id !== null),
    );

    const seen = new Set<string>();
    const items = [];
    for (const row of rows) {
      if (items.length >= 5) break;
      if (row.userId === null || seen.has(row.userId)) continue;
      seen.add(row.userId);
      const person = persons.get(row.userId);
      if (person === undefined || !visiblePerson(person, filter)) continue;
      if (friends.has(row.userId) || pendingPeers.has(row.userId)) continue;
      items.push({
        user: toFriendUser(person),
        placeName: row.placeName ?? row.mealTitle,
        mealId: row.mealId,
        at: row.at,
      });
    }
    return { items };
  }),

  myQr: userProcedure.output(myQrOutput).query(({ ctx }) => {
    const userId = ctx.userId;
    const key = requireQrKey(ctx);
    const now = nowMs(ctx);
    const expiresAt = now + FRIEND_QR_TTL_MS;
    const payloadPart = Buffer.from(
      JSON.stringify({ u: userId, e: expiresAt, n: randomBytes(8).toString('base64url') }),
      'utf8',
    ).toString('base64url');
    const token = `${payloadPart}.${signQrPayload(payloadPart, key)}`;
    return { token, url: `/my-qr?add=${token}`, expiresAt };
  }),

  request: userProcedure
    .input(friendRequestInput)
    .output(friendRequestOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const targetId = input.userId;
      if (targetId === userId) throw USER_NOT_FOUND();

      const target = loadPerson(ctx.h, targetId);
      const filter = filterFor(ctx.h, userId, mockWorldOn(ctx));
      if (target === undefined || !visiblePerson(target, filter)) throw USER_NOT_FOUND();

      if (areFriends(ctx.h, userId, targetId)) return { status: 'friends' as const };

      const now = nowMs(ctx);
      const incoming = pendingRequest(ctx.h, targetId, userId);
      if (incoming !== undefined) {
        const { low, high } = pairKey(userId, targetId);
        ctx.h.db.transaction((tx) => {
          tx.insert(friendships)
            .values({ userLow: low, userHigh: high, source: 'request', createdAt: now })
            .onConflictDoNothing()
            .run();
          tx.update(friendRequests)
            .set({ status: 'accepted', decidedAt: now })
            .where(eq(friendRequests.id, incoming.id))
            .run();
        });
        ctx.hub.publishToUser(targetId, { type: 'friend', kind: 'accepted', userId });
        const myName =
          ctx.h.db
            .select({ displayName: profiles.displayName })
            .from(profiles)
            .where(eq(profiles.userId, userId))
            .get()?.displayName ?? '';
        void notify(
          {
            h: ctx.h,
            hub: ctx.hub,
            clock: ctx.clock,
            push: ctx.push ?? null,
            mockWorld: ctx.mockWorld ?? true,
          },
          {
            userId: targetId,
            actorId: userId,
            kind: 'friend.accepted',
            refType: 'user',
            refId: userId,
            body: `${myName} 接受了`,
          },
        );
        return { status: 'friends' as const };
      }

      if (pendingRequest(ctx.h, userId, targetId) !== undefined) {
        return { status: 'requested' as const };
      }

      ctx.h.db
        .insert(friendRequests)
        .values({
          id: createRuntimeIds(ctx.clock).next(),
          fromUserId: userId,
          toUserId: targetId,
          status: 'pending',
          decidedAt: null,
          createdAt: now,
        })
        .run();
      ctx.hub.publishToUser(targetId, { type: 'friend', kind: 'request', userId });
      const myName =
        ctx.h.db
          .select({ displayName: profiles.displayName })
          .from(profiles)
          .where(eq(profiles.userId, userId))
          .get()?.displayName ?? '';
      void notify(
        {
          h: ctx.h,
          hub: ctx.hub,
          clock: ctx.clock,
          push: ctx.push ?? null,
          mockWorld: ctx.mockWorld ?? true,
        },
        {
          userId: targetId,
          actorId: userId,
          kind: 'friend.request',
          refType: 'user',
          refId: userId,
          body: `${myName} 想加你好友`,
        },
      );
      return { status: 'requested' as const };
    }),

  respond: userProcedure
    .input(friendRespondInput)
    .output(friendRespondOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const request = ctx.h.db
        .select({
          id: friendRequests.id,
          fromUserId: friendRequests.fromUserId,
          toUserId: friendRequests.toUserId,
          status: friendRequests.status,
        })
        .from(friendRequests)
        .where(eq(friendRequests.id, input.requestId))
        .get();
      if (request === undefined || request.toUserId !== userId || request.status !== 'pending') {
        throw USER_NOT_FOUND();
      }

      const now = nowMs(ctx);
      if (!input.accept) {
        ctx.h.db
          .update(friendRequests)
          .set({ status: 'declined', decidedAt: now })
          .where(eq(friendRequests.id, request.id))
          .run();
        return { status: 'declined' as const };
      }

      const { low, high } = pairKey(userId, request.fromUserId);
      ctx.h.db.transaction((tx) => {
        tx.insert(friendships)
          .values({ userLow: low, userHigh: high, source: 'request', createdAt: now })
          .onConflictDoNothing()
          .run();
        tx.update(friendRequests)
          .set({ status: 'accepted', decidedAt: now })
          .where(eq(friendRequests.id, request.id))
          .run();
      });
      ctx.hub.publishToUser(request.fromUserId, {
        type: 'friend',
        kind: 'accepted',
        userId,
      });
      const myName =
        ctx.h.db
          .select({ displayName: profiles.displayName })
          .from(profiles)
          .where(eq(profiles.userId, userId))
          .get()?.displayName ?? '';
      void notify(
        {
          h: ctx.h,
          hub: ctx.hub,
          clock: ctx.clock,
          push: ctx.push ?? null,
          mockWorld: ctx.mockWorld ?? true,
        },
        {
          userId: request.fromUserId,
          actorId: userId,
          kind: 'friend.accepted',
          refType: 'user',
          refId: userId,
          body: `${myName} 接受了`,
        },
      );
      return { status: 'friends' as const };
    }),

  remove: userProcedure
    .input(friendRemoveInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const { low, high } = pairKey(ctx.userId, input.userId);
      ctx.h.db
        .delete(friendships)
        .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)))
        .run();
      return { ok: true as const };
    }),

  addByQr: userProcedure
    .input(addByQrInput)
    .output(addByQrOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const key = requireQrKey(ctx);

      const dot = input.token.indexOf('.');
      if (dot <= 0 || dot !== input.token.lastIndexOf('.')) qrInvalid();
      const payloadPart = input.token.slice(0, dot);
      const signaturePart = input.token.slice(dot + 1);
      if (payloadPart.length === 0 || signaturePart.length === 0) qrInvalid();

      const expected = createHmac('sha256', key).update(payloadPart).digest();
      const provided = Buffer.from(signaturePart, 'base64url');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        qrInvalid();
      }

      let payload: { u?: unknown; e?: unknown };
      try {
        const parsed: unknown = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
        if (typeof parsed !== 'object' || parsed === null) qrInvalid();
        payload = parsed;
      } catch {
        qrInvalid();
      }
      if (typeof payload.u !== 'string' || payload.u.length === 0) qrInvalid();
      if (typeof payload.e !== 'number' || !Number.isFinite(payload.e)) qrInvalid();

      const now = nowMs(ctx);
      if (now >= payload.e) qrExpired();
      if (payload.u === userId) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: FRIEND_ERRORS.QR_SELF });
      }

      const owner = loadPerson(ctx.h, payload.u);
      const filter = filterFor(ctx.h, userId, mockWorldOn(ctx));
      if (owner === undefined || !visiblePerson(owner, filter)) throw USER_NOT_FOUND();

      const { low, high } = pairKey(userId, owner.userId);
      ctx.h.db.transaction((tx) => {
        tx.insert(friendships)
          .values({ userLow: low, userHigh: high, source: 'qr', createdAt: now })
          .onConflictDoNothing()
          .run();
        tx.update(friendRequests)
          .set({ status: 'accepted', decidedAt: now })
          .where(
            and(
              eq(friendRequests.status, 'pending'),
              or(
                and(
                  eq(friendRequests.fromUserId, userId),
                  eq(friendRequests.toUserId, owner.userId),
                ),
                and(
                  eq(friendRequests.fromUserId, owner.userId),
                  eq(friendRequests.toUserId, userId),
                ),
              ),
            ),
          )
          .run();
      });
      ctx.hub.publishToUser(owner.userId, { type: 'friend', kind: 'accepted', userId });
      return { user: toFriendUser(owner), status: 'friends' as const };
    }),
});
