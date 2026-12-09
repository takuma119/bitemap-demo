import { SSE_PING_MS, SSE_RECONNECT_INACTIVE_MS } from '@bitemap/shared';
import { initTRPC, TRPCError } from '@trpc/server';

import { AuthError } from '../auth/otp';
import { FriendSearchLimitError } from '../social/friend-search-limiter';
import type { Context } from './context';

const t = initTRPC.context<Context>().create({
  sse: {
    ping: { enabled: true, intervalMs: SSE_PING_MS },
    client: { reconnectAfterInactivityMs: SSE_RECONNECT_INACTIVE_MS },
  },
  errorFormatter({ shape, error, ctx }) {
    const cause = error.cause;
    if (cause instanceof AuthError) {
      const auth: Record<string, string | number> = { code: cause.code };
      if (cause.retryAt !== undefined) auth.retryAt = cause.retryAt;
      if (cause.attemptsLeft !== undefined) auth.attemptsLeft = cause.attemptsLeft;
      if (cause.scope !== undefined) auth.scope = cause.scope;
      (shape.data as Record<string, unknown>).auth = auth;
    } else if (cause instanceof FriendSearchLimitError) {
      (shape.data as Record<string, unknown>).retryAt = cause.retryAt;
    }
    if (ctx?.nodeEnv === 'production') {
      const data = shape.data as Record<string, unknown>;
      delete data.stack;
      if (error.code === 'INTERNAL_SERVER_ERROR') {
        ctx.req.log.error({ err: error.cause ?? error, path: data.path }, 'tRPC internal error');
        return {
          ...shape,
          message: '伺服器發生錯誤',
        };
      }
    }
    return shape;
  },
});

export const router = t.router;
export const mergeRouters = t.mergeRouters;
export const publicProcedure = t.procedure;

/** Requires a signed-in session; anonymous calls get UNAUTHORIZED. */
export const userProcedure = t.procedure.use(({ ctx, next }) => {
  if (ctx.userId === null) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  return next({ ctx: { ...ctx, userId: ctx.userId } });
});

/** Allows a signed-in user or a meal guest; anonymous calls get UNAUTHORIZED. */
export const guestOrUserProcedure = t.procedure.use(({ ctx, next }) => {
  if (ctx.userId === null && ctx.guest === null) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  return next();
});

interface AdminCheckRow {
  role: string;
  status: string;
}

/** Requires an active admin user; anonymous/guest get UNAUTHORIZED, others FORBIDDEN. */
export const adminProcedure = t.procedure.use(({ ctx, next }) => {
  if (ctx.userId === null) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  const row = ctx.h.sqlite
    .prepare('SELECT role, status FROM users WHERE id = ?')
    .get(ctx.userId) as AdminCheckRow | undefined;
  if (row === undefined || row.role !== 'admin' || row.status !== 'active') {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'admin-only' });
  }
  return next({ ctx: { ...ctx, userId: ctx.userId } });
});
