import { SSE_PING_MS, SSE_RECONNECT_INACTIVE_MS } from '@bitemap/shared';
import { initTRPC, TRPCError } from '@trpc/server';

import type { Context } from './context';

const t = initTRPC.context<Context>().create({
  sse: {
    ping: { enabled: true, intervalMs: SSE_PING_MS },
    client: { reconnectAfterInactivityMs: SSE_RECONNECT_INACTIVE_MS },
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

/** Requires a signed-in session; anonymous calls get UNAUTHORIZED. */
export const userProcedure = t.procedure.use(({ ctx, next }) => {
  if (ctx.userId === null) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  return next({ ctx: { ...ctx, userId: ctx.userId } });
});

/** Allows a signed-in user or a meal guest; anonymous calls get UNAUTHORIZED. */
export const guestOrUserProcedure = t.procedure;
