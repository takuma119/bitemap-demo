/**
 * Message-request procedures (`rules.md` §6, `data-and-api.md` §2 `requests`):
 * a stranger asks a ghost for a conversation. WP3.4 implements the bodies.
 */
import {
  okOutput,
  requestAcceptInput,
  requestAcceptOutput,
  requestInboxOutput,
  requestRemoveInput,
  requestSendInput,
  requestSendOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const requestsRouter = router({
  inbox: userProcedure.output(requestInboxOutput).query(notImplemented),

  send: userProcedure.input(requestSendInput).output(requestSendOutput).mutation(notImplemented),

  accept: userProcedure
    .input(requestAcceptInput)
    .output(requestAcceptOutput)
    .mutation(notImplemented),

  remove: userProcedure.input(requestRemoveInput).output(okOutput).mutation(notImplemented),
});
