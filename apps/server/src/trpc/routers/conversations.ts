/**
 * Conversation procedures (`data-and-api.md` §2 `conversations`). WP3.6
 * implements DM and meal chat; the bodies still throw NOT_IMPLEMENTED.
 */
import {
  badgeOutput,
  chatMessageSchema,
  conversationGetInput,
  conversationGetOutput,
  conversationsListInput,
  conversationsListOutput,
  markReadInput,
  messagesInput,
  messagesOutput,
  muteInput,
  okOutput,
  openDmInput,
  openDmOutput,
  sendInput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

/** A stub body that keeps the procedure's type while the WP3.6 body is missing. */
function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const conversationsRouter = router({
  list: userProcedure
    .input(conversationsListInput)
    .output(conversationsListOutput)
    .query(notImplemented),

  get: userProcedure
    .input(conversationGetInput)
    .output(conversationGetOutput)
    .query(notImplemented),

  messages: userProcedure.input(messagesInput).output(messagesOutput).query(notImplemented),

  badge: userProcedure.output(badgeOutput).query(notImplemented),

  send: userProcedure.input(sendInput).output(chatMessageSchema).mutation(notImplemented),

  markRead: userProcedure.input(markReadInput).output(okOutput).mutation(notImplemented),

  mute: userProcedure.input(muteInput).output(okOutput).mutation(notImplemented),

  openDm: userProcedure.input(openDmInput).output(openDmOutput).mutation(notImplemented),
});
