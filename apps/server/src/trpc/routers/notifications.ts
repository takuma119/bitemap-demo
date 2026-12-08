import {
  notificationHref,
  notificationKindSchema,
  notificationsListInput,
  notificationsListOutput,
  notificationsMarkReadInput,
  notificationsMarkReadOutput,
  pushConfigOutput,
  pushOkOutput,
  pushSubscriptionInput,
  pushUnsubscribeInput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm';

import { notifications, pushSubscriptions } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { computeBadge } from '../../social/conversations';
import { publicProcedure, router, userProcedure } from '../init';

const DEFAULT_LIST_LIMIT = 50;
const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;

function encodeCursor(createdAt: number, id: string): string {
  return `${createdAt}:${id}`;
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  const sep = cursor.indexOf(':');
  if (sep <= 0 || sep === cursor.length - 1) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  const createdAt = Number(cursor.slice(0, sep));
  const id = cursor.slice(sep + 1);
  if (!Number.isSafeInteger(createdAt) || id.length === 0) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  return { createdAt, id };
}

export const notificationsRouter = router({
  list: userProcedure
    .input(notificationsListInput.optional())
    .output(notificationsListOutput)
    .query(({ ctx, input }) => {
      const limit = input?.limit ?? DEFAULT_LIST_LIMIT;
      const cursor = input?.cursor ? decodeCursor(input.cursor) : null;

      const whereClause = cursor
        ? and(
            eq(notifications.userId, ctx.userId),
            or(
              lt(notifications.createdAt, cursor.createdAt),
              and(eq(notifications.createdAt, cursor.createdAt), lt(notifications.id, cursor.id)),
            ),
          )
        : eq(notifications.userId, ctx.userId);

      const rows = ctx.h.db
        .select()
        .from(notifications)
        .where(whereClause)
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit + 1)
        .all();

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];

      return {
        items: page.map((row) => {
          const kind = notificationKindSchema.parse(row.kind);
          return {
            id: row.id,
            kind,
            refType: row.refType,
            refId: row.refId,
            title: row.title,
            body: row.body,
            createdAt: row.createdAt,
            readAt: row.readAt,
            href: notificationHref(kind, row.refType, row.refId),
          };
        }),
        nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      };
    }),

  markRead: userProcedure
    .input(notificationsMarkReadInput)
    .output(notificationsMarkReadOutput)
    .mutation(({ ctx, input }) => {
      const now = ctx.clock.now();
      if ('all' in input) {
        ctx.h.db
          .update(notifications)
          .set({ readAt: now })
          .where(and(eq(notifications.userId, ctx.userId), isNull(notifications.readAt)))
          .run();
      } else {
        ctx.h.db
          .update(notifications)
          .set({ readAt: now })
          .where(
            and(
              eq(notifications.userId, ctx.userId),
              inArray(notifications.id, input.ids),
              isNull(notifications.readAt),
            ),
          )
          .run();
      }

      const badge = computeBadge(ctx.h, ctx.userId, now, ctx.mockWorld ?? true);
      ctx.hub.publishToUser(ctx.userId, { type: 'badge', ...badge });
      return { unread: badge.bell };
    }),

  pushSubscribe: userProcedure
    .input(pushSubscriptionInput)
    .output(pushOkOutput)
    .mutation(({ ctx, input }) => {
      const now = ctx.clock.now();
      const { endpoint, keys } = input.subscription;
      const existing = ctx.h.db
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, endpoint))
        .get();

      if (existing) {
        ctx.h.db
          .update(pushSubscriptions)
          .set({
            userId: ctx.userId,
            p256dh: keys.p256dh,
            auth: keys.auth,
            lastOkAt: null,
            createdAt: now,
          })
          .where(eq(pushSubscriptions.id, existing.id))
          .run();
      } else {
        ctx.h.db
          .insert(pushSubscriptions)
          .values({
            id: createRuntimeIds(ctx.clock).next(),
            userId: ctx.userId,
            endpoint,
            p256dh: keys.p256dh,
            auth: keys.auth,
            lastOkAt: null,
            createdAt: now,
          })
          .run();
      }

      const allMine = ctx.h.db
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, ctx.userId))
        .orderBy(asc(pushSubscriptions.createdAt), asc(pushSubscriptions.id))
        .all();

      if (allMine.length > MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
        const dropIds = allMine
          .slice(0, allMine.length - MAX_PUSH_SUBSCRIPTIONS_PER_USER)
          .map((row) => row.id);
        ctx.h.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, dropIds)).run();
      }

      return { ok: true as const };
    }),

  pushUnsubscribe: userProcedure
    .input(pushUnsubscribeInput)
    .output(pushOkOutput)
    .mutation(({ ctx, input }) => {
      ctx.h.db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, ctx.userId),
            eq(pushSubscriptions.endpoint, input.endpoint),
          ),
        )
        .run();
      return { ok: true as const };
    }),

  pushConfig: publicProcedure.output(pushConfigOutput).query(({ ctx }) => ({
    publicKey: ctx.vapidPublicKey ?? null,
  })),
});
