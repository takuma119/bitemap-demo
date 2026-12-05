import type { CreateFastifyContextOptions } from '@trpc/server/adapters/fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { readCookie, SESSION_COOKIE, type SessionStore } from '../auth/session';
import type { EventHub } from '../realtime/hub';

/** Per-request context shared by every procedure. */
export interface Context {
  /** The signed-in user, or `null` for an anonymous request. */
  userId: string | null;
  req: FastifyRequest;
  res: FastifyReply;
  hub: EventHub;
}

export interface CreateContextDeps {
  sessionStore: SessionStore;
  hub: EventHub;
}

/** Builds the Fastify adapter's `createContext` for a session store and hub. */
export function createContextFactory(deps: CreateContextDeps) {
  return ({ req, res }: CreateFastifyContextOptions): Context => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const session = token ? deps.sessionStore.lookup(token) : null;
    return {
      userId: session?.userId ?? null,
      req,
      res,
      hub: deps.hub,
    };
  };
}
