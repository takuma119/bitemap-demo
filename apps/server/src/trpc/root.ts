import { tracked } from '@trpc/server';
import { z } from 'zod';

import { publicProcedure, router, userProcedure } from './init';

const streamInput = z
  .object({
    lastEventId: z.string().max(64).nullish(),
  })
  .nullish();

export const appRouter = router({
  health: router({
    ping: publicProcedure.query(() => ({ ok: true as const })),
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
