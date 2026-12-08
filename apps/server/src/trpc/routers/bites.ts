import {
  bitesCheckInResultSchema,
  bitesLedgerInputSchema,
  bitesLedgerPageSchema,
  bitesSummarySchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, lt, or } from 'drizzle-orm';

import { ledger } from '../../db/schema';
import { bitesSummary, checkIn } from '../../rewards/checkin';
import { router, userProcedure } from '../init';

interface LedgerCursor {
  createdAt: number;
  id: string;
}

function encodeCursor(c: LedgerCursor): string {
  return `${c.createdAt}:${c.id}`;
}

function decodeCursor(raw: string): LedgerCursor {
  const sep = raw.indexOf(':');
  if (sep <= 0 || sep === raw.length - 1) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  const createdAt = Number(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (!Number.isSafeInteger(createdAt) || id.length === 0) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
  }
  return { createdAt, id };
}

export const bitesRouter = router({
  summary: userProcedure.output(bitesSummarySchema).query(({ ctx }) => {
    return bitesSummary(ctx.h, ctx.userId, ctx.clock.now());
  }),
  checkIn: userProcedure.output(bitesCheckInResultSchema).mutation(({ ctx }) => {
    return checkIn(ctx.h, ctx.userId, ctx.clock.now(), ctx.hub);
  }),
  ledger: userProcedure
    .input(bitesLedgerInputSchema.optional())
    .output(bitesLedgerPageSchema)
    .query(({ ctx, input }) => {
      const limit = input?.limit ?? 20;
      const cursor = input?.cursor !== undefined ? decodeCursor(input.cursor) : null;

      const baseWhere = and(eq(ledger.userId, ctx.userId), eq(ledger.currency, 'bites'));
      const whereClause =
        cursor === null
          ? baseWhere
          : and(
              baseWhere,
              or(
                lt(ledger.createdAt, cursor.createdAt),
                and(eq(ledger.createdAt, cursor.createdAt), lt(ledger.id, cursor.id)),
              ),
            );

      const rows = ctx.h.db
        .select({
          id: ledger.id,
          delta: ledger.delta,
          reason: ledger.reason,
          capped: ledger.capped,
          day: ledger.day,
          createdAt: ledger.createdAt,
        })
        .from(ledger)
        .where(whereClause)
        .orderBy(desc(ledger.createdAt), desc(ledger.id))
        .limit(limit + 1)
        .all();

      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items[items.length - 1];
      const nextCursor = hasMore && last !== undefined ? encodeCursor(last) : null;

      return { items, nextCursor };
    }),
});
