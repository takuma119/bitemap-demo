/**
 * Friend procedures (`rules.md` §6, `data-and-api.md` §2 `friends`). WP3.5
 * implements list, search, requests, suggestions and QR; the bodies still
 * throw NOT_IMPLEMENTED.
 */
import {
  addByQrInput,
  addByQrOutput,
  friendIncomingOutput,
  friendRemoveInput,
  friendRequestInput,
  friendRequestOutput,
  friendRespondInput,
  friendRespondOutput,
  friendSearchInput,
  friendSearchOutput,
  friendSuggestionsOutput,
  friendsListOutput,
  friendsOverviewOutput,
  myQrOutput,
  okOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

/** A stub body that keeps the procedure's type while the WP3.5 body is missing. */
function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const friendsRouter = router({
  list: userProcedure.output(friendsListOutput).query(notImplemented),

  overview: userProcedure.output(friendsOverviewOutput).query(notImplemented),

  search: userProcedure.input(friendSearchInput).output(friendSearchOutput).query(notImplemented),

  incoming: userProcedure.output(friendIncomingOutput).query(notImplemented),

  suggestions: userProcedure.output(friendSuggestionsOutput).query(notImplemented),

  myQr: userProcedure.output(myQrOutput).query(notImplemented),

  request: userProcedure
    .input(friendRequestInput)
    .output(friendRequestOutput)
    .mutation(notImplemented),

  respond: userProcedure
    .input(friendRespondInput)
    .output(friendRespondOutput)
    .mutation(notImplemented),

  remove: userProcedure.input(friendRemoveInput).output(okOutput).mutation(notImplemented),

  addByQr: userProcedure.input(addByQrInput).output(addByQrOutput).mutation(notImplemented),
});
