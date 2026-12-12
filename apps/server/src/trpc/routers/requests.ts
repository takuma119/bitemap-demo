/**
 * Message-request procedures (`rules.md` §6, `data-and-api.md` §2 `requests`):
 * a stranger asks a ghost for a conversation. The request is the only way into
 * a DM with someone the viewer has never met; the recipient sees the sender
 * only as their send-day alias.
 */
import {
  DAY_MS,
  MESSAGE_REQUEST_COOLDOWN_MS,
  MESSAGE_REQUEST_DAILY_LIMIT,
  REQUEST_ERRORS,
  okOutput,
  requestAcceptInput,
  requestAcceptOutput,
  requestInboxOutput,
  requestRemoveInput,
  requestSendInput,
  requestSendOutput,
  taipeiDay,
  taipeiDayStart,
  type RequestInboxOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, count, desc, eq, gte, isNotNull, lt } from 'drizzle-orm';

import type { DbHandle } from '../../db';
import {
  conversationMembers,
  conversations,
  friendships,
  intents,
  messageRequests,
  messages,
  profiles,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { notify } from '../../notifications/notify';
import { hidesMock, isMockUser } from '../../mock/visibility';
import { dailyAlias } from '../../privacy/alias';
import { resolveGhost } from '../../privacy/resolve-ghost';
import { isShadowRestricted } from '../../safety/shadow';
import { computeBadge, userMemberKey, type BadgeCounts } from '../../social/conversations';
import { blockedEitherWaySet, dmKey, pairKey } from '../../social/relations';
import type { Context } from '../context';
import { router, userProcedure } from '../init';

/** Demo scenario switch (`DEMO_SCENARIO=on`); overridable for tests. */
export function isDemoScenario(override?: boolean): boolean {
  return override ?? process.env.DEMO_SCENARIO === 'on';
}

/** The demo stranger whose fast reply is previewed in the accept banner. */
export const DEMO_DANBING_NAME = '害羞的蛋餅';
/** The exact demo reply the mock driver sends right after accepting. */
export const DEMO_DANBING_REPLY = '好呀！我也想吃拉麵～校門口見！';

function keysOf(ctx: Context) {
  const keys = ctx.keys;
  if (keys === undefined) {
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'social keys unavailable' });
  }
  return keys;
}

function mockWorldOn(ctx: Context): boolean {
  return ctx.mockWorld ?? true;
}

function notFound(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: REQUEST_ERRORS.notFound });
}

function gone(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: REQUEST_ERRORS.gone });
}

function publishBadge(ctx: Context, userId: string, now: number): BadgeCounts {
  const badge = computeBadge(ctx.h, userId, now, mockWorldOn(ctx));
  ctx.hub.publishToUser(userId, { type: 'badge', ...badge });
  return badge;
}

/** True when `error` is the one-pending-request partial unique violation. */
function isPendingViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed: message_requests.from_user_id')
  );
}

/** True when the pair has a deleted request still inside its cooldown. */
function coolingDown(h: DbHandle, fromUserId: string, toUserId: string, now: number): boolean {
  const row = h.db
    .select({ decidedAt: messageRequests.decidedAt })
    .from(messageRequests)
    .where(
      and(
        eq(messageRequests.fromUserId, fromUserId),
        eq(messageRequests.toUserId, toUserId),
        eq(messageRequests.status, 'deleted'),
        isNotNull(messageRequests.decidedAt),
      ),
    )
    .orderBy(desc(messageRequests.decidedAt))
    .limit(1)
    .get();
  return row?.decidedAt != null && row.decidedAt > now - MESSAGE_REQUEST_COOLDOWN_MS;
}

/** The sender's requests created in the current Taipei day. */
function sentToday(h: DbHandle, fromUserId: string, now: number): number {
  const start = taipeiDayStart(now);
  const row = h.db
    .select({ n: count() })
    .from(messageRequests)
    .where(
      and(
        eq(messageRequests.fromUserId, fromUserId),
        gte(messageRequests.createdAt, start),
        lt(messageRequests.createdAt, start + DAY_MS),
      ),
    )
    .get();
  return row?.n ?? 0;
}

export const requestsRouter = router({
  inbox: userProcedure.output(requestInboxOutput).query(({ ctx }) => {
    const keys = keysOf(ctx);
    const userId = ctx.userId;
    const now = Math.trunc(ctx.clock.now());
    const mockWorld = mockWorldOn(ctx);
    const blocked = blockedEitherWaySet(ctx.h, userId);
    const hides = hidesMock(ctx.h, userId, mockWorld);

    const rows = ctx.h.db
      .select({
        id: messageRequests.id,
        fromUserId: messageRequests.fromUserId,
        body: messageRequests.body,
        createdAt: messageRequests.createdAt,
        foodKey: intents.foodKey,
        species: profiles.species,
        colour: profiles.colour,
        hat: profiles.hat,
      })
      .from(messageRequests)
      .innerJoin(profiles, eq(profiles.userId, messageRequests.fromUserId))
      .leftJoin(intents, eq(intents.id, messageRequests.intentId))
      .where(and(eq(messageRequests.toUserId, userId), eq(messageRequests.status, 'pending')))
      .orderBy(desc(messageRequests.createdAt), desc(messageRequests.id))
      .all();

    const items: RequestInboxOutput['items'] = [];
    for (const row of rows) {
      if (blocked.has(row.fromUserId)) continue;
      if (hides && isMockUser(ctx.h, row.fromUserId)) continue;
      if (isShadowRestricted(ctx.h, row.fromUserId, now)) continue;
      items.push({
        id: row.id,
        alias: dailyAlias(row.fromUserId, taipeiDay(row.createdAt), keys.alias),
        species: row.species,
        colour: row.colour,
        hat: row.hat ?? null,
        foodKey: row.foodKey ?? null,
        body: row.body,
        createdAt: row.createdAt,
      });
    }
    return requestInboxOutput.parse({ items });
  }),

  send: userProcedure
    .input(requestSendInput)
    .output(requestSendOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const now = Math.trunc(ctx.clock.now());

      const resolved = resolveGhost(ctx, input.ghostId);
      if (resolved === null) notFound();
      if (resolved.ghost.intent === null) {
        throw new TRPCError({ code: 'FORBIDDEN', message: REQUEST_ERRORS.noIntent });
      }
      // A shadow-restricted sender's actions look normal but nothing is delivered.
      if (isShadowRestricted(ctx.h, userId, now)) return { ok: true as const };

      if (coolingDown(ctx.h, userId, resolved.userId, now)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: REQUEST_ERRORS.cooldown });
      }
      if (sentToday(ctx.h, userId, now) >= MESSAGE_REQUEST_DAILY_LIMIT) {
        throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: REQUEST_ERRORS.daily });
      }

      const requestId = ctx.h.db.transaction((tx) => {
        const pending = tx
          .select({ id: messageRequests.id })
          .from(messageRequests)
          .where(
            and(
              eq(messageRequests.fromUserId, userId),
              eq(messageRequests.toUserId, resolved.userId),
              eq(messageRequests.status, 'pending'),
            ),
          )
          .get();
        if (pending !== undefined) {
          throw new TRPCError({ code: 'CONFLICT', message: REQUEST_ERRORS.pending });
        }
        const id = createRuntimeIds(ctx.clock).next();
        try {
          tx.insert(messageRequests)
            .values({
              id,
              fromUserId: userId,
              toUserId: resolved.userId,
              intentId: resolved.intentId,
              body: input.body,
              status: 'pending',
              decidedAt: null,
              createdAt: now,
            })
            .run();
        } catch (error) {
          if (isPendingViolation(error)) {
            throw new TRPCError({ code: 'CONFLICT', message: REQUEST_ERRORS.pending });
          }
          throw error;
        }
        return id;
      });

      ctx.hub.publishToUser(resolved.userId, { type: 'request', requestId });
      publishBadge(ctx, resolved.userId, now);
      void notify(
        {
          h: ctx.h,
          hub: ctx.hub,
          clock: ctx.clock,
          push: ctx.push ?? null,
          mockWorld: ctx.mockWorld ?? true,
        },
        {
          userId: resolved.userId,
          actorId: userId,
          kind: 'request.message',
          refType: 'request',
          refId: requestId,
          body: '有人傳訊息給你',
        },
      );
      return { ok: true as const };
    }),

  accept: userProcedure
    .input(requestAcceptInput)
    .output(requestAcceptOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const now = Math.trunc(ctx.clock.now());
      const request = ctx.h.db
        .select()
        .from(messageRequests)
        .where(eq(messageRequests.id, input.id))
        .get();
      if (request === undefined || request.toUserId !== userId || request.status !== 'pending') {
        gone();
      }

      const senderId = request.fromUserId;
      const { low, high } = pairKey(userId, senderId);
      const key = dmKey(userId, senderId);
      const ids = createRuntimeIds(ctx.clock);

      // Same DM shape as `conversations.openDm` (WP3.6): one row per pair, both
      // `u:` members, the request body as the first message.
      const conversationId = ctx.h.db.transaction((tx) => {
        tx.update(messageRequests)
          .set({ status: 'accepted', decidedAt: now })
          .where(eq(messageRequests.id, request.id))
          .run();
        tx.insert(friendships)
          .values({ userLow: low, userHigh: high, source: 'message_request', createdAt: now })
          .onConflictDoNothing()
          .run();
        tx.insert(conversations)
          .values({
            id: ids.next(),
            kind: 'dm',
            mealId: null,
            dmKey: key,
            lastMessageAt: now,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
        const conversation = tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.dmKey, key))
          .get();
        if (conversation === undefined) {
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' });
        }
        for (const memberId of [userId, senderId]) {
          tx.insert(conversationMembers)
            .values({
              conversationId: conversation.id,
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
        tx.insert(messages)
          .values({
            id: ids.next(),
            conversationId: conversation.id,
            senderKey: userMemberKey(senderId),
            kind: 'text',
            body: request.body,
            clientId: null,
            createdAt: request.createdAt,
          })
          .run();
        return conversation.id;
      });

      ctx.hub.publishToUser(senderId, { type: 'friend', kind: 'accepted', userId });
      publishBadge(ctx, userId, now);
      publishBadge(ctx, senderId, now);

      // The requester gets a real bell notification (SSE `notification`):
      // accepting a wave is worth a floating banner, not just a badge bump.
      // `message.dm` deep-links to the new DM (`/dm?id=…`); in the demo the
      // body previews the driver's ramen reply, which lands in the same DM
      // moments later through `conversations.send` (bell off, so the banner
      // appears once and already carries the reply text).
      const accepterRow = ctx.h.db
        .select({ displayName: profiles.displayName })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .get();
      const accepterName = accepterRow?.displayName ?? '有人';
      const demoReply =
        isDemoScenario() && accepterName === DEMO_DANBING_NAME ? DEMO_DANBING_REPLY : null;
      void notify(
        {
          h: ctx.h,
          hub: ctx.hub,
          clock: ctx.clock,
          push: ctx.push ?? null,
          mockWorld: ctx.mockWorld ?? true,
        },
        {
          userId: senderId,
          actorId: userId,
          kind: 'message.dm',
          refType: 'conversation',
          refId: conversationId,
          title: `${accepterName} 接受了你的打招呼！`,
          body: demoReply ?? '你們已經是好友了，去打個招呼吧！',
        },
      );
      return { conversationId };
    }),

  remove: userProcedure
    .input(requestRemoveInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const userId = ctx.userId;
      const now = Math.trunc(ctx.clock.now());
      const request = ctx.h.db
        .select({ id: messageRequests.id, toUserId: messageRequests.toUserId })
        .from(messageRequests)
        .where(eq(messageRequests.id, input.id))
        .get();
      if (request === undefined || request.toUserId !== userId) gone();
      const updated = ctx.h.db
        .update(messageRequests)
        .set({ status: 'deleted', decidedAt: now })
        .where(and(eq(messageRequests.id, request.id), eq(messageRequests.status, 'pending')))
        .run();
      if (updated.changes === 0) gone();

      // The sender is never told that the request was declined or removed.
      publishBadge(ctx, userId, now);
      return { ok: true as const };
    }),
});
