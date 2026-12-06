/**
 * Contribution procedures (`rules.md` §21, `data-and-api.md` §2 `places`).
 * WP2.2 and WP2.7 implement them; until then every body throws
 * NOT_IMPLEMENTED so the wire contract stays stable for the test writers.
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

import { publicProcedure, router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const placesContribRouter = router({
  create: userProcedure
    .input(placeCreateInput)
    .output(placeCreateOutput)
    .mutation(() => notImplemented()),

  edit: userProcedure
    .input(placeEditInput)
    .output(placeEditOutput)
    .mutation(() => notImplemented()),

  confirmHours: userProcedure
    .input(placeIdInput)
    .output(confirmHoursOutput)
    .mutation(() => notImplemented()),

  history: publicProcedure
    .input(placeIdInput)
    .output(placeHistoryOutput)
    .query(() => notImplemented()),

  revertEdit: userProcedure
    .input(revertEditInput)
    .output(okOutput)
    .mutation(() => notImplemented()),

  remove: userProcedure
    .input(placeIdInput)
    .output(okOutput)
    .mutation(() => notImplemented()),

  vote: userProcedure
    .input(voteInput)
    .output(voteOutput)
    .mutation(() => notImplemented()),

  comments: publicProcedure
    .input(commentsInput)
    .output(commentsOutput)
    .query(() => notImplemented()),
});
