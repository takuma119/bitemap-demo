import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import {
  AUTH_IP_BURST_MAX,
  AUTH_IP_BURST_WINDOW_MS,
  FRIEND_SEARCH_IP_MAX,
  FRIEND_SEARCH_IP_WINDOW_MS,
  MAP_TILE_ORIGINS,
  MEDIA_CACHE_MAX_AGE_S,
  normalizePhone,
  PHOTO_CONTENT_TYPES,
  PHOTO_ERRORS,
  PHOTO_MAX_BYTES,
  TRPC_MAX_PARAM_LENGTH,
  VISIT_TICKER_MS,
  taipeiDay,
  type Clock,
  type PhotoErrorCode,
} from '@bitemap/shared';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { and, eq, sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { buildAccountExport, exportFilename } from './account/export';
import { FIREBASE_CSP_SOURCES, type FirebaseAuthConfig } from './auth/firebase';
import { GUEST_COOKIE, resolveGuest } from './auth/guest';
import { registerOAuthRoutes, type OAuthConfig } from './auth/oauth';
import { DEV_OTP_PEPPER } from './auth/otp';
import {
  DbSessionStore,
  readCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
  type SessionStore,
} from './auth/session';
import { DevSmsAdapter, type SmsAdapter } from './auth/sms';
import { offsetClock, realClock, type OffsetClock } from './clock';
import { createTestDb, type DbHandle } from './db';
import { placePhotos } from './db/schema';
import { DEFAULT_DATA_DIR, expandHome } from './db/paths';
import { ledger, profiles } from './db/schema';
import { createRuntimeIds } from './ids';
import { createJobRunner, type JobRunner } from './jobs/runner';
import { registerMealJobs } from './meals/jobs';
import { registerLedgerAuditJob } from './rewards/audit-job';
import { registerTitlesNightlyJob } from './rewards/titles';
import { createMockDriver, type MockDriver } from './mock/driver';
import { registerMockUpkeepJob } from './mock/upkeep';
import { FakePushTransport } from './notifications/fake-push';
import type { PushTransport } from './notifications/notify';
import { PhotoError } from './photos/errors';
import { DiskMediaStore, type MediaStore } from './photos/media-store';
import { uploadPhoto } from './photos/upload';
import { PresenceStore } from './presence/store';
import { resetStageDemoScenario } from './seed/stage-demo';
import { serverEventSchema } from './realtime/events';
import { EventHub } from './realtime/hub';
import { RouteCache } from './routing/cache';
import { FakeRoutingProvider } from './routing/fake';
import type { RoutingProvider } from './routing/provider';
import { DEV_APP_SECRET, deriveAppKeys } from './secrets';
import { FriendSearchLimiter } from './social/friend-search-limiter';
import { pairKey } from './social/relations';
import { registerStatsJobs } from './stats/job';
import { createContextFactory } from './trpc/context';
import { appRouter } from './trpc/root';
import { NavRateLimiter } from './trpc/routers/nav';
import { VisitService } from './visits/service';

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
  /** HMAC key for social aliases, ghost ids, jitter and QR tokens. */
  appSecret?: string;
  /** D4 demo builds: every issued OTP equals this. */
  otpFixedCode?: string | null;
  /** Firebase Phone Auth config; `null` (default) keeps the OTP provider only. */
  firebase?: FirebaseAuthConfig | null;
  /** LINE/Google OAuth wiring; `null` (default) disables both providers. */
  oauth?: OAuthConfig | null;
  /** Coarse per-IP backstop on the auth endpoints. */
  authRateLimit?: { max: number; timeWindowMs: number };
  /** Trust `X-Forwarded-For`; off by default (TRUST_PROXY). */
  trustProxy?: boolean;
  /** Global mock world (`MOCK_WORLD`); defaults to on. */
  mockWorld?: boolean;
  /**
   * Stage-demo scenario (`DEMO_SCENARIO`); defaults to the process env. When
   * on, a fresh database is seeded with the pristine stage-demo scenario.
   */
  demoScenario?: boolean;
  /**
   * Mock driver mode (`rules.md` §20.3): `off` (default) creates no driver,
   * `manual` creates one tests tick by hand, `auto` also starts it on ready.
   */
  mockDriver?: 'off' | 'manual' | 'auto';
  /**
   * Generic job runner mode: `manual` (default) schedules and runs only when a
   * caller calls `runDue`, `auto` also boots and polls on ready.
   */
  jobs?: 'manual' | 'auto';
  /** Walking-route provider (WP5.1); optional. */
  routing?: RoutingProvider;
  /** Photo media store; defaults to `DiskMediaStore` under the data dir. */
  media?: MediaStore;
  /** Dwelling-visit ticker mode: `manual` (default) or `auto`. */
  visitTicker?: 'auto' | 'manual';
  /** Web Push transport; defaults to `null`. */
  push?: PushTransport | null;
  /** VAPID public key for `notifications.pushConfig`; defaults to `null`. */
  vapidPublicKey?: string | null;
  /** Tile origins allowed in Content-Security-Policy; defaults to `MAP_TILE_ORIGINS`. */
  mapTileOrigins?: readonly string[];
}

declare module 'fastify' {
  interface FastifyInstance {
    /** The in-process mock driver, or null when `mockDriver` is `off`. */
    mockDriver: MockDriver | null;
    /** The generic job runner (always present; polling only in `auto`). */
    jobs: JobRunner;
    /** The visits/stamps service (always present). */
    visits: VisitService;
  }
}

export function buildApp(opts: BuildAppOptions = {}): FastifyInstance {
  const nodeEnv = opts.nodeEnv ?? 'development';
  const devAuth = opts.devAuth ?? false;
  if (devAuth && nodeEnv === 'production') {
    throw new Error('DEV_AUTH=1 cannot be combined with NODE_ENV=production');
  }

  // One clock instance for everything; the dev `/api/dev/clock` route shifts
  // it in place so the presence store sees the same instant as every router.
  const clock = offsetClock(opts.clock ?? realClock);
  const mockWorld = opts.mockWorld ?? true;
  const demoScenario = opts.demoScenario ?? process.env.DEMO_SCENARIO === 'on';
  const cookieSecure = opts.cookieSecure ?? nodeEnv === 'production';
  const ownDb = opts.db === undefined;
  if (ownDb && nodeEnv === 'production') {
    throw new Error('buildApp needs an explicit db in production');
  }
  if (nodeEnv === 'production' && opts.otpPepper === undefined) {
    throw new Error('OTP_PEPPER is required when NODE_ENV=production');
  }
  const h = opts.db ?? createTestDb();
  const sessionStore = opts.sessionStore ?? new DbSessionStore(h, clock);
  const hub = new EventHub({ clock });
  const presence = new PresenceStore({ clock });
  const friendSearch = new FriendSearchLimiter({ clock });
  const sms = opts.sms ?? new DevSmsAdapter({ clock, nodeEnv });
  const otpPepper = opts.otpPepper ?? DEV_OTP_PEPPER;
  const otpFixedCode = opts.otpFixedCode ?? null;
  const keys = deriveAppKeys(opts.appSecret ?? DEV_APP_SECRET);
  const authRateLimit = opts.authRateLimit ?? {
    max: AUTH_IP_BURST_MAX,
    timeWindowMs: AUTH_IP_BURST_WINDOW_MS,
  };

  const app = Fastify({
    logger: withLogRedaction(opts.logger),
    trustProxy: opts.trustProxy ?? false,
    routerOptions: {
      // Batched tRPC calls put every procedure name in one URL parameter.
      maxParamLength: TRPC_MAX_PARAM_LENGTH,
    },
  });
  if (ownDb) {
    app.addHook('onClose', () => {
      h.close();
    });
  }
  const jobsMode = opts.jobs ?? 'manual';
  const jobs = createJobRunner({ h, clock, log: app.log });
  app.decorate('jobs', jobs);
  if (demoScenario) {
    // Staging boot on a fresh database: seed the pristine stage-demo scenario
    // once. An already-seeded database keeps its state (the 1-tap reset in
    // Settings is how a rehearsal restarts).
    try {
      const stageUser = h.db
        .select({ userId: profiles.userId })
        .from(profiles)
        .where(eq(profiles.handle, 'xiaoqing'))
        .get();
      if (stageUser === undefined) resetStageDemoScenario(h, presence, clock.now());
    } catch (err) {
      app.log.warn({ err }, 'stage-demo boot seed failed');
    }
  }

  const visits = new VisitService({
    h,
    hub,
    clock,
    mockWorld,
    keys,
    push: opts.push ?? null,
    log: app.log,
  });
  app.decorate('visits', visits);
  try {
    visits.recover(clock.now());
  } catch (err) {
    app.log.warn({ err }, 'visits.recover failed');
  }
  if ((opts.visitTicker ?? 'manual') === 'auto') {
    const visitTimer = setInterval(() => {
      try {
        visits.tickAll(clock.now());
      } catch (err) {
        app.log.error({ err }, 'visits.tickAll failed');
      }
    }, VISIT_TICKER_MS);
    visitTimer.unref();
    app.addHook('onClose', () => {
      clearInterval(visitTimer);
    });
  }

  const dataDir = expandHome(process.env.DATA_DIR?.trim() || DEFAULT_DATA_DIR);
  const media = opts.media ?? new DiskMediaStore(join(dataDir, 'media'));
  const routing = opts.routing ?? new FakeRoutingProvider();
  const routeCache = new RouteCache({ clock });
  const navRateLimiter = new NavRateLimiter(clock);
  registerMealJobs(jobs, {
    h,
    hub,
    keys,
    clock,
    mockWorld,
    push: opts.push ?? null,
    jobs,
  });
  registerLedgerAuditJob(jobs, { h, clock, log: app.log });
  registerTitlesNightlyJob(jobs, { h, clock });
  registerStatsJobs(jobs, { h, clock, mockWorld, log: app.log });
  if (jobsMode === 'auto') {
    app.addHook('onReady', () => {
      jobs.start();
    });
  }
  app.addHook('onClose', () => {
    jobs.stop();
  });

  const mockDriverMode = opts.mockDriver ?? 'off';
  if (mockDriverMode !== 'off' && mockWorld) {
    registerMockUpkeepJob(jobs, {
      h,
      clock,
      scheduleOnBoot: mockDriverMode === 'auto',
    });
  }
  const mockDriver =
    mockDriverMode === 'off'
      ? null
      : createMockDriver({
          h,
          clock,
          hub,
          presence,
          keys,
          jobs,
          visits,
          routing,
          mockWorld,
          demoScenario,
          log: app.log,
        });
  app.decorate('mockDriver', mockDriver);
  if (mockDriver !== null) {
    if (mockDriverMode === 'auto') {
      app.addHook('onReady', () => {
        mockDriver.start();
      });
    }
    app.addHook('onClose', () => {
      mockDriver.stop();
    });
  }
  if (otpFixedCode !== null) {
    app.log.warn('OTP_FIXED_CODE is set: every OTP uses the fixed demo code');
  }

  void app.register(cookie);

  // The per-IP backstop applies only to the sign-in mutations (OTP and
  // Firebase) and to `friends.search`; every other route (including every
  // other tRPC procedure) is skipped. The two limited paths get separate
  // counters.
  void app.register(rateLimit, {
    global: true,
    max: (req) =>
      isFriendSearchQuery(req.method, req.url) ? FRIEND_SEARCH_IP_MAX : authRateLimit.max,
    timeWindow: (req) =>
      isFriendSearchQuery(req.method, req.url)
        ? FRIEND_SEARCH_IP_WINDOW_MS
        : authRateLimit.timeWindowMs,
    keyGenerator: (req) =>
      isFriendSearchQuery(req.method, req.url) ? `friend-search:${req.ip}` : req.ip,
    allowList: (req) =>
      !isAuthMutation(req.method, req.url) &&
      !isFriendSearchQuery(req.method, req.url) &&
      !isOAuthAuthRoute(req.method, req.url),
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many requests',
    }),
  });

  const tileOrigins = (opts.mapTileOrigins ?? MAP_TILE_ORIGINS).join(' ');
  // Firebase Phone Auth loads reCAPTCHA scripts, frames and XHRs from Google;
  // without Firebase the header stays exactly as it was before.
  const firebase = opts.firebase ?? null;
  const oauth = opts.oauth ?? null;
  const scriptSources = ["'self'"];
  const connectSources = ["'self'"];
  if (tileOrigins) connectSources.push(tileOrigins);
  if (firebase !== null) {
    scriptSources.push(...FIREBASE_CSP_SOURCES.script);
    connectSources.push(...FIREBASE_CSP_SOURCES.connect);
  }
  const cspDirectives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${tileOrigins ? ` ${tileOrigins}` : ''}`,
    "font-src 'self' data:",
    `connect-src ${connectSources.join(' ')}`,
    ...(firebase === null ? [] : [`frame-src ${FIREBASE_CSP_SOURCES.frame.join(' ')}`]),
    "worker-src 'self' blob:",
    'child-src blob:',
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  const cspHeader = cspDirectives.join('; ');

  app.addHook('onSend', (_req, reply, payload, done) => {
    void reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'strict-origin-when-cross-origin')
      .header('X-Frame-Options', 'DENY')
      .header(
        'Permissions-Policy',
        'geolocation=(self), camera=(self), microphone=(), payment=(), usb=()',
      )
      .header('Cross-Origin-Opener-Policy', 'same-origin')
      .header('Content-Security-Policy', cspHeader);
    if (cookieSecure) {
      void reply.header('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    done(null, payload);
  });

  app.addHook('onRequest', async (req, reply) => {
    const path = (req.url.split('?')[0] ?? '').trim();

    // Non-GET/HEAD requests under /api/ must carry a same-origin Origin; missing
    // is as bad as wrong. /api/dev/* is exempt (registered only with DEV_AUTH=1).
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      (path === '/api' || path.startsWith('/api/')) &&
      !path.startsWith('/api/dev/')
    ) {
      const origin = req.headers.origin;
      if (origin === undefined || !sameOrigin(origin, req.headers.host)) {
        return reply
          .code(403)
          .send({ statusCode: 403, error: 'Forbidden', message: 'Cross-origin request rejected' });
      }
    }

    // tRPC rejects a POST without a content-type (415). A bodyless mutation is
    // still a JSON request with no input, so give it the JSON content type; the
    // plugin's parser turns the empty body into no input.
    if (
      req.method === 'POST' &&
      path.startsWith('/api/trpc') &&
      req.headers['content-type'] === undefined &&
      req.headers['transfer-encoding'] === undefined &&
      (req.headers['content-length'] === undefined || req.headers['content-length'] === '0')
    ) {
      req.headers['content-type'] = 'application/json';
    }

    // An unauthenticated stream must fail with 401, not a 200 error event. A
    // live guest cookie is a valid caller: the stream is its only meal feed.
    if (req.method === 'GET' && path === '/api/trpc/events.stream') {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE);
      const signedIn = token !== undefined && sessionStore.lookup(token) !== null;
      const guestToken = readCookie(req.headers.cookie, GUEST_COOKIE);
      const guest = guestToken === undefined ? null : resolveGuest(h, guestToken, clock.now());
      if (!signedIn && guest === null) {
        return reply
          .code(401)
          .send({ statusCode: 401, error: 'Unauthorized', message: 'Authentication required' });
      }
    }

    return undefined;
  });

  app.get('/healthz', () => ({ ok: true }));

  // §22 data export: the same session cookie as tRPC, a JSON attachment, never
  // cached. The response body is the user's data, so it is never logged.
  app.get('/api/me/export', (req, reply) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const session = token === undefined ? null : sessionStore.lookup(token);
    if (session === null) {
      return reply
        .code(401)
        .send({ statusCode: 401, error: 'Unauthorized', message: 'Authentication required' });
    }

    const now = clock.now();
    const payload = buildAccountExport(h, session.userId, now);
    return reply
      .header('Cache-Control', 'no-store')
      .header('Content-Type', 'application/json')
      .header('Content-Disposition', `attachment; filename="${exportFilename(now)}"`)
      .send(JSON.stringify(payload));
  });

  // §21.5 photo upload (raw image body, not multipart).
  const PHOTO_ERROR_STATUS: Record<PhotoErrorCode, number> = {
    [PHOTO_ERRORS['not-found']]: 404,
    [PHOTO_ERRORS['not-allowed']]: 403,
    [PHOTO_ERRORS['daily-limit']]: 429,
    [PHOTO_ERRORS['total-limit']]: 429,
    [PHOTO_ERRORS['storage-full']]: 507,
    [PHOTO_ERRORS['too-large']]: 413,
    [PHOTO_ERRORS['bad-image']]: 400,
  };

  void app.register((photoScope, _opts, done) => {
    for (const mime of PHOTO_CONTENT_TYPES) {
      photoScope.addContentTypeParser(
        mime,
        { parseAs: 'buffer', bodyLimit: PHOTO_MAX_BYTES },
        (_req, body, parseDone) => {
          parseDone(null, body);
        },
      );
    }

    photoScope.post<{ Params: { id: string } }>(
      '/api/places/:id/photos',
      { bodyLimit: PHOTO_MAX_BYTES },
      async (req, reply) => {
        const token = readCookie(req.headers.cookie, SESSION_COOKIE);
        const session = token === undefined ? null : sessionStore.lookup(token);
        if (session === null) {
          return reply
            .code(401)
            .send({ statusCode: 401, error: 'Unauthorized', message: 'Authentication required' });
        }

        const contentType = req.headers['content-type'] ?? '';
        const body = req.body;
        if (!Buffer.isBuffer(body)) {
          return reply.code(400).send({ error: PHOTO_ERRORS['bad-image'] });
        }

        try {
          const photo = await uploadPhoto(
            { h, hub, clock, media },
            {
              userId: session.userId,
              placeId: req.params.id,
              body,
              contentType,
              now: clock.now(),
            },
          );
          return reply.code(201).send({ photo });
        } catch (err) {
          if (err instanceof PhotoError) {
            return reply.code(PHOTO_ERROR_STATUS[err.code]).send({ error: err.code });
          }
          throw err;
        }
      },
    );
    done();
  });

  // §21.5 served media: immutable WebP bytes for visible photos only.
  const MEDIA_FILE_RE = /^[0-9a-f-]{36}\.webp$/;
  app.get<{ Params: { file: string } }>('/media/:file', async (req, reply) => {
    const file = req.params.file;
    if (!MEDIA_FILE_RE.test(file)) {
      return reply.code(404).send({ error: PHOTO_ERRORS['not-found'] });
    }
    const row = h.db
      .select({ path: placePhotos.path })
      .from(placePhotos)
      .where(and(eq(placePhotos.path, file), eq(placePhotos.status, 'visible')))
      .get();
    if (row === undefined) {
      return reply.code(404).send({ error: PHOTO_ERRORS['not-found'] });
    }
    const data = await media.read(file);
    if (data === null) {
      return reply.code(404).send({ error: PHOTO_ERRORS['not-found'] });
    }
    return reply
      .header('Content-Type', 'image/webp')
      .header('Cache-Control', `public, max-age=${MEDIA_CACHE_MAX_AGE_S}, immutable`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });

  if (devAuth) {
    registerDevRoutes(app, {
      hub,
      sessionStore,
      cookieSecure,
      h,
      clock,
      sms,
      presence,
      media,
      push: opts.push ?? null,
    });
  }

  // LINE/Google sign-in (`/api/auth/:provider/start|callback`); the providers
  // are registered even when unconfigured so they answer 404 without leaking
  // whether credentials exist.
  if (oauth !== null) {
    // Register through a plugin: the rate-limit plugin below installs its
    // per-route `onRoute` hook when it runs at ready, so routes added directly
    // on the root here would escape the auth burst limiter.
    void app.register((instance, _opts, done) => {
      registerOAuthRoutes(instance, {
        h,
        clock,
        sessions: sessionStore,
        keys,
        oauth,
        cookieSecure,
      });
      done();
    });
  }

  void app.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: createContextFactory({
        sessionStore,
        hub,
        h,
        presence,
        friendSearch,
        clock,
        keys,
        mockWorld,
        mockDriverMode,
        mockDriver,
        demoScenario,
        push: opts.push ?? null,
        vapidPublicKey: opts.vapidPublicKey ?? null,
        jobs,
        visits,
        media,
        routing,
        routeCache,
        navRateLimiter,
        sms,
        otpPepper,
        otpFixedCode,
        firebase: opts.firebase ?? null,
        oauth,
        cookieSecure,
        nodeEnv,
      }),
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

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof z.ZodError) {
      void reply
        .code(400)
        .send({ statusCode: 400, error: 'Bad Request', message: 'Invalid request body' });
      return;
    }
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      req.log.error({ err: error }, 'request error');
      if (nodeEnv === 'production') {
        void reply.code(statusCode).send({
          statusCode,
          error: 'Internal Server Error',
          message: '伺服器發生錯誤',
        });
        return;
      }
    }
    void reply.code(statusCode).send(error);
  });

  return app;
}

interface DevRouteDeps {
  hub: EventHub;
  sessionStore: SessionStore;
  cookieSecure: boolean;
  h: DbHandle;
  clock: OffsetClock;
  sms: SmsAdapter;
  presence: PresenceStore;
  media: MediaStore;
  push: PushTransport | null;
}

function registerDevRoutes(app: FastifyInstance, deps: DevRouteDeps): void {
  const userIdBody = z.object({
    userId: z.string().min(1),
    // Opt-in: seed a profile stub for a newly created synthetic account.
    profile: z.boolean().optional(),
  });
  /** Dev sign-in by synthetic user id or by an existing profile handle. */
  const sessionBody = z.union([userIdBody, z.object({ handle: z.string().min(1) })]);

  // The phone number is in the query string; keep it out of the access log.
  app.get('/api/dev/otp', { logLevel: 'warn' }, (req, reply) => {
    const { phone } = z.object({ phone: z.string() }).parse(req.query);
    if (!(deps.sms instanceof DevSmsAdapter)) {
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'No dev SMS' });
    }
    const phoneE164 = normalizePhone(phone);
    const code = phoneE164 === null ? null : deps.sms.lastCodeFor(phoneE164);
    if (code === null) {
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'No OTP sent' });
    }
    return { code };
  });

  app.post('/api/dev/session', (req, reply) => {
    const body = sessionBody.parse(req.body);
    let userId: string;
    if ('handle' in body) {
      const row = deps.h.sqlite
        .prepare('SELECT user_id AS userId FROM profiles WHERE handle = ?')
        .get(body.handle) as { userId: string } | undefined;
      if (row === undefined) {
        return reply
          .code(404)
          .send({ statusCode: 404, error: 'Not Found', message: 'Unknown handle' });
      }
      userId = row.userId;
    } else {
      userId = body.userId;
      const now = deps.clock.now();
      const inserted = deps.h.sqlite
        .prepare(
          `INSERT OR IGNORE INTO users
            (id, phone_e164, role, status, is_mock, adult_confirmed_at, created_at, deleted_at)
           VALUES (?, NULL, 'user', 'active', 0, ?, ?, NULL)`,
        )
        .run(userId, now, now).changes;
      // Opt-in: a fresh synthetic account gets the same profile stub an OTP
      // sign-up creates, so e2e onboarding mutations have a row to update
      // without spending the OTP per-IP budget.
      if (inserted > 0 && body.profile === true) {
        const handle = `u${randomBytes(6).toString('hex')}`;
        deps.h.sqlite
          .prepare(
            `INSERT OR IGNORE INTO profiles
              (user_id, display_name, handle, species, colour, budget_band, visibility,
               title_key, updated_at, created_at)
             VALUES (?, '新朋友', ?, 'pig', 'orig', 'any', 'anon', 'newbie', ?, ?)`,
          )
          .run(userId, handle, now, now);
      }
    }
    const token = deps.sessionStore.create(userId);
    void reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(deps.cookieSecure));
    return { ok: true };
  });

  /**
   * Shifts the one injected clock. The offset is absolute and applies to every
   * consumer (presence store, sessions, routers); e2e uses it to age fixes past
   * the stranger delay without waiting. Absent without DEV_AUTH.
   */
  app.post('/api/dev/clock', (req) => {
    const body = z.object({ offsetMs: z.number().int() }).parse(req.body);
    deps.clock.setOffsetMs(body.offsetMs);
    return { now: deps.clock.now() };
  });

  /**
   * Empties the in-memory presence store. Specs in the `presence` project share
   * one server, so a fix left by an earlier spec would otherwise surface as an
   * extra ghost in the next one (fixes live for 15 minutes).
   */
  app.post('/api/dev/presence/reset', () => {
    deps.presence.clear();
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

  /** Makes two users friends without going through the request flow. */
  app.post('/api/dev/befriend', (req) => {
    const body = z
      .object({
        a: z.string().min(1),
        b: z.string().min(1),
        ageMs: z.number().int().min(0).optional(),
      })
      .parse(req.body);
    const { low, high } = pairKey(body.a, body.b);
    deps.h.sqlite
      .prepare(
        `INSERT OR IGNORE INTO friendships (user_low, user_high, source, created_at)
         VALUES (?, ?, 'request', ?)`,
      )
      .run(low, high, deps.clock.now() - (body.ageMs ?? 0));
    return { ok: true };
  });

  /**
   * Grants Bites and/or XP directly for e2e journeys (WP5.6). One `admin`
   * ledger row per currency keeps the profile caches equal to their ledger
   * sums (the nightly audit flags a bare cache bump); both land in the same
   * IMMEDIATE transaction.
   */
  app.post('/api/dev/grant', (req, reply) => {
    const body = z
      .object({
        userId: z.string().min(1),
        bites: z.number().int().min(0).optional(),
        xp: z.number().int().min(0).optional(),
      })
      .parse(req.body);
    const bites = body.bites ?? 0;
    const xp = body.xp ?? 0;
    if (bites === 0 && xp === 0) return { ok: true };

    const now = Math.trunc(deps.clock.now());
    const day = taipeiDay(now);
    const ids = createRuntimeIds(deps.clock);
    const profile = deps.h.db
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.userId, body.userId))
      .get();
    if (profile === undefined) {
      return reply
        .code(404)
        .send({ statusCode: 404, error: 'Not Found', message: 'Unknown profile' });
    }

    deps.h.db.transaction(
      (tx) => {
        if (bites > 0) {
          tx.insert(ledger)
            .values({
              id: ids.next(),
              userId: body.userId,
              currency: 'bites',
              delta: bites,
              reason: 'admin',
              refType: 'dev-grant',
              refId: ids.next(),
              day,
              capped: false,
              createdAt: now,
            })
            .run();
          tx.update(profiles)
            .set({ bitesBalance: sql`${profiles.bitesBalance} + ${bites}` })
            .where(eq(profiles.userId, body.userId))
            .run();
        }
        if (xp > 0) {
          tx.insert(ledger)
            .values({
              id: ids.next(),
              userId: body.userId,
              currency: 'xp',
              delta: xp,
              reason: 'admin',
              refType: 'dev-grant',
              refId: ids.next(),
              day,
              capped: false,
              createdAt: now,
            })
            .run();
          tx.update(profiles)
            .set({ totalXp: sql`${profiles.totalXp} + ${xp}` })
            .where(eq(profiles.userId, body.userId))
            .run();
        }
      },
      { behavior: 'immediate' },
    );
    return { ok: true };
  });

  app.post('/api/dev/role', (req, reply) => {
    const body = z
      .object({
        userId: z.string().min(1),
        role: z.enum(['admin', 'user']),
      })
      .parse(req.body);
    const result = deps.h.sqlite
      .prepare('UPDATE users SET role = ? WHERE id = ?')
      .run(body.role, body.userId);
    if (result.changes === 0) {
      return reply.code(404).send({ statusCode: 404, error: 'Not Found', message: 'Unknown user' });
    }
    return { ok: true, userId: body.userId, role: body.role };
  });

  // Minimal 1x1 lossless WebP for dev moderation seeding.
  const TINY_WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

  app.post('/api/dev/seed-moderation', async (req) => {
    const body = z
      .object({
        userId: z.string().min(1),
        placeId: z.string().min(1),
        reporterId: z.string().min(1).optional(),
        comment: z.string().min(1).max(200).optional(),
      })
      .parse(req.body);
    const now = Math.trunc(deps.clock.now());
    const ids = createRuntimeIds(deps.clock);
    const visitId = ids.next();
    const photoId = ids.next();
    const fileName = `${photoId}.webp`;
    const commentText = body.comment ?? '測試留言';

    const day = taipeiDay(now);
    deps.h.sqlite
      .prepare(
        `INSERT INTO visits (
           id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at,
           status, method, comment, comment_at, comment_hidden, spoofed, is_mock, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'counted', 'manual', ?, ?, 0, 0, 0, ?)`,
      )
      .run(visitId, body.userId, body.placeId, day, now, now, now, commentText, now, now);

    deps.h.sqlite
      .prepare(
        `INSERT INTO place_photos (id, place_id, user_id, source, path, width, height, bytes, status, created_at)
         VALUES (?, ?, ?, 'user', ?, 1, 1, ?, 'visible', ?)`,
      )
      .run(photoId, body.placeId, body.userId, fileName, TINY_WEBP.length, now);

    await deps.media.put(fileName, TINY_WEBP);

    if (body.reporterId !== undefined) {
      deps.h.sqlite
        .prepare(
          `INSERT INTO reports (id, reporter_id, target_user_id, target_kind, target_id, reason, status, created_at)
           VALUES (?, ?, ?, 'photo', ?, 'inappropriate', 'open', ?)`,
        )
        .run(ids.next(), body.reporterId, body.userId, photoId, now);
      deps.h.sqlite
        .prepare(
          `INSERT INTO reports (id, reporter_id, target_user_id, target_kind, target_id, reason, status, created_at)
           VALUES (?, ?, ?, 'comment', ?, 'inappropriate', 'open', ?)`,
        )
        .run(ids.next(), body.reporterId, body.userId, visitId, now + 1);
    }

    return { visitId, photoId };
  });

  if (deps.push instanceof FakePushTransport) {
    const fakePush = deps.push;
    app.get('/api/dev/push-log', () => fakePush.sent);
    app.delete('/api/dev/push-log', () => {
      fakePush.sent = [];
      return { ok: true };
    });
  }

  app.log.warn(
    'DEV_AUTH=1: /api/dev/session, /api/dev/clock, /api/dev/presence/reset, /api/dev/emit, /api/dev/drop, /api/dev/befriend, /api/dev/grant, /api/dev/role and /api/dev/seed-moderation are enabled',
  );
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
      path === '/media' ||
      path.startsWith('/media/') ||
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

const TRPC_PATH_PREFIX = '/api/trpc/';

/** pino redaction paths for credentials and coordinate fields. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
  '*.lat',
  '*.lng',
] as const;

interface SerializableRequest {
  method?: string;
  url?: string;
  hostname?: string;
  ip?: string;
  headers?: Record<string, unknown>;
}

/** Strips the `input` query parameter from every `/api/trpc/*` URL (keeping `batch=1`, etc.). */
export function sanitizeRequestUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const queryAt = url.indexOf('?');
  if (queryAt === -1) return url;
  const path = url.slice(0, queryAt);
  if (!path.startsWith(TRPC_PATH_PREFIX)) return url;
  const params = new URLSearchParams(url.slice(queryAt + 1));
  params.delete('input');
  const rest = params.toString();
  return rest.length > 0 ? `${path}?${rest}` : path;
}

/** Custom `req` serializer: method/path/host only, with private queries removed. */
function redactRequest(req: SerializableRequest): Record<string, unknown> {
  return {
    method: req.method,
    url: sanitizeRequestUrl(req.url),
    hostname: req.hostname,
    remoteAddress: req.ip,
  };
}

/**
 * Merges the coordinate/credential redaction into the caller's pino logger.
 * A bare `true` keeps Fastify's default level while still adding the hooks.
 */
function withLogRedaction(logger: FastifyServerOptions['logger']): FastifyServerOptions['logger'] {
  if (logger === undefined || logger === false) return logger;
  const base: Record<string, unknown> = logger === true ? { level: 'info' } : { ...logger };
  const existing =
    typeof base.serializers === 'object' && base.serializers !== null
      ? (base.serializers as Record<string, unknown>)
      : {};
  return {
    ...base,
    redact: { paths: [...REDACT_PATHS], censor: '[redacted]' },
    serializers: { ...existing, req: redactRequest },
  };
}

function sameOrigin(origin: string, host: string | undefined): boolean {
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** True for POSTs whose tRPC path list contains one of the sign-in mutations. */
function isAuthMutation(method: string, url: string): boolean {
  if (method !== 'POST') return false;
  const path = (url.split('?')[0] ?? '').trim();
  const prefix = '/api/trpc/';
  if (!path.startsWith(prefix)) return false;
  return path
    .slice(prefix.length)
    .split(',')
    .some(
      (name) =>
        name === 'auth.requestOtp' ||
        name === 'auth.verifyOtp' ||
        name === 'auth.verifyFirebasePhone',
    );
}

/** True for the LINE/Google OAuth start and callback GETs (`rules.md` §1). */
function isOAuthAuthRoute(method: string, url: string): boolean {
  if (method !== 'GET') return false;
  const path = (url.split('?')[0] ?? '').trim();
  return /^\/api\/auth\/[A-Za-z]+\/(?:start|callback)$/.test(path);
}

/** True for GETs whose tRPC path list contains `friends.search`. */
function isFriendSearchQuery(method: string, url: string): boolean {
  if (method !== 'GET') return false;
  const path = (url.split('?')[0] ?? '').trim();
  const prefix = '/api/trpc/';
  if (!path.startsWith(prefix)) return false;
  return path
    .slice(prefix.length)
    .split(',')
    .some((name) => name === 'friends.search');
}
