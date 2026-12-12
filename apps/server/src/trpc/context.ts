// Loads @fastify/cookie's FastifyReply augmentation for every consumer of the router types.
import type {} from '@fastify/cookie';
import type { Clock } from '@bitemap/shared';
import type { CreateFastifyContextOptions } from '@trpc/server/adapters/fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { GUEST_COOKIE, resolveGuest } from '../auth/guest';
import type { FirebaseAuthConfig } from '../auth/firebase';
import type { OAuthConfig } from '../auth/oauth';
import {
  readCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
  type SessionStore,
} from '../auth/session';
import type { SmsAdapter } from '../auth/sms';
import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';
import type { MockDriver } from '../mock/driver';
import type { PushTransport } from '../notifications/notify';
import type { PresenceStore } from '../presence/store';
import type { MediaStore } from '../photos/media-store';
import type { EventHub } from '../realtime/hub';
import type { RouteCache } from '../routing/cache';
import type { RoutingProvider } from '../routing/provider';
import type { AppKeys } from '../secrets';
import type { FriendSearchLimiter } from '../social/friend-search-limiter';
import type { VisitService } from '../visits/service';
import type { NavRateLimiter } from './routers/nav';

/** Per-request context shared by every procedure. */
export interface Context {
  /** The signed-in user, or `null` for an anonymous request. */
  userId: string | null;
  /** The current session row id, or `null` for anonymous/guest requests. */
  sessionId?: string | null;
  /** The meal guest carried by the guest cookie, or `null`. */
  guest: { guestId: string; mealId: string } | null;
  /** The caller's address, used for the OTP IP rate limit. */
  ip: string;
  req: FastifyRequest;
  res: FastifyReply;
  hub: EventHub;
  h: DbHandle;
  presence: PresenceStore;
  /** Friend-search rate limiter; absent only in hand-built test contexts. */
  friendSearch?: FriendSearchLimiter;
  clock: Clock;
  /** Social HMAC keys, derived once per app; absent only in hand-built test contexts. */
  keys?: AppKeys;
  /** The global mock-world switch (`MOCK_WORLD`); `undefined` counts as on. */
  mockWorld?: boolean;
  /** Configured mock driver mode (`off` | `manual` | `auto`). */
  mockDriverMode?: 'off' | 'manual' | 'auto';
  /** Stage-demo scenario switch (`DEMO_SCENARIO`); absent counts as off. */
  demoScenario?: boolean;
  /** In-process mock driver instance, or `null` when mode is `off`. */
  mockDriver?: MockDriver | null;
  /** Web Push transport; `null` when push is unconfigured. */
  push?: PushTransport | null;
  /** VAPID public key for `notifications.pushConfig`, or `null` when unset. */
  vapidPublicKey?: string | null;
  /** The generic job runner (meal deadlines, window close, invite expiry). */
  jobs?: JobRunner;
  /** Visits/stamps service; absent only in hand-built test contexts. */
  visits?: VisitService;
  /** Photo media store; absent only in hand-built test contexts. */
  media?: MediaStore;
  /** Walking-route provider; absent only in hand-built test contexts. */
  routing?: RoutingProvider;
  /** Walking-route TTL cache; absent only in hand-built test contexts. */
  routeCache?: RouteCache;
  /** Per-user `nav.route` rate limiter; absent only in hand-built test contexts. */
  navRateLimiter?: NavRateLimiter;
  /** Auth wiring; absent only in hand-built test contexts. */
  sms?: SmsAdapter;
  sessions?: SessionStore;
  otpPepper?: string;
  otpFixedCode?: string | null;
  /** Firebase Phone Auth wiring, or `null` when only the OTP provider is on. */
  firebase?: FirebaseAuthConfig | null;
  /** OAuth login/linking wiring, or `null` when neither provider is configured. */
  oauth?: OAuthConfig | null;
  cookieSecure?: boolean;
  nodeEnv?: 'development' | 'test' | 'production';
}

export interface CreateContextDeps {
  sessionStore: SessionStore;
  hub: EventHub;
  h: DbHandle;
  presence: PresenceStore;
  friendSearch?: FriendSearchLimiter;
  clock: Clock;
  /** The app's derived social keys. */
  keys?: AppKeys;
  /** `MOCK_WORLD`; absent means on. */
  mockWorld?: boolean;
  mockDriverMode?: 'off' | 'manual' | 'auto';
  mockDriver?: MockDriver | null;
  /** Stage-demo scenario switch (`DEMO_SCENARIO`); absent counts as off. */
  demoScenario?: boolean;
  push?: PushTransport | null;
  vapidPublicKey?: string | null;
  jobs?: JobRunner;
  visits?: VisitService;
  media?: MediaStore;
  routing?: RoutingProvider;
  routeCache?: RouteCache;
  navRateLimiter?: NavRateLimiter;
  sms: SmsAdapter;
  otpPepper: string;
  otpFixedCode: string | null;
  firebase?: FirebaseAuthConfig | null;
  oauth?: OAuthConfig | null;
  cookieSecure: boolean;
  nodeEnv?: 'development' | 'test' | 'production';
}

/** Builds the Fastify adapter's `createContext` for a session store and hub. */
export function createContextFactory(deps: CreateContextDeps) {
  return ({ req, res }: CreateFastifyContextOptions): Context => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    const session = token ? deps.sessionStore.lookup(token) : null;
    if (token !== undefined && session?.refreshed === true) {
      res.setCookie(SESSION_COOKIE, token, sessionCookieOptions(deps.cookieSecure));
    }

    const guestToken = readCookie(req.headers.cookie, GUEST_COOKIE);
    const guest =
      guestToken === undefined ? null : resolveGuest(deps.h, guestToken, deps.clock.now());

    return {
      userId: session?.userId ?? null,
      sessionId: session?.sessionId ?? null,
      guest,
      ip: req.ip,
      req,
      res,
      hub: deps.hub,
      h: deps.h,
      presence: deps.presence,
      friendSearch: deps.friendSearch,
      clock: deps.clock,
      keys: deps.keys,
      mockWorld: deps.mockWorld,
      mockDriverMode: deps.mockDriverMode,
      mockDriver: deps.mockDriver,
      demoScenario: deps.demoScenario ?? false,
      push: deps.push,
      vapidPublicKey: deps.vapidPublicKey,
      jobs: deps.jobs,
      visits: deps.visits,
      media: deps.media,
      routing: deps.routing,
      routeCache: deps.routeCache,
      navRateLimiter: deps.navRateLimiter,
      sms: deps.sms,
      sessions: deps.sessionStore,
      otpPepper: deps.otpPepper,
      otpFixedCode: deps.otpFixedCode,
      firebase: deps.firebase ?? null,
      oauth: deps.oauth ?? null,
      cookieSecure: deps.cookieSecure,
      nodeEnv: deps.nodeEnv,
    };
  };
}
