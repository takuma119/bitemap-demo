/**
 * Contribution procedures (`rules.md` §21, `data-and-api.md` §2 `places`).
 * WP2.2 implements create/edit/confirm hours/history/revert/remove; WP2.7
 * fills votes and comments, whose bodies still throw NOT_IMPLEMENTED.
 */
import {
  commentsInput,
  commentsOutput,
  confirmHoursOutput,
  okOutput,
  placeCreateInput,
  placeCreateOutput,
  placeEditInput,
  placeEditOutput,
  placeHistoryOutput,
  placeIdInput,
  revertEditInput,
  voteInput,
  voteOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../../db';
import { places } from '../../db/schema';
import { decodeCommentCursor, listPlaceComments } from '../../places/comments';
import {
  ContribFailure,
  confirmPlaceHours,
  createPlace,
  editPlace,
  placeHistory,
  removePlace,
  revertPlaceEdit,
  type ContribFailureCode,
} from '../../places/contrib';
import { voteCrowdTag } from '../../places/tags';
import { publicProcedure, router, userProcedure } from '../init';

const FAILURE_CODE: Record<ContribFailureCode, TRPCError['code']> = {
  'outside-town': 'BAD_REQUEST',
  'daily-limit': 'TOO_MANY_REQUESTS',
  'too-far': 'BAD_REQUEST',
  'not-allowed': 'FORBIDDEN',
  'stale-revert': 'CONFLICT',
  'already-reverted': 'BAD_REQUEST',
  'not-found': 'NOT_FOUND',
};

/** Runs a contribution and maps its domain failure to a TRPCError. */
function contribute<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof ContribFailure) {
      throw new TRPCError({ code: FAILURE_CODE[error.failure], message: error.failure });
    }
    throw error;
  }
}

/** Throws the API's not-found error for a place that does not serve a card. */
function assertPlaceVisible(ctx: { h: DbHandle }, id: string): void {
  const row = ctx.h.db
    .select({ status: places.status })
    .from(places)
    .where(eq(places.id, id))
    .get();
  if (row === undefined || (row.status !== 'active' && row.status !== 'closed')) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'not-found' });
  }
}

export const placesContribRouter = router({
  create: userProcedure
    .input(placeCreateInput)
    .output(placeCreateOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        createPlace({ h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId }, input),
      ),
    ),

  edit: userProcedure
    .input(placeEditInput)
    .output(placeEditOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        editPlace(
          { h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId },
          input.id,
          input.changes,
        ),
      ),
    ),

  confirmHours: userProcedure
    .input(placeIdInput)
    .output(confirmHoursOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        confirmPlaceHours(
          { h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId },
          input.id,
        ),
      ),
    ),

  history: publicProcedure
    .input(placeIdInput)
    .output(placeHistoryOutput)
    .query(({ ctx, input }) => contribute(() => placeHistory(ctx.h, ctx.userId, input.id))),

  revertEdit: userProcedure
    .input(revertEditInput)
    .output(okOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        revertPlaceEdit(
          { h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId },
          input.editId,
        ),
      ),
    ),

  remove: userProcedure
    .input(placeIdInput)
    .output(okOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        removePlace({ h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId }, input.id),
      ),
    ),

  vote: userProcedure
    .input(voteInput)
    .output(voteOutput)
    .mutation(({ ctx, input }) =>
      contribute(() =>
        voteCrowdTag(
          { h: ctx.h, hub: ctx.hub, clock: ctx.clock, userId: ctx.userId },
          input.id,
          input.tagKey,
          input.on,
        ),
      ),
    ),

  comments: publicProcedure
    .input(commentsInput)
    .output(commentsOutput)
    .query(({ ctx, input }) => {
      assertPlaceVisible(ctx, input.id);
      const cursor = input.cursor === undefined ? undefined : decodeCommentCursor(input.cursor);
      if (cursor === null) throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
      return listPlaceComments(ctx.h, {
        placeId: input.id,
        viewerId: ctx.userId,
        mockWorld: ctx.mockWorld,
        limit: input.limit,
        cursor,
      });
    }),
});
