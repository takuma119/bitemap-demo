import type { Clock } from '@bitemap/shared';
import type { CreateFastifyContextOptions } from '@trpc/server/adapters/fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { readCookie, SESSION_COOKIE, type SessionStore } from '../auth/session';
import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';

/** Per-request context shared by every procedure. */
export interface Context {
  /** The signed-in user, or `null` for an anonymous request. */
  userId: string | null;
  /** The meal guest carried by the guest cookie, or `null`. */
  guest: { guestId: string; mealId: string } | null;
  /** The caller's address, used for the OTP IP rate limit. */
  ip: string;
  req: FastifyRequest;
  res: FastifyReply;
  hub: EventHub;
  h: DbHandle;
  clock: Clock;
}

export interface CreateContextDeps {
  sessionStore: SessionStore;
  hub: EventHub;
  h: DbHandle;
  clock: Clock;
}

/** Builds the Fastify adapter's `createContext` for a session store and hub. */
export function createContextFactory(deps: CreateContextDeps) {
  return ({ req, res }: CreateFastifyContextOptions): Context => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const session = token ? deps.sessionStore.lookup(token) : null;
    return {
      userId: session?.userId ?? null,
      guest: null,
      ip: req.ip,
      req,
      res,
      hub: deps.hub,
      h: deps.h,
      clock: deps.clock,
    };
  };
}
