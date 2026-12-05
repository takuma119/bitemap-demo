import { tracked } from '@trpc/server';
import { z } from 'zod';

import { publicProcedure, router, userProcedure } from './init';

const streamInput = z
  .object({
    lastEventId: z.string().max(64).nullish(),
  })
  .nullish();

/** Placeholder resolver: WP1.1's implementing worker replaces the auth bodies. */
function notImplemented(): never {
  throw new Error('not implemented');
}

export const appRouter = router({
  health: router({
    ping: publicProcedure.query(() => ({ ok: true as const })),
  }),
  auth: router({
    requestOtp: publicProcedure.input(z.object({ phone: z.string() })).mutation(notImplemented),
    verifyOtp: publicProcedure
      .input(z.object({ phone: z.string(), code: z.string() }))
      .mutation(notImplemented),
    session: publicProcedure.query(notImplemented),
    logout: userProcedure.mutation(notImplemented),
  }),
  me: router({
    whoami: publicProcedure.query(({ ctx }) =>
      ctx.userId === null ? null : { userId: ctx.userId },
    ),
  }),
  events: router({
    stream: userProcedure.input(streamInput).subscription(async function* ({ ctx, input, signal }) {
      for await (const item of ctx.hub.subscribeUser(ctx.userId, {
        lastEventId: input?.lastEventId ?? null,
        signal,
        onDrop: () => {
          if (!ctx.res.raw.destroyed) ctx.res.raw.destroy();
        },
      })) {
        yield tracked(item.id, item.event);
      }
    }),
  }),
});

export type AppRouter = typeof appRouter;
export type { ServerEvent } from '../realtime/events';
