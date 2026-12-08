import {
  ITEM_CATALOG,
  PASSPORT_PAGE_SIZE,
  okOutput,
  stampsCommentInput,
  stampsCommentOutput,
  stampsHistoryInput,
  stampsHistoryOutput,
  stampsNotifyInput,
  stampsPassportInput,
  stampsPassportOutput,
  stampsPressInput,
  stampsSkipInput,
  stampsSwitchCandidatesInput,
  stampsSwitchCandidatesOutput,
  stampsSwitchPlaceInput,
  stampsVisitInput,
  stampsVisitOutput,
  visitSummarySchema,
  type CuisineKey,
  type PassportStamp,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';

import type { DbHandle } from '../../db';
import { places, towns, userItems, visits } from '../../db/schema';
import type { VisitService } from '../../visits/service';
import { readUnlockProgress } from '../../wardrobe/unlocks';
import type { Context } from '../context';
import { router, userProcedure } from '../init';

interface PassportCursor {
  countedAt: number;
  placeId: string;
}

function encodePassportCursor(c: PassportCursor): string {
  return `${c.countedAt}:${c.placeId}`;
}

function decodePassportCursor(raw: string): PassportCursor {
  const sep = raw.indexOf(':');
  if (sep <= 0 || sep === raw.length - 1) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  const countedAt = Number(raw.slice(0, sep));
  const placeId = raw.slice(sep + 1);
  if (!Number.isSafeInteger(countedAt) || placeId.length === 0) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  return { countedAt, placeId };
}

function queryPassportHistory(
  h: DbHandle,
  userId: string,
  townId: string,
  limit: number,
  cursor: PassportCursor | null,
): { items: PassportStamp[]; nextCursor: string | null } {
  const rows = h.sqlite
    .prepare(
      cursor === null
        ? `SELECT p.id AS placeId,
                  p.name AS name,
                  p.category AS category,
                  MAX(v.counted_at) AS countedAt
             FROM visits v
             INNER JOIN places p ON p.id = v.place_id
            WHERE v.user_id = ?
              AND v.status = 'counted'
              AND p.town_id = ?
            GROUP BY p.id
            ORDER BY MAX(v.counted_at) DESC, p.id DESC
            LIMIT ?`
        : `SELECT p.id AS placeId,
                  p.name AS name,
                  p.category AS category,
                  MAX(v.counted_at) AS countedAt
             FROM visits v
             INNER JOIN places p ON p.id = v.place_id
            WHERE v.user_id = ?
              AND v.status = 'counted'
              AND p.town_id = ?
            GROUP BY p.id
           HAVING MAX(v.counted_at) < ?
               OR (MAX(v.counted_at) = ? AND p.id < ?)
            ORDER BY MAX(v.counted_at) DESC, p.id DESC
            LIMIT ?`,
    )
    .all(
      ...(cursor === null
        ? [userId, townId, limit + 1]
        : [userId, townId, cursor.countedAt, cursor.countedAt, cursor.placeId, limit + 1]),
    ) as Array<{ placeId: string; name: string; category: CuisineKey; countedAt: number }>;

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last !== undefined
      ? encodePassportCursor({ countedAt: last.countedAt, placeId: last.placeId })
      : null;

  return { items, nextCursor };
}

function requireVisits(ctx: Pick<Context, 'visits'>): VisitService {
  if (ctx.visits === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'visits service unavailable',
    });
  }
  return ctx.visits;
}

export const stampsRouter = router({
  current: userProcedure.output(visitSummarySchema.nullable()).query(({ ctx }) => {
    return requireVisits(ctx).current(ctx.userId, ctx.clock.now());
  }),

  visit: userProcedure
    .input(stampsVisitInput)
    .output(stampsVisitOutput)
    .query(({ ctx, input }) => {
      return requireVisits(ctx).visit(ctx.userId, input.visitId, ctx.clock.now());
    }),

  press: userProcedure
    .input(stampsPressInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).press(ctx.userId, input.visitId, ctx.clock.now());
    }),

  skip: userProcedure
    .input(stampsSkipInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).skip(ctx.userId, input.visitId, ctx.clock.now());
    }),

  switchCandidates: userProcedure
    .input(stampsSwitchCandidatesInput)
    .output(stampsSwitchCandidatesOutput)
    .query(({ ctx, input }) => {
      return requireVisits(ctx).switchCandidates(ctx.userId, input.visitId, ctx.clock.now());
    }),

  switchPlace: userProcedure
    .input(stampsSwitchPlaceInput)
    .output(visitSummarySchema)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).switchPlace(
        ctx.userId,
        input.visitId,
        input.placeId,
        ctx.clock.now(),
      );
    }),

  comment: userProcedure
    .input(stampsCommentInput)
    .output(stampsCommentOutput)
    .mutation(({ ctx, input }) => {
      return requireVisits(ctx).comment(ctx.userId, input.visitId, input.text, ctx.clock.now());
    }),

  notifyWhenCounted: userProcedure
    .input(stampsNotifyInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      requireVisits(ctx).notifyWhenCounted(ctx.userId, input.visitId);
      return { ok: true };
    }),

  passport: userProcedure
    .input(stampsPassportInput)
    .output(stampsPassportOutput)
    .query(({ ctx, input }) => {
      const town = ctx.h.db
        .select({ id: towns.id, districtLabel: towns.districtLabel })
        .from(towns)
        .where(eq(towns.id, input.townId))
        .get();
      if (town === undefined) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'town not found' });
      }

      const totalRow = ctx.h.db
        .select({ c: sql<number>`COUNT(*)` })
        .from(places)
        .where(and(eq(places.townId, input.townId), eq(places.status, 'active')))
        .get();

      const stampedRow = ctx.h.db
        .select({ c: sql<number>`COUNT(DISTINCT ${visits.placeId})` })
        .from(visits)
        .innerJoin(places, eq(places.id, visits.placeId))
        .where(
          and(
            eq(visits.userId, ctx.userId),
            eq(visits.status, 'counted'),
            eq(places.townId, input.townId),
          ),
        )
        .get();

      const { items: recent, nextCursor } = queryPassportHistory(
        ctx.h,
        ctx.userId,
        input.townId,
        PASSPORT_PAGE_SIZE,
        null,
      );

      const progress = readUnlockProgress(ctx.h.db, ctx.userId);
      const owned = new Set(
        ctx.h.db
          .select({ itemId: userItems.itemId })
          .from(userItems)
          .where(eq(userItems.userId, ctx.userId))
          .all()
          .map((r) => r.itemId),
      );

      const gear = ITEM_CATALOG.filter(
        (
          item,
        ): item is typeof item & {
          unlock: {
            readonly kind: 'cuisine_stamps';
            readonly count: number;
            readonly cuisine: CuisineKey;
          };
        } => item.kind === 'hat' && item.unlock?.kind === 'cuisine_stamps',
      )
        .map((item) => ({
          cuisine: item.unlock.cuisine,
          count: progress.cuisineStamps.get(item.unlock.cuisine) ?? 0,
          need: item.unlock.count,
          hatItemId: item.id,
          hatName: item.zh,
          unlocked: owned.has(item.id),
        }))
        .sort((a, b) => b.count - a.count);

      return {
        areaName: town.districtLabel,
        stamped: stampedRow?.c ?? 0,
        total: totalRow?.c ?? 0,
        recent,
        nextCursor,
        gear,
      };
    }),

  history: userProcedure
    .input(stampsHistoryInput)
    .output(stampsHistoryOutput)
    .query(({ ctx, input }) => {
      const limit = input.limit ?? PASSPORT_PAGE_SIZE;
      const cursor = input.cursor !== undefined ? decodePassportCursor(input.cursor) : null;
      return queryPassportHistory(ctx.h, ctx.userId, input.townId, limit, cursor);
    }),
});
