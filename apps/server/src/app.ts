import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import {
  DbSessionStore,
  MemorySessionStore,
  readCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
  type SessionStore,
} from './auth/session';
import type { SmsAdapter } from './auth/sms';
import { realClock } from './clock';
import type { Clock } from '@bitemap/shared';
import { createTestDb, type DbHandle } from './db';
import { serverEventSchema } from './realtime/events';
import { EventHub } from './realtime/hub';
import { createContextFactory } from './trpc/context';
import { appRouter } from './trpc/root';

export interface BuildAppOptions {
  logger?: FastifyServerOptions['logger'];
  clock?: Clock;
  sessionStore?: SessionStore;
  /** Enables the `/api/dev/session|emit|drop` routes. Never allowed in production. */
  devAuth?: boolean;
  nodeEnv?: 'development' | 'test' | 'production';
  /** Defaults to true only when `nodeEnv` is production. */
  cookieSecure?: boolean;
  /** Directory holding the built SPA (`index.html` at its root). */
  webDist?: string;
  /** Database handle; defaults to a fresh in-memory test DB (required in production). */
  db?: DbHandle;
  /** SMS adapter; defaults to the dev adapter. */
  sms?: SmsAdapter;
  /** HMAC key for OTP hashes; defaults to a fixed dev pepper (required in production). */
  otpPepper?: string;
  /** D4 demo builds: every issued OTP equals this. */
  otpFixedCode?: string | null;
  /** Coarse per-IP backstop on the auth endpoints. */
  authRateLimit?: { max: number; timeWindowMs: number };
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const nodeEnv = opts.nodeEnv ?? 'development';
  const devAuth = opts.devAuth ?? false;
  if (devAuth && nodeEnv === 'production') {
    throw new Error('DEV_AUTH=1 cannot be combined with NODE_ENV=production');
  }

  const clock = opts.clock ?? realClock;
  const cookieSecure = opts.cookieSecure ?? nodeEnv === 'production';
  const ownDb = opts.db === undefined;
  if (ownDb && nodeEnv === 'production') {
    throw new Error('buildApp needs an explicit db in production');
  }
  const h = opts.db ?? createTestDb();
  // Existing route tests build an app without a DB; keep them on the in-memory
  // store until the DB-backed auth wiring lands. With `db`, use the real store.
  const sessionStore =
    opts.sessionStore ?? (opts.db ? new DbSessionStore(opts.db, clock) : new MemorySessionStore());
  const hub = new EventHub({ clock });

  const app = Fastify({ logger: opts.logger ?? false });
  if (ownDb) {
    app.addHook('onClose', () => {
      h.close();
    });
  }

  void app.register(cookie);

  app.addHook('onRequest', async (req, reply) => {
    const path = (req.url.split('?')[0] ?? '').trim();

    // Mutations from another origin are rejected even before tRPC sees them.
    if (req.method === 'POST' && path.startsWith('/api/trpc')) {
      const origin = req.headers.origin;
      if (origin !== undefined && !sameOrigin(origin, req.headers.host)) {
        return reply
          .code(403)
          .send({ statusCode: 403, error: 'Forbidden', message: 'Cross-origin request rejected' });
      }
    }

    // An unauthenticated stream must fail with 401, not a 200 error event.
    if (req.method === 'GET' && path === '/api/trpc/events.stream') {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE);
      if (!token || sessionStore.lookup(token) === null) {
        return reply
          .code(401)
          .send({ statusCode: 401, error: 'Unauthorized', message: 'Authentication required' });
      }
    }

    return undefined;
  });

  app.get('/healthz', () => ({ ok: true }));

  if (devAuth) {
    registerDevRoutes(app, { hub, sessionStore, cookieSecure });
  }

  void app.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: createContextFactory({ sessionStore, hub, h, clock }),
    },
  });

  const webDist = opts.webDist;
  if (webDist && existsSync(join(webDist, 'index.html'))) {
    registerSpaRoutes(app, webDist);
  } else {
    app.setNotFoundHandler((req, reply) => {
      void reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Route ${req.method}:${req.url} not found`,
      });
    });
  }

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError) {
      void reply
        .code(400)
        .send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request body' });
      return;
    }
    void reply.send(error);
  });

  return app;
}

interface DevRouteDeps {
  hub: EventHub;
  sessionStore: SessionStore;
  cookieSecure: boolean;
}

function registerDevRoutes(app: FastifyInstance, deps: DevRouteDeps): void {
  const userIdBody = z.object({ userId: z.string().min(1) });

  app.post('/api/dev/session', (req, reply) => {
    const { userId } = userIdBody.parse(req.body);
    const token = deps.sessionStore.create(userId);
    void reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(deps.cookieSecure));
    return { ok: true };
  });

  app.post('/api/dev/emit', (req) => {
    const body = z.object({ userId: z.string().min(1), event: serverEventSchema }).parse(req.body);
    deps.hub.publishToUser(body.userId, body.event);
    return { ok: true };
  });

  app.post('/api/dev/drop', (req) => {
    const { userId } = userIdBody.parse(req.body);
    deps.hub.dropUser(userId);
    return { ok: true };
  });

  app.log.warn('DEV_AUTH=1: /api/dev/session, /api/dev/emit and /api/dev/drop are enabled');
}

function registerSpaRoutes(app: FastifyInstance, webDist: string): void {
  void app.register(fastifyStatic, {
    root: webDist,
    wildcard: true,
    setHeaders(res, filePath) {
      if (filePath.includes('/assets/')) {
        res.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.header('Cache-Control', 'no-cache');
      }
    },
  });

  app.setNotFoundHandler((req, reply) => {
    const path = (req.url.split('?')[0] ?? '').trim();
    if (
      req.method !== 'GET' ||
      path === '/api' ||
      path.startsWith('/api/') ||
      path === '/healthz'
    ) {
      void reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Route ${req.method}:${path} not found`,
      });
      return;
    }
    void reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache');
    void reply.sendFile('index.html');
  });
}

function sameOrigin(origin: string, host: string | undefined): boolean {
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}
