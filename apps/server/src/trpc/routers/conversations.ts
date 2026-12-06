/**
 * Conversation procedures (`data-and-api.md` §2 `conversations`): DM and meal
 * chat summaries, paged messages, sending with idempotency, read pointers,
 * muting, opening a DM and the tab-bar badge (WP3.6).
 */
import {
  CHAT_ERRORS,
  CHAT_PLAN_WINDOW_AFTER_MEET_MS,
  CUISINE_KEYS,
  DM_PREVIEW_CHARS,
  badgeOutput,
  chatMessageSchema,
  conversationGetInput,
  conversationGetOutput,
  conversationsListInput,
  conversationsListOutput,
  markReadInput,
  messagesInput,
  messagesOutput,
  muteInput,
  okOutput,
  openDmInput,
  openDmOutput,
  sendInput,
  type ChatMessage,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, asc, count, desc, eq, gt, isNull, lt } from 'drizzle-orm';

import type { DbHandle } from '../../db';
import {
  conversationMembers,
  conversations,
  mealMembers,
  meals,
  messages,
  places,
  users,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import {
  computeBadge,
  findVisibleConversation,
  firstMessageOf,
  friendUserFor,
  lastMessageOf,
  listVisibleConversations,
  mealConversationTitle,
  newConnectionFor,
  otherDmUser,
  planWindowOpen,
  previewBody,
  SAFETY_TIP_MS,
  senderNameFor,
  senderNamesFor,
  unreadCount,
  userMemberKey,
  type VisibleConversation,
} from '../../social/conversations';
import { areFriends, dmKey, isBlockedEitherWay } from '../../social/relations';
import { router, userProcedure } from '../init';
import type { Context } from '../context';

function chatNotFound(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: '找不到對話' });
}

function nowMs(ctx: Context): number {
  return Math.trunc(ctx.clock.now());
}

function mockWorldOn(ctx: Context): boolean {
  return ctx.mockWorld ?? true;
}

/** The conversation or a NOT_FOUND (never revealing why it is hidden). */
function requireVisible(ctx: Context, conversationId: string): VisibleConversation {
  const userId = ctx.userId;
  if (userId === null) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const visible = findVisibleConversation(ctx.h, userId, mockWorldOn(ctx), conversationId);
  if (visible === null) chatNotFound();
  return visible;
}

/** The `u:` member ids of a conversation that still count as present. */
function memberUserIds(h: DbHandle, conversationId: string): string[] {
  return h.db
    .select({ memberKey: conversationMembers.memberKey })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        isNull(conversationMembers.leftAt),
      ),
    )
    .all()
    .map((row) => row.memberKey)
    .filter((key) => key.startsWith('u:'))
    .map((key) => key.slice(2));
}

function titleFor(h: DbHandle, visible: VisibleConversation): string {
  if (visible.meal !== null) return mealConversationTitle(h, visible.meal);
  const peer = visible.peerId === null ? null : friendUserFor(h, visible.peerId);
  return peer?.displayName ?? '未知使用者';
}

interface ListCursor {
  at: number;
  id: string;
}

function parseCursor(cursor: string | undefined): ListCursor | null {
  if (cursor === undefined) return null;
  const split = cursor.indexOf('|');
  const at = split < 0 ? Number.NaN : Number(cursor.slice(0, split));
  const id = split < 0 ? '' : cursor.slice(split + 1);
  if (!Number.isFinite(at) || id === '') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'cursor 無效' });
  }
  return { at, id };
}

function encodeCursor(at: number, id: string): string {
  return `${at}|${id}`;
}

/** A page row, as `conversations.list` serialises it. */
function summaryFor(h: DbHandle, userId: string, visible: VisibleConversation) {
  const { conversation, member, meal, peerId } = visible;
  const peer = peerId === null ? null : friendUserFor(h, peerId);
  const last = lastMessageOf(h, conversation.id);
  return {
    id: conversation.id,
    kind: conversation.kind,
    title: titleFor(h, visible),
    peer,
    mealId: conversation.mealId,
    mealState: meal?.state ?? null,
    lastMessage:
      last === null
        ? null
        : {
            body: previewBody(last.body, DM_PREVIEW_CHARS),
            senderName: senderNameFor(h, last.senderKey, userId),
            at: last.createdAt,
          },
    unread: unreadCount(h, conversation.id, member.lastReadMessageId, userId),
    lastMessageAt: conversation.lastMessageAt,
    muted: member.muted,
  };
}

/** A stored message as the wire shape (`mine` and the sender's name filled in). */
function chatMessageFor(
  h: DbHandle,
  row: typeof messages.$inferSelect,
  viewerId: string,
): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderKey: row.senderKey,
    mine: row.senderKey === userMemberKey(viewerId),
    senderName: senderNameFor(h, row.senderKey, viewerId),
    kind: row.kind,
    body: row.body,
    createdAt: row.createdAt,
    clientId: row.clientId,
  };
}

interface PlanResult {
  mealId: string;
  placeId: string;
  placeName: string;
  cuisine: (typeof CUISINE_KEYS)[number] | null;
  meetAt: number;
  memberCount: number;
}

/** The soonest decided meal both people joined, still within the plan window. */
function findPlan(h: DbHandle, userId: string, peerId: string, now: number): PlanResult | null {
  const myKey = userMemberKey(userId);
  const peerKey = userMemberKey(peerId);
  const candidates = h.db
    .select({ meal: meals })
    .from(meals)
    .innerJoin(
      mealMembers,
      and(
        eq(mealMembers.mealId, meals.id),
        eq(mealMembers.memberKey, myKey),
        eq(mealMembers.status, 'joined'),
      ),
    )
    .where(and(eq(meals.state, 'decided'), gt(meals.meetAt, now - CHAT_PLAN_WINDOW_AFTER_MEET_MS)))
    .orderBy(asc(meals.meetAt))
    .all();
  for (const candidate of candidates) {
    const meal = candidate.meal;
    if (!planWindowOpen(meal.meetAt, now) || meal.placeId === null) continue;
    const peerMember = h.db
      .select({ mealId: mealMembers.mealId })
      .from(mealMembers)
      .where(
        and(
          eq(mealMembers.mealId, meal.id),
          eq(mealMembers.memberKey, peerKey),
          eq(mealMembers.status, 'joined'),
        ),
      )
      .get();
    if (peerMember === undefined) continue;
    const place = h.db
      .select({ id: places.id, name: places.name, category: places.category })
      .from(places)
      .where(eq(places.id, meal.placeId))
      .get();
    if (place === undefined) continue;
    const joined = h.db
      .select({ n: count() })
      .from(mealMembers)
      .where(and(eq(mealMembers.mealId, meal.id), eq(mealMembers.status, 'joined')))
      .get();
    return {
      mealId: meal.id,
      placeId: place.id,
      placeName: place.name,
      cuisine: CUISINE_KEYS.includes(place.category) ? place.category : null,
      meetAt: meal.meetAt,
      memberCount: joined?.n ?? 0,
    };
  }
  return null;
}

export const conversationsRouter = router({
  list: userProcedure
    .input(conversationsListInput)
    .output(conversationsListOutput)
    .query(({ ctx, input }) => {
      const userId = ctx.userId;
      const cursor = parseCursor(input.cursor);
      let visible = listVisibleConversations(ctx.h, userId, mockWorldOn(ctx));
      if (cursor !== null) {
        visible = visible.filter(
          (entry) =>
            entry.conversation.lastMessageAt < cursor.at ||
            (entry.conversation.lastMessageAt === cursor.at && entry.conversation.id < cursor.id),
        );
      }
      const page = visible.slice(0, input.limit + 1);
      const hasMore = page.length > input.limit;
      const items = page.slice(0, input.limit).map((entry) => summaryFor(ctx.h, userId, entry));
      const last = items[items.length - 1];
      return {
        items,
        nextCursor:
          hasMore && last !== undefined && last.lastMessageAt !== null
            ? encodeCursor(last.lastMessageAt, last.id)
            : null,
      };
    }),

  get: userProcedure
    .input(conversationGetInput)
    .output(conversationGetOutput)
    .query(({ ctx, input }) => {
      const userId = ctx.userId;
      const now = nowMs(ctx);
      const visible = requireVisible(ctx, input.conversationId);
      const { conversation, member, peerId } = visible;
      let showSafetyTip = false;
      if (conversation.kind === 'dm') {
        const first = firstMessageOf(ctx.h, conversation.id);
        const since = first?.createdAt ?? conversation.createdAt;
        showSafetyTip = now - since < SAFETY_TIP_MS;
      }
      return {
        id: conversation.id,
        kind: conversation.kind,
        title: titleFor(ctx.h, visible),
        peer: peerId === null ? null : friendUserFor(ctx.h, peerId),
        newConnection: newConnectionFor(ctx.h, conversation, userId, peerId, now),
        showSafetyTip,
        plan: peerId === null ? null : findPlan(ctx.h, userId, peerId, now),
        muted: member.muted,
        lastReadMessageId: member.lastReadMessageId,
      };
    }),

  messages: userProcedure
    .input(messagesInput)
    .output(messagesOutput)
    .query(({ ctx, input }) => {
      const userId = ctx.userId;
      requireVisible(ctx, input.conversationId);
      const conditions = [eq(messages.conversationId, input.conversationId)];
      if (input.before !== undefined) conditions.push(lt(messages.id, input.before));
      const rows = ctx.h.db
        .select()
        .from(messages)
        .where(and(...conditions))
        .orderBy(desc(messages.id))
        .limit(input.limit + 1)
        .all();
      const hasMore = rows.length > input.limit;
      const pageRows = rows.slice(0, input.limit).reverse();
      const names = senderNamesFor(
        ctx.h,
        pageRows.map((row) => row.senderKey),
        userId,
      );
      const items = pageRows.map((row) => ({
        id: row.id,
        conversationId: row.conversationId,
        senderKey: row.senderKey,
        mine: row.senderKey === userMemberKey(userId),
        senderName: row.senderKey === null ? null : (names.get(row.senderKey) ?? null),
        kind: row.kind,
        body: row.body,
        createdAt: row.createdAt,
        clientId: row.clientId,
      }));
      const oldest = items[0];
      return { items, nextCursor: hasMore && oldest !== undefined ? oldest.id : null };
    }),

  badge: userProcedure.output(badgeOutput).query(({ ctx }) => {
    return computeBadge(ctx.h, ctx.userId, nowMs(ctx), mockWorldOn(ctx));
  }),

  send: userProcedure
    .input(sendInput)
    .output(chatMessageSchema)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const myKey = userMemberKey(userId);
      const now = nowMs(ctx);
      const conversation = ctx.h.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, input.conversationId))
        .get();
      if (conversation === undefined) chatNotFound();

      if (conversation.kind === 'dm') {
        const member = ctx.h.db
          .select({ memberKey: conversationMembers.memberKey })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, conversation.id),
              eq(conversationMembers.memberKey, myKey),
              isNull(conversationMembers.leftAt),
            ),
          )
          .get();
        const peerId = member === undefined ? null : otherDmUser(ctx.h, conversation.id, userId);
        if (peerId !== null && isBlockedEitherWay(ctx.h, userId, peerId)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: CHAT_ERRORS.BLOCKED });
        }
      }

      requireVisible(ctx, input.conversationId);

      const result = ctx.h.db.transaction((tx) => {
        const inserted = tx
          .insert(messages)
          .values({
            id: createRuntimeIds(ctx.clock).next(),
            conversationId: input.conversationId,
            senderKey: myKey,
            kind: 'text',
            body: input.body,
            clientId: input.clientId,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        const row = tx
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, input.conversationId),
              eq(messages.clientId, input.clientId),
            ),
          )
          .get();
        if (row === undefined) {
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
        }
        if (row.senderKey !== myKey) {
          throw new TRPCError({ code: 'CONFLICT', message: CHAT_ERRORS.CLIENT_ID_CONFLICT });
        }
        if (inserted.changes === 0) return { row, created: false };
        tx.update(conversations)
          .set({ lastMessageAt: now })
          .where(eq(conversations.id, input.conversationId))
          .run();
        tx.update(conversationMembers)
          .set({ lastReadMessageId: row.id })
          .where(
            and(
              eq(conversationMembers.conversationId, input.conversationId),
              eq(conversationMembers.memberKey, myKey),
            ),
          )
          .run();
        return { row, created: true };
      });

      if (result.created) {
        const eventMessage = {
          id: result.row.id,
          conversationId: result.row.conversationId,
          senderKey: result.row.senderKey,
          kind: result.row.kind,
          body: result.row.body,
          createdAt: result.row.createdAt,
        };
        const members = memberUserIds(ctx.h, input.conversationId);
        for (const memberId of members) {
          ctx.hub.publishToUser(memberId, {
            type: 'message',
            conversationId: input.conversationId,
            message: eventMessage,
          });
        }
        for (const memberId of members) {
          if (memberId === userId) continue;
          ctx.hub.publishToUser(memberId, {
            type: 'badge',
            ...computeBadge(ctx.h, memberId, now, mockWorldOn(ctx)),
          });
        }
      }

      return chatMessageFor(ctx.h, result.row, userId);
    }),

  markRead: userProcedure
    .input(markReadInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const myKey = userMemberKey(userId);
      const visible = requireVisible(ctx, input.conversationId);
      const message = ctx.h.db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId)),
        )
        .get();
      if (message === undefined) chatNotFound();

      const current = visible.member.lastReadMessageId;
      if (current === null || input.messageId > current) {
        ctx.h.db
          .update(conversationMembers)
          .set({ lastReadMessageId: input.messageId })
          .where(
            and(
              eq(conversationMembers.conversationId, input.conversationId),
              eq(conversationMembers.memberKey, myKey),
            ),
          )
          .run();
        for (const memberId of memberUserIds(ctx.h, input.conversationId)) {
          if (memberId === userId) continue;
          ctx.hub.publishToUser(memberId, {
            type: 'conversation.read',
            conversationId: input.conversationId,
            memberKey: myKey,
            messageId: input.messageId,
          });
        }
        ctx.hub.publishToUser(userId, {
          type: 'badge',
          ...computeBadge(ctx.h, userId, nowMs(ctx), mockWorldOn(ctx)),
        });
      }
      return { ok: true as const };
    }),

  mute: userProcedure
    .input(muteInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      requireVisible(ctx, input.conversationId);
      ctx.h.db
        .update(conversationMembers)
        .set({ muted: input.on })
        .where(
          and(
            eq(conversationMembers.conversationId, input.conversationId),
            eq(conversationMembers.memberKey, userMemberKey(userId)),
          ),
        )
        .run();
      return { ok: true as const };
    }),

  openDm: userProcedure
    .input(openDmInput)
    .output(openDmOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      if (input.userId === userId) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: '不能私訊自己' });
      }
      if (isBlockedEitherWay(ctx.h, userId, input.userId)) chatNotFound();
      const target = ctx.h.db
        .select({ status: users.status, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, input.userId))
        .get();
      if (target === undefined || target.deletedAt !== null || target.status !== 'active') {
        chatNotFound();
      }

      const key = dmKey(userId, input.userId);
      const existing = ctx.h.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.dmKey, key))
        .get();
      if (existing !== undefined) {
        const myMember = ctx.h.db
          .select({ memberKey: conversationMembers.memberKey })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, existing.id),
              eq(conversationMembers.memberKey, userMemberKey(userId)),
            ),
          )
          .get();
        const theirMember = ctx.h.db
          .select({ memberKey: conversationMembers.memberKey })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, existing.id),
              eq(conversationMembers.memberKey, userMemberKey(input.userId)),
            ),
          )
          .get();
        if (myMember === undefined || theirMember === undefined) {
          if (!areFriends(ctx.h, userId, input.userId)) chatNotFound();
        }
      } else if (!areFriends(ctx.h, userId, input.userId)) {
        chatNotFound();
      }

      const now = nowMs(ctx);
      const id = ctx.h.db.transaction((tx) => {
        tx.insert(conversations)
          .values({
            id: createRuntimeIds(ctx.clock).next(),
            kind: 'dm',
            mealId: null,
            dmKey: key,
            lastMessageAt: now,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        const row = tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.dmKey, key))
          .get();
        if (row === undefined) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
        for (const memberId of [userId, input.userId]) {
          tx.insert(conversationMembers)
            .values({
              conversationId: row.id,
              memberKey: userMemberKey(memberId),
              lastReadMessageId: null,
              muted: false,
              joinedAt: now,
              leftAt: null,
              createdAt: now,
            })
            .onConflictDoNothing()
            .run();
        }
        return row.id;
      });
      return { conversationId: id };
    }),
});
