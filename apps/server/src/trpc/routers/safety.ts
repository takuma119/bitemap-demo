/**
 * Safety procedures (`rules.md` §5, `data-and-api.md` §2 `safety`): blocking
 * hides the pair both ways and deletes the pending links; reports record an
 * open row per reporter within the rolling cap (WP3.6).
 */
import {
  REPORTS_DAILY_LIMIT,
  REPORTS_RATE_WINDOW_MS,
  blockAddInput,
  blockListOutput,
  blockRemoveInput,
  goInvisibleOutput,
  myReportsOutput,
  okOutput,
  reportCreateInput,
  reportCreateOutput,
  safetyContactAddInput,
  safetyContactAddOutput,
  safetyContactRemoveInput,
  safetyContactRemoveOutput,
  safetyContactUpdateInput,
  safetyContactUpdateOutput,
  safetyContactsListOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, count, desc, eq, gt, or } from 'drizzle-orm';

import {
  blocks,
  friendRequests,
  friendships,
  messageRequests,
  messages,
  profiles,
  reports,
  users,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { goHidden } from '../../privacy/invisible';
import { computeBadge, findVisibleConversation } from '../../social/conversations';
import { pairKey } from '../../social/relations';
import { router, userProcedure } from '../init';
import type { Context } from '../context';

const USER_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到使用者' });
const MESSAGE_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到訊息' });

function nowMs(ctx: Context): number {
  return Math.trunc(ctx.clock.now());
}

function mockWorldOn(ctx: Context): boolean {
  return ctx.mockWorld ?? true;
}

/** WP3.8 fills the temporary-invisibility body. */
function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const safetyRouter = router({
  goInvisible: userProcedure.output(goInvisibleOutput).mutation(({ ctx }) => {
    const previous = goHidden(ctx.h, ctx.hub, ctx.userId, nowMs(ctx));
    if (previous === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'profile not found' });
    }
    return { previousMode: previous };
  }),

  contacts: router({
    list: userProcedure.output(safetyContactsListOutput).query(notImplemented),
    add: userProcedure
      .input(safetyContactAddInput)
      .output(safetyContactAddOutput)
      .mutation(notImplemented),
    update: userProcedure
      .input(safetyContactUpdateInput)
      .output(safetyContactUpdateOutput)
      .mutation(notImplemented),
    remove: userProcedure
      .input(safetyContactRemoveInput)
      .output(safetyContactRemoveOutput)
      .mutation(notImplemented),
  }),

  blocks: router({
    list: userProcedure.output(blockListOutput).query(({ ctx }) => {
      const userId = ctx.userId;
      const items = ctx.h.db
        .select({
          userId: profiles.userId,
          displayName: profiles.displayName,
          species: profiles.species,
          colour: profiles.colour,
          blockedAt: blocks.createdAt,
        })
        .from(blocks)
        .innerJoin(profiles, eq(profiles.userId, blocks.blockedId))
        .where(eq(blocks.blockerId, userId))
        .orderBy(desc(blocks.createdAt))
        .all();
      return { items };
    }),

    add: userProcedure
      .input(blockAddInput)
      .output(okOutput)
      .mutation(({ ctx, input }) => {
        const userId = ctx.userId;
        if (input.userId === userId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '不能封鎖自己' });
        }
        const target = ctx.h.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, input.userId))
          .get();
        if (target === undefined) throw USER_NOT_FOUND();

        const now = nowMs(ctx);
        const { low, high } = pairKey(userId, input.userId);
        ctx.h.db.transaction((tx) => {
          tx.insert(blocks)
            .values({ blockerId: userId, blockedId: input.userId, createdAt: now })
            .onConflictDoNothing()
            .run();
          tx.delete(friendships)
            .where(and(eq(friendships.userLow, low), eq(friendships.userHigh, high)))
            .run();
          tx.update(friendRequests)
            .set({ status: 'cancelled', decidedAt: now })
            .where(
              and(
                eq(friendRequests.status, 'pending'),
                or(
                  and(
                    eq(friendRequests.fromUserId, userId),
                    eq(friendRequests.toUserId, input.userId),
                  ),
                  and(
                    eq(friendRequests.fromUserId, input.userId),
                    eq(friendRequests.toUserId, userId),
                  ),
                ),
              ),
            )
            .run();
          tx.update(messageRequests)
            .set({ status: 'deleted', decidedAt: now })
            .where(
              and(
                eq(messageRequests.status, 'pending'),
                or(
                  and(
                    eq(messageRequests.fromUserId, userId),
                    eq(messageRequests.toUserId, input.userId),
                  ),
                  and(
                    eq(messageRequests.fromUserId, input.userId),
                    eq(messageRequests.toUserId, userId),
                  ),
                ),
              ),
            )
            .run();
        });

        ctx.hub.publishToUser(userId, {
          type: 'badge',
          ...computeBadge(ctx.h, userId, now, mockWorldOn(ctx)),
        });
        return { ok: true as const };
      }),

    remove: userProcedure
      .input(blockRemoveInput)
      .output(okOutput)
      .mutation(({ ctx, input }) => {
        const userId = ctx.userId;
        ctx.h.db
          .delete(blocks)
          .where(and(eq(blocks.blockerId, userId), eq(blocks.blockedId, input.userId)))
          .run();
        return { ok: true as const };
      }),
  }),

  reports: router({
    list: userProcedure.output(myReportsOutput).query(notImplemented),

    create: userProcedure
      .input(reportCreateInput)
      .output(reportCreateOutput)
      .mutation(({ ctx, input }) => {
        const userId = ctx.userId;
        const now = nowMs(ctx);

        const recent = ctx.h.db
          .select({ n: count() })
          .from(reports)
          .where(
            and(
              eq(reports.reporterId, userId),
              gt(reports.createdAt, now - REPORTS_RATE_WINDOW_MS),
            ),
          )
          .get();
        if ((recent?.n ?? 0) >= REPORTS_DAILY_LIMIT) {
          throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '檢舉太頻繁，請稍後再試' });
        }

        let targetUserId: string | null = input.targetUserId ?? null;
        if (input.targetKind === 'user') {
          targetUserId = input.targetId;
        } else if (input.targetKind === 'message') {
          const message = ctx.h.db
            .select({ conversationId: messages.conversationId, senderKey: messages.senderKey })
            .from(messages)
            .where(eq(messages.id, input.targetId))
            .get();
          if (message === undefined) throw MESSAGE_NOT_FOUND();
          const visible = findVisibleConversation(
            ctx.h,
            userId,
            mockWorldOn(ctx),
            message.conversationId,
          );
          if (visible === null) throw MESSAGE_NOT_FOUND();
          targetUserId =
            message.senderKey !== null && message.senderKey.startsWith('u:')
              ? message.senderKey.slice(2)
              : (input.targetUserId ?? null);
        }

        ctx.h.db
          .insert(reports)
          .values({
            id: createRuntimeIds(ctx.clock).next(),
            reporterId: userId,
            targetKind: input.targetKind,
            targetId: input.targetId,
            targetUserId,
            reason: input.reason,
            note: input.note ?? null,
            status: 'open',
            resolvedAt: null,
            resolverId: null,
            createdAt: now,
          })
          .run();
        return { ok: true as const };
      }),
  }),
});
