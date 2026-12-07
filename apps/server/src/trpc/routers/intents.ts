/**
 * Intent procedures (`rules.md` §7, `data-and-api.md` §2 `intents`): my open
 * 想約飯 intent. One active row per user; an expired row is closed lazily when
 * the next intent is created so the partial unique index stays satisfied.
 */
import {
  INTENT_ERRORS,
  intentMineOutput,
  intentUntilOptions,
  intentUpsertInput,
  intentUpsertOutput,
  isNight,
  isValidIntentUntil,
  okOutput,
  type MyIntent,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';

import type { DbHandle } from '../../db';
import { intents } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { router, userProcedure } from '../init';

interface IntentRow {
  id: string;
  foodKey: MyIntent['foodKey'];
  untilAt: number;
  seats: number;
  audience: MyIntent['audience'];
  createdAt: number;
}

function toMyIntent(row: IntentRow): MyIntent {
  return {
    id: row.id,
    foodKey: row.foodKey,
    untilAt: row.untilAt,
    seats: row.seats,
    audience: row.audience,
    createdAt: row.createdAt,
  };
}

function activeIntent(h: DbHandle, userId: string, now: number): IntentRow | undefined {
  return h.db
    .select({
      id: intents.id,
      foodKey: intents.foodKey,
      untilAt: intents.untilAt,
      seats: intents.seats,
      audience: intents.audience,
      createdAt: intents.createdAt,
    })
    .from(intents)
    .where(and(eq(intents.userId, userId), isNull(intents.endedAt), gt(intents.untilAt, now)))
    .get();
}

export const intentsRouter = router({
  mine: userProcedure.output(intentMineOutput).query(({ ctx }) => {
    const row = activeIntent(ctx.h, ctx.userId, Math.trunc(ctx.clock.now()));
    return row === undefined ? null : toMyIntent(row);
  }),

  upsert: userProcedure
    .input(intentUpsertInput)
    .output(intentUpsertOutput)
    .mutation(({ ctx, input }) => {
      const now = Math.trunc(ctx.clock.now());
      if (!isValidIntentUntil(now, input.untilAt)) {
        const night = intentUntilOptions(now).length === 0 && isNight(now);
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: night ? INTENT_ERRORS.night : INTENT_ERRORS.untilInvalid,
        });
      }

      const existing = activeIntent(ctx.h, ctx.userId, now);
      if (existing !== undefined) {
        ctx.h.db
          .update(intents)
          .set({
            foodKey: input.foodKey,
            untilAt: input.untilAt,
            seats: input.seats,
            audience: input.audience,
          })
          .where(eq(intents.id, existing.id))
          .run();
        return toMyIntent({ ...existing, ...input });
      }

      // Close an expired row (ended_at IS NULL but until_at ≤ now) before the
      // insert, or the one-active-per-user partial unique index rejects it.
      ctx.h.db
        .update(intents)
        .set({ endedAt: sql`${intents.untilAt}` })
        .where(
          and(eq(intents.userId, ctx.userId), isNull(intents.endedAt), lte(intents.untilAt, now)),
        )
        .run();

      const id = createRuntimeIds(ctx.clock).next();
      ctx.h.db
        .insert(intents)
        .values({
          id,
          userId: ctx.userId,
          foodKey: input.foodKey,
          untilAt: input.untilAt,
          seats: input.seats,
          audience: input.audience,
          endedAt: null,
          createdAt: now,
        })
        .run();
      return toMyIntent({ id, ...input, createdAt: now });
    }),

  end: userProcedure.output(okOutput).mutation(({ ctx }) => {
    const now = Math.trunc(ctx.clock.now());
    ctx.h.db
      .update(intents)
      .set({ endedAt: now })
      .where(and(eq(intents.userId, ctx.userId), isNull(intents.endedAt), gt(intents.untilAt, now)))
      .run();
    return { ok: true as const };
  }),
});
