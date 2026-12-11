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
import { memberDisplayName } from '../../meals/membership';
import { notify } from '../../notifications/notify';
import {
  computeBadge,
  findVisibleConversationFor,
  firstMessageOf,
  friendUserFor,
  lastMessageOf,
  listVisibleConversations,
  listVisibleConversationsFor,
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
  type ChatMember,
  type VisibleConversation,
} from '../../social/conversations';
import { areFriends, dmKey, isBlockedEitherWay } from '../../social/relations';
import { mealRefOf } from '../../meals/refs';
import { guestOrUserProcedure, router, userProcedure } from '../init';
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

interface ChatCallerInfo {
  memberKey: string;
  userId: string | null;
  hubKey: string;
}

/** The chat caller: the signed-in user, else the guest cookie's `g:` identity. */
function chatCaller(ctx: Context): ChatCallerInfo {
  if (ctx.userId !== null) {
    return { memberKey: userMemberKey(ctx.userId), userId: ctx.userId, hubKey: ctx.userId };
  }
  if (ctx.guest !== null) {
    return {
      memberKey: `g:${ctx.guest.guestId}`,
      userId: null,
      hubKey: `g:${ctx.guest.guestId}`,
    };
  }
  throw new TRPCError({ code: 'UNAUTHORIZED' });
}

function chatMemberOf(caller: ChatCallerInfo): ChatMember {
  return { memberKey: caller.memberKey, userId: caller.userId };
}

/** The conversation or a NOT_FOUND (never revealing why it is hidden). */
function requireVisible(ctx: Context, conversationId: string): VisibleConversation {
  const caller = chatCaller(ctx);
  const visible = findVisibleConversationFor(
    ctx.h,
    chatMemberOf(caller),
    mockWorldOn(ctx),
    conversationId,
  );
  if (visible === null) chatNotFound();
  return visible;
}

/**
 * In a meal chat the wire identifies a member by the opaque meal ref; DMs keep
 * the stored `u:`/`g:` key (§8.9).
 */
function wireSenderKey(
  ctx: Context,
  visible: VisibleConversation,
  stored: string | null,
): string | null {
  if (stored === null || visible.meal === null) return stored;
  if (!stored.startsWith('u:') && !stored.startsWith('g:')) return stored;
  if (ctx.keys === undefined) return stored;
  return mealRefOf(ctx.keys.mealRef, visible.meal.id, stored);
}

/** Hub keys of the conversation's active members (`u:` → id, guest → `g:`). */
function conversationMemberHubKeys(h: DbHandle, conversationId: string): string[] {
  return h.sqlite
    .prepare(
      `SELECT member_key AS memberKey FROM conversation_members
        WHERE conversation_id = ? AND left_at IS NULL`,
    )
    .all(conversationId)
    .map((row) => {
      const key = (row as { memberKey: string }).memberKey;
      return key.startsWith('u:') ? key.slice(2) : key;
    });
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
function summaryFor(h: DbHandle, caller: ChatCallerInfo, visible: VisibleConversation) {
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
            senderName: senderNameFor(h, last.senderKey, caller.userId),
            at: last.createdAt,
          },
    unread: unreadCount(h, conversation.id, member.lastReadMessageId, caller.memberKey),
    lastMessageAt: conversation.lastMessageAt,
    muted: member.muted,
  };
}

/** A stored message as the wire shape (`mine` and the sender's name filled in). */
function chatMessageFor(
  ctx: Context,
  visible: VisibleConversation,
  row: typeof messages.$inferSelect,
  caller: ChatCallerInfo,
): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    senderKey: wireSenderKey(ctx, visible, row.senderKey),
    mine: row.senderKey === caller.memberKey,
    senderName: senderNameFor(ctx.h, row.senderKey, caller.userId),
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
  list: guestOrUserProcedure
    .input(conversationsListInput)
    .output(conversationsListOutput)
    .query(({ ctx, input }) => {
      const caller = chatCaller(ctx);
      const cursor = parseCursor(input.cursor);
      let visible =
        caller.userId === null
          ? listVisibleConversationsFor(ctx.h, chatMemberOf(caller), mockWorldOn(ctx))
          : listVisibleConversations(ctx.h, caller.userId, mockWorldOn(ctx));
      if (cursor !== null) {
        visible = visible.filter(
          (entry) =>
            entry.conversation.lastMessageAt < cursor.at ||
            (entry.conversation.lastMessageAt === cursor.at && entry.conversation.id < cursor.id),
        );
      }
      if (input.kind !== undefined) {
        visible = visible.filter((entry) => entry.conversation.kind === input.kind);
      }
      const search = input.search?.toLocaleLowerCase();
      if (search) {
        visible = visible.filter((entry) => {
          const title = titleFor(ctx.h, entry);
          const last = lastMessageOf(ctx.h, entry.conversation.id);
          const preview = last === null ? '' : previewBody(last.body, DM_PREVIEW_CHARS);
          return `${title} ${preview}`.toLocaleLowerCase().includes(search);
        });
      }
      const page = visible.slice(0, input.limit + 1);
      const hasMore = page.length > input.limit;
      const items = page.slice(0, input.limit).map((entry) => summaryFor(ctx.h, caller, entry));
      const last = items[items.length - 1];
      return {
        items,
        nextCursor:
          hasMore && last !== undefined && last.lastMessageAt !== null
            ? encodeCursor(last.lastMessageAt, last.id)
            : null,
      };
    }),

  get: guestOrUserProcedure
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
        newConnection:
          userId === null ? false : newConnectionFor(ctx.h, conversation, userId, peerId, now),
        showSafetyTip,
        plan: userId === null || peerId === null ? null : findPlan(ctx.h, userId, peerId, now),
        muted: member.muted,
        lastReadMessageId: member.lastReadMessageId,
      };
    }),

  messages: guestOrUserProcedure
    .input(messagesInput)
    .output(messagesOutput)
    .query(({ ctx, input }) => {
      const caller = chatCaller(ctx);
      const visible = requireVisible(ctx, input.conversationId);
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
        caller.userId,
      );
      const items = pageRows.map((row) => ({
        id: row.id,
        conversationId: row.conversationId,
        senderKey: wireSenderKey(ctx, visible, row.senderKey),
        mine: row.senderKey === caller.memberKey,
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

  send: guestOrUserProcedure
    .input(sendInput)
    .output(chatMessageSchema)
    .mutation(({ ctx, input }) => {
      const caller = chatCaller(ctx);
      const myKey = caller.memberKey;
      const now = nowMs(ctx);
      const conversation = ctx.h.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, input.conversationId))
        .get();
      if (conversation === undefined) chatNotFound();

      if (conversation.kind === 'dm' && caller.userId !== null) {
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
        const peerId =
          member === undefined ? null : otherDmUser(ctx.h, conversation.id, caller.userId);
        if (peerId !== null && isBlockedEitherWay(ctx.h, caller.userId, peerId)) {
          throw new TRPCError({ code: 'FORBIDDEN', message: CHAT_ERRORS.BLOCKED });
        }
      }

      const visible = requireVisible(ctx, input.conversationId);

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
          senderKey: wireSenderKey(ctx, visible, result.row.senderKey),
          kind: result.row.kind,
          body: result.row.body,
          createdAt: result.row.createdAt,
        };
        const members = conversationMemberHubKeys(ctx.h, input.conversationId);
        for (const memberKey of members) {
          ctx.hub.publishToUser(memberKey, {
            type: 'message',
            conversationId: input.conversationId,
            message: eventMessage,
          });
        }
        for (const memberKey of members) {
          if (memberKey.startsWith('g:') || memberKey === caller.hubKey) continue;
          ctx.hub.publishToUser(memberKey, {
            type: 'badge',
            ...computeBadge(ctx.h, memberKey, now, mockWorldOn(ctx)),
          });
        }

        const senderName = memberDisplayName(ctx.h, caller.memberKey);
        const snippet = [...result.row.body].slice(0, 30).join('');
        const isDm = visible.conversation.kind === 'dm';
        const unmutedRecipients = ctx.h.db
          .select({ memberKey: conversationMembers.memberKey })
          .from(conversationMembers)
          .where(
            and(
              eq(conversationMembers.conversationId, input.conversationId),
              isNull(conversationMembers.leftAt),
              eq(conversationMembers.muted, false),
            ),
          )
          .all();
        for (const row of unmutedRecipients) {
          if (!row.memberKey.startsWith('u:')) continue;
          const recipientId = row.memberKey.slice(2);
          if (recipientId === caller.hubKey) continue;
          void notify(
            {
              h: ctx.h,
              hub: ctx.hub,
              clock: ctx.clock,
              push: ctx.push ?? null,
              mockWorld: mockWorldOn(ctx),
            },
            {
              userId: recipientId,
              actorId: caller.userId ?? undefined,
              kind: isDm ? 'message.dm' : 'message.meal',
              refType: isDm ? 'conversation' : 'meal',
              refId: isDm
                ? input.conversationId
                : (visible.conversation.mealId ?? input.conversationId),
              body: `${senderName}：${snippet}`,
              tag: `conv:${input.conversationId}`,
              bell: false,
            },
          );
        }
      }

      return chatMessageFor(ctx, visible, result.row, caller);
    }),

  markRead: guestOrUserProcedure
    .input(markReadInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const caller = chatCaller(ctx);
      const myKey = caller.memberKey;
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
        const recipients = conversationMemberHubKeys(ctx.h, input.conversationId);
        const readMemberKey = wireSenderKey(ctx, visible, myKey) ?? myKey;
        for (const memberKey of recipients) {
          if (memberKey === caller.hubKey) continue;
          ctx.hub.publishToUser(memberKey, {
            type: 'conversation.read',
            conversationId: input.conversationId,
            memberKey: readMemberKey,
            messageId: input.messageId,
          });
        }
        if (caller.userId !== null) {
          ctx.hub.publishToUser(caller.userId, {
            type: 'badge',
            ...computeBadge(ctx.h, caller.userId, nowMs(ctx), mockWorldOn(ctx)),
          });
        }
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
