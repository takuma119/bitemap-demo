/**
 * Safety procedures (`rules.md` §5, `data-and-api.md` §2 `safety`): blocking
 * hides the pair both ways and deletes the pending links; reports record an
 * open row per reporter within the rolling cap (WP3.6).
 */
import {
  COMMENT_REPORT_HIDE_COUNT,
  REPORTS_DAILY_LIMIT,
  REPORTS_RATE_WINDOW_MS,
  SAFETY_CONTACTS_MAX,
  SAFETY_ERRORS,
  blockAddInput,
  blockListOutput,
  blockRemoveInput,
  goInvisibleOutput,
  myReportsOutput,
  normalizePhone,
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
import { and, asc, count, desc, eq, gt, or } from 'drizzle-orm';

import { writeAuditLog } from '../../admin/audit';
import {
  blocks,
  friendRequests,
  friendships,
  messageRequests,
  messages,
  placePhotos,
  profiles,
  reports,
  safetyContacts,
  users,
  visits,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { notifyContentHidden } from '../../notifications/notify';
import { applyPhotoReport } from '../../photos/upload';
import { goHidden } from '../../privacy/invisible';
import { resolveGhost } from '../../privacy/resolve-ghost';
import { notifyPlaceChanged } from '../../realtime/place-changes';
import { computeBadge, findVisibleConversation } from '../../social/conversations';
import { pairKey } from '../../social/relations';
import { router, userProcedure } from '../init';
import type { Context } from '../context';

const USER_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到使用者' });
const MESSAGE_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到訊息' });
const PHOTO_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到照片' });
const COMMENT_NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: '找不到評論' });
const CONTACT_NOT_FOUND = () =>
  new TRPCError({ code: 'NOT_FOUND', message: SAFETY_ERRORS.contactNotFound });
const PHONE_INVALID = () =>
  new TRPCError({ code: 'BAD_REQUEST', message: SAFETY_ERRORS.phoneInvalid });

/** The `safety_contacts` columns every contact response echoes. */
const CONTACT_COLUMNS = {
  id: safetyContacts.id,
  name: safetyContacts.name,
  phone: safetyContacts.phoneE164,
  notifyAfterMeal: safetyContacts.notifyAfterMeal,
} as const;

function nowMs(ctx: Context): number {
  return Math.trunc(ctx.clock.now());
}

function mockWorldOn(ctx: Context): boolean {
  return ctx.mockWorld ?? true;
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
    list: userProcedure.output(safetyContactsListOutput).query(({ ctx }) => {
      const items = ctx.h.db
        .select(CONTACT_COLUMNS)
        .from(safetyContacts)
        .where(eq(safetyContacts.userId, ctx.userId))
        .orderBy(asc(safetyContacts.createdAt), asc(safetyContacts.id))
        .all();
      return { items };
    }),

    add: userProcedure
      .input(safetyContactAddInput)
      .output(safetyContactAddOutput)
      .mutation(({ ctx, input }) => {
        const userId = ctx.userId;
        const existing = ctx.h.db
          .select({ n: count() })
          .from(safetyContacts)
          .where(eq(safetyContacts.userId, userId))
          .get();
        if ((existing?.n ?? 0) >= SAFETY_CONTACTS_MAX) {
          throw new TRPCError({ code: 'FORBIDDEN', message: SAFETY_ERRORS.contactsFull });
        }
        const phone = normalizePhone(input.phone);
        if (phone === null) throw PHONE_INVALID();
        const id = createRuntimeIds(ctx.clock).next();
        const notifyAfterMeal = false;
        ctx.h.db
          .insert(safetyContacts)
          .values({
            id,
            userId,
            name: input.name,
            phoneE164: phone,
            notifyAfterMeal,
            createdAt: nowMs(ctx),
          })
          .run();
        return { id, name: input.name, phone, notifyAfterMeal };
      }),

    update: userProcedure
      .input(safetyContactUpdateInput)
      .output(safetyContactUpdateOutput)
      .mutation(({ ctx, input }) => {
        const userId = ctx.userId;
        const row = ctx.h.db
          .select({ id: safetyContacts.id })
          .from(safetyContacts)
          .where(and(eq(safetyContacts.id, input.id), eq(safetyContacts.userId, userId)))
          .get();
        if (row === undefined) throw CONTACT_NOT_FOUND();

        const patch: { name?: string; phoneE164?: string } = {};
        if (input.name !== undefined) patch.name = input.name;
        if (input.phone !== undefined) {
          const phone = normalizePhone(input.phone);
          if (phone === null) throw PHONE_INVALID();
          patch.phoneE164 = phone;
        }
        if (Object.keys(patch).length > 0) {
          ctx.h.db
            .update(safetyContacts)
            .set(patch)
            .where(and(eq(safetyContacts.id, input.id), eq(safetyContacts.userId, userId)))
            .run();
        }
        const updated = ctx.h.db
          .select(CONTACT_COLUMNS)
          .from(safetyContacts)
          .where(and(eq(safetyContacts.id, input.id), eq(safetyContacts.userId, userId)))
          .get();
        if (updated === undefined) throw CONTACT_NOT_FOUND();
        return updated;
      }),

    remove: userProcedure
      .input(safetyContactRemoveInput)
      .output(safetyContactRemoveOutput)
      .mutation(({ ctx, input }) => {
        const removed = ctx.h.db
          .delete(safetyContacts)
          .where(and(eq(safetyContacts.id, input.id), eq(safetyContacts.userId, ctx.userId)))
          .run();
        if (removed.changes === 0) throw CONTACT_NOT_FOUND();
        return { ok: true as const };
      }),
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
        let blockedId = input.userId;
        if (input.ghostId !== undefined) {
          const resolved = resolveGhost(ctx, input.ghostId);
          if (resolved === null) throw USER_NOT_FOUND();
          blockedId = resolved.userId;
        }
        if (blockedId === undefined) throw USER_NOT_FOUND();
        if (blockedId === userId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '不能封鎖自己' });
        }
        const target = ctx.h.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, blockedId))
          .get();
        if (target === undefined) throw USER_NOT_FOUND();

        const now = nowMs(ctx);
        const { low, high } = pairKey(userId, blockedId);
        ctx.h.db.transaction((tx) => {
          tx.insert(blocks)
            .values({ blockerId: userId, blockedId, createdAt: now })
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
                    eq(friendRequests.toUserId, blockedId),
                  ),
                  and(
                    eq(friendRequests.fromUserId, blockedId),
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
                    eq(messageRequests.toUserId, blockedId),
                  ),
                  and(
                    eq(messageRequests.fromUserId, blockedId),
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
    list: userProcedure.output(myReportsOutput).query(({ ctx }) => {
      const items = ctx.h.db
        .select({
          id: reports.id,
          targetKind: reports.targetKind,
          reason: reports.reason,
          note: reports.note,
          status: reports.status,
          createdAt: reports.createdAt,
        })
        .from(reports)
        .where(eq(reports.reporterId, ctx.userId))
        .orderBy(desc(reports.createdAt), desc(reports.id))
        .all();
      return { items };
    }),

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

        let targetId = input.targetId;
        let targetUserId: string | null = input.targetUserId ?? null;
        if (input.ghostId !== undefined) {
          // A ghost report stores the subject's user id, never the ghost id.
          const resolved = resolveGhost(ctx, input.ghostId);
          if (resolved === null) throw USER_NOT_FOUND();
          targetId = resolved.userId;
          targetUserId = resolved.userId;
        } else if (input.targetKind === 'user') {
          if (targetId === undefined) throw USER_NOT_FOUND();
          const target = ctx.h.db
            .select({ id: users.id, status: users.status })
            .from(users)
            .where(eq(users.id, targetId))
            .get();
          if (target === undefined || target.status === 'deleted') throw USER_NOT_FOUND();
          targetUserId = target.id;
        } else if (input.targetKind === 'message') {
          if (targetId === undefined) throw MESSAGE_NOT_FOUND();
          const message = ctx.h.db
            .select({ conversationId: messages.conversationId, senderKey: messages.senderKey })
            .from(messages)
            .where(eq(messages.id, targetId))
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
        } else if (input.targetKind === 'photo') {
          if (targetId === undefined) throw PHOTO_NOT_FOUND();
          const photo = ctx.h.db
            .select({ id: placePhotos.id, userId: placePhotos.userId })
            .from(placePhotos)
            .where(eq(placePhotos.id, targetId))
            .get();
          if (photo === undefined) throw PHOTO_NOT_FOUND();
          targetUserId = photo.userId;
        } else if (input.targetKind === 'comment') {
          if (targetId === undefined) throw COMMENT_NOT_FOUND();
          const visit = ctx.h.db
            .select({
              id: visits.id,
              userId: visits.userId,
              comment: visits.comment,
            })
            .from(visits)
            .where(eq(visits.id, targetId))
            .get();
          if (visit === undefined || visit.comment === null) throw COMMENT_NOT_FOUND();
          targetUserId = visit.userId;
        }
        if (targetId === undefined) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: '缺少檢舉目標' });
        }

        ctx.h.db
          .insert(reports)
          .values({
            id: createRuntimeIds(ctx.clock).next(),
            reporterId: userId,
            targetKind: input.targetKind,
            targetId,
            targetUserId,
            reason: input.reason,
            note: input.note ?? null,
            status: 'open',
            resolvedAt: null,
            resolverId: null,
            createdAt: now,
          })
          .run();
        if (input.targetKind === 'photo') {
          applyPhotoReport(ctx.h, ctx.hub, targetId, now, {
            clock: ctx.clock,
            push: ctx.push ?? null,
            mockWorld: ctx.mockWorld ?? true,
          });
        } else if (input.targetKind === 'comment') {
          const visitRow = ctx.h.sqlite
            .prepare('SELECT place_id, user_id, comment_hidden FROM visits WHERE id = ?')
            .get(targetId) as
            { place_id: string; user_id: string; comment_hidden: number } | undefined;
          if (visitRow !== undefined && visitRow.comment_hidden === 0) {
            const distinctReporters = (
              ctx.h.sqlite
                .prepare(
                  `SELECT COUNT(DISTINCT reporter_id) AS n
                     FROM reports
                    WHERE target_kind = 'comment'
                      AND target_id = ?
                      AND status = 'open'`,
                )
                .get(targetId) as { n: number }
            ).n;
            if (distinctReporters >= COMMENT_REPORT_HIDE_COUNT) {
              ctx.h.sqlite
                .prepare('UPDATE visits SET comment_hidden = 1 WHERE id = ?')
                .run(targetId);
              writeAuditLog(ctx.h, ctx.clock, {
                actorId: null,
                action: 'auto.comments.hide',
                target: targetId,
                detail: { placeId: visitRow.place_id },
              });
              notifyPlaceChanged(ctx.hub, visitRow.place_id, 'comments');
              void notifyContentHidden(
                {
                  h: ctx.h,
                  hub: ctx.hub,
                  clock: ctx.clock,
                  push: ctx.push ?? null,
                  mockWorld: ctx.mockWorld ?? true,
                },
                { userId: visitRow.user_id, what: 'comment', placeId: visitRow.place_id },
              );
            }
          }
        }
        return { ok: true as const };
      }),
  }),
});
