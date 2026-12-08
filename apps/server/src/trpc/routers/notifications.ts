import {
  notificationsListInput,
  notificationsListOutput,
  notificationsMarkReadInput,
  notificationsMarkReadOutput,
  pushConfigOutput,
  pushOkOutput,
  pushSubscriptionInput,
  pushUnsubscribeInput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const notificationsRouter = router({
  list: userProcedure
    .input(notificationsListInput.optional())
    .output(notificationsListOutput)
    .query(() => notImplemented()),
  markRead: userProcedure
    .input(notificationsMarkReadInput)
    .output(notificationsMarkReadOutput)
    .mutation(() => notImplemented()),
  pushSubscribe: userProcedure
    .input(pushSubscriptionInput)
    .output(pushOkOutput)
    .mutation(() => notImplemented()),
  pushUnsubscribe: userProcedure
    .input(pushUnsubscribeInput)
    .output(pushOkOutput)
    .mutation(() => notImplemented()),
  pushConfig: publicProcedure.output(pushConfigOutput).query(() => notImplemented()),
});
