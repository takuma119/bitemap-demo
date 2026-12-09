/**
 * LINE & Google OAuth sign-in and account linking (`rules.md` §1, D13).
 *
 * The HTTP flow is a two-step redirect dance:
 * start → provider → callback. The `state` value and the PKCE verifier travel
 * in a signed, single-use `bm_oauth` cookie, never in the URL alone. The
 * callback exchanges the code for an ID token, verifies it against the
 * provider's keys and then signs in (or links) the matching identity.
 */
import {
  OAUTH_PROVIDERS,
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_MS,
  type Clock,
  type OAuthProvider,
} from '@bitemap/shared';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';

import type { DbHandle } from '../db';
import type { AppKeys } from '../secrets';
import { readCookie, SESSION_COOKIE, sessionCookieOptions, type SessionStore } from './session';

const LINE_AUTHORIZE_URL = 'https://access.line.me/oauth2/v2.1/authorize';
const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const LINE_TOKEN_URL = 'https://api.line.me/oauth2/v2.1/token';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const LINE_JWKS_URL = 'https://api.line.me/oauth2/v2.1/certs';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'] as const;
const LINE_ISSUER = 'https://access.line.me';
/** Hard cap on the provider token request; never wait forever for LINE/Google. */
const TOKEN_REQUEST_TIMEOUT_MS = 8_000;
/** Opaque random values (state, PKCE verifier, nonce) are 32 bytes of entropy. */
const RANDOM_BYTES = 32;
const SUBJECT_MAX_CHARS = 255;

/** Client credentials for one OAuth provider. */
export interface OAuthProviderCredentials {
  clientId: string;
  clientSecret: string;
}

/** Parameters the `start` route hands to `buildAuthorizeUrl`. */
export interface OAuthAuthorizeParams {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
}

/** Parameters the `callback` route hands to `exchangeCode`. */
export interface OAuthExchangeParams {
  code: string;
  redirectUri: string;
  codeVerifier: string;
  expectedNonce: string;
}

/** The provider-facing half of the OAuth flow, swapped for a fake in tests. */
export interface OAuthClient {
  buildAuthorizeUrl(provider: OAuthProvider, params: OAuthAuthorizeParams): string;
  exchangeCode(provider: OAuthProvider, params: OAuthExchangeParams): Promise<{ subject: string }>;
}

/** Everything the OAuth routes need; `null` provider credentials disable it. */
export interface OAuthConfig {
  /** Base origin for callback URLs, e.g. `https://bitemap.balford.app` (no trailing slash). */
  publicOrigin: string;
  line: OAuthProviderCredentials | null;
  google: OAuthProviderCredentials | null;
  client: OAuthClient;
}

/** What the sealed `bm_oauth` cookie carries between `start` and `callback`. */
export interface OAuthStatePayload {
  v: 1;
  provider: OAuthProvider;
  mode: 'login' | 'link';
  state: string;
  codeVerifier: string;
  nonce: string;
  userId: string | null;
  exp: number;
}

/** Constant-time string comparison; a length difference already answers no. */
function constantTimeEquals(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** True for one of the providers this build supports (`OAUTH_PROVIDERS`). */
function parseProvider(value: unknown): OAuthProvider | null {
  if (typeof value !== 'string') return null;
  if (!(OAUTH_PROVIDERS as readonly string[]).includes(value)) return null;
  return value as OAuthProvider;
}

/** Shape check for a decoded state payload; anything off returns `null`. */
function validStatePayload(value: unknown, nowMs: number): value is OAuthStatePayload {
  if (typeof value !== 'object' || value === null) return false;
  const payload = value as Record<string, unknown>;

  if (payload.v !== 1) return false;
  if (parseProvider(payload.provider) === null) return false;
  if (payload.mode !== 'login' && payload.mode !== 'link') return false;
  for (const key of ['state', 'codeVerifier', 'nonce'] as const) {
    const field = payload[key];
    if (typeof field !== 'string' || field.length === 0) return false;
  }
  if (payload.userId === null) {
    if (payload.mode !== 'login') return false;
  } else if (typeof payload.userId !== 'string' || payload.userId.length === 0) {
    return false;
  } else if (payload.mode !== 'link') {
    return false;
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
  return nowMs < payload.exp;
}

/** Seals the state payload into the cookie value (signed, tamper-evident). */
export function sealOAuthState(payload: OAuthStatePayload, key: Buffer): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', key).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

/** Opens a sealed cookie value; `null` for anything invalid or expired. */
export function openOAuthState(raw: string, key: Buffer, nowMs: number): OAuthStatePayload | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const encoded = parts[0] ?? '';
  const signature = parts[1] ?? '';
  if (encoded.length === 0 || signature.length === 0) return null;

  const expected = createHmac('sha256', key).update(encoded).digest('base64url');
  if (!constantTimeEquals(signature, expected)) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!validStatePayload(decoded, nowMs)) return null;
  return decoded;
}

/** `base64url(sha256(codeVerifier))`, the RFC 7636 S256 challenge. */
export function pkceChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

/** Picks the configured credentials for a provider, or `null`. */
function credentialsFor(
  creds: { line: OAuthProviderCredentials | null; google: OAuthProviderCredentials | null },
  provider: OAuthProvider,
): OAuthProviderCredentials | null {
  return provider === 'line' ? creds.line : creds.google;
}

/** A non-empty string subject inside the provider's limit. */
function readSubject(payload: JWTPayload): string {
  const sub = payload.sub;
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > SUBJECT_MAX_CHARS) {
    throw new Error('OAuth ID token has no usable subject');
  }
  return sub;
}

/** The ID token is only accepted when it echoes the nonce we sent. */
function assertNonce(payload: JWTPayload, expectedNonce: string): void {
  const nonce = payload.nonce;
  if (typeof nonce !== 'string' || !constantTimeEquals(nonce, expectedNonce)) {
    throw new Error('OAuth ID token nonce mismatch');
  }
}

/** Builds the provider client; the defaults call the real OAuth endpoints. */
export function createOAuthClient(opts: {
  line: OAuthProviderCredentials | null;
  google: OAuthProviderCredentials | null;
  clock?: Clock;
  fetchImpl?: typeof fetch;
  lineJwks?: JWTVerifyGetKey;
  googleJwks?: JWTVerifyGetKey;
}): OAuthClient {
  const creds = { line: opts.line, google: opts.google };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const currentDate = (): Date | undefined =>
    opts.clock === undefined ? undefined : new Date(opts.clock.now());
  const googleJwks =
    opts.googleJwks ??
    createRemoteJWKSet(new URL(GOOGLE_JWKS_URL), { timeoutDuration: TOKEN_REQUEST_TIMEOUT_MS });
  const lineJwks =
    opts.lineJwks ??
    createRemoteJWKSet(new URL(LINE_JWKS_URL), { timeoutDuration: TOKEN_REQUEST_TIMEOUT_MS });

  /** Google signs with RS256 against its published keys. */
  async function verifyGoogle(
    idToken: string,
    config: OAuthProviderCredentials,
  ): Promise<JWTPayload> {
    const header = decodeProtectedHeader(idToken);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid === '') {
      throw new Error('OAuth ID token header is not acceptable');
    }
    const { payload } = await jwtVerify(idToken, googleJwks, {
      algorithms: ['RS256'],
      issuer: [...GOOGLE_ISSUERS],
      audience: config.clientId,
      currentDate: currentDate(),
    });
    return payload;
  }

  /**
   * LINE signs either HS256 with the channel secret or ES256/RS256 with its
   * published keys; any other algorithm (including `none`) is refused.
   */
  async function verifyLine(
    idToken: string,
    config: OAuthProviderCredentials,
  ): Promise<JWTPayload> {
    const header = decodeProtectedHeader(idToken);
    const verifyOptions = {
      issuer: LINE_ISSUER,
      audience: config.clientId,
      currentDate: currentDate(),
    };
    if (header.alg === 'HS256') {
      const { payload } = await jwtVerify(idToken, new TextEncoder().encode(config.clientSecret), {
        ...verifyOptions,
        algorithms: ['HS256'],
      });
      return payload;
    }
    if (header.alg === 'ES256' || header.alg === 'RS256') {
      const { payload } = await jwtVerify(idToken, lineJwks, {
        ...verifyOptions,
        algorithms: ['ES256', 'RS256'],
      });
      return payload;
    }
    throw new Error('OAuth ID token algorithm is not acceptable');
  }

  return {
    buildAuthorizeUrl(provider, params) {
      const config = credentialsFor(creds, provider);
      if (config === null) throw new Error(`OAuth provider ${provider} is not configured`);
      const url = new URL(provider === 'line' ? LINE_AUTHORIZE_URL : GOOGLE_AUTHORIZE_URL);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', params.redirectUri);
      url.searchParams.set('state', params.state);
      url.searchParams.set('scope', 'openid profile');
      url.searchParams.set('nonce', params.nonce);
      url.searchParams.set('code_challenge', params.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      if (provider === 'google') url.searchParams.set('prompt', 'select_account');
      return url.toString();
    },

    async exchangeCode(provider, params) {
      const config = credentialsFor(creds, provider);
      if (config === null) throw new Error(`OAuth provider ${provider} is not configured`);

      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code_verifier: params.codeVerifier,
      });
      const response = await fetchImpl(provider === 'line' ? LINE_TOKEN_URL : GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
      });
      if (response.status !== 200) {
        throw new Error('OAuth token request was rejected');
      }
      const parsed: unknown = await response.json();
      const idToken =
        typeof parsed === 'object' && parsed !== null
          ? (parsed as { id_token?: unknown }).id_token
          : undefined;
      if (typeof idToken !== 'string' || idToken.length === 0) {
        throw new Error('OAuth token response carried no id_token');
      }

      const payload =
        provider === 'line'
          ? await verifyLine(idToken, config)
          : await verifyGoogle(idToken, config);
      const subject = readSubject(payload);
      assertNonce(payload, params.expectedNonce);
      return { subject };
    },
  };
}

/** Everything the HTTP routes need. Wired from `app.ts` by the implementer. */
export interface OAuthRouteDeps {
  h: DbHandle;
  clock: Clock;
  sessions: SessionStore;
  keys: AppKeys;
  oauth: OAuthConfig;
  cookieSecure: boolean;
}

/** Cookie attributes for the short-lived, single-use `bm_oauth` state cookie. */
function oauthCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/api/auth',
    maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1_000),
  };
}

/** The signed-in user of this request, or `null` (no session / dead session). */
function sessionUserId(req: FastifyRequest, sessions: SessionStore): string | null {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  return token === undefined ? null : (sessions.lookup(token)?.userId ?? null);
}

/** True when the account exists and may still sign in (§1). */
function isActiveUser(h: DbHandle, userId: string): boolean {
  const row = h.sqlite.prepare('SELECT status, deleted_at FROM users WHERE id = ?').get(userId) as
    { status: string; deleted_at: number | null } | undefined;
  return row !== undefined && row.status === 'active' && row.deleted_at === null;
}

/** Fixed, relative destinations only: an OAuth callback never redirects off-site. */
function failurePath(mode: 'login' | 'link', code: string): string {
  return mode === 'link'
    ? `/settings?oauthError=${encodeURIComponent(code)}`
    : `/onboard-phone?oauthError=${encodeURIComponent(code)}`;
}

/** Registers `/api/auth/:provider/start` and `/api/auth/:provider/callback`. */
export function registerOAuthRoutes(app: FastifyInstance, deps: OAuthRouteDeps): void {
  const { h, clock, sessions, keys, oauth, cookieSecure } = deps;
  const secure = cookieSecure;

  /** Callback URL registered at the provider; always derived from our origin. */
  function redirectUriFor(provider: OAuthProvider): string {
    return `${oauth.publicOrigin}/api/auth/${provider}/callback`;
  }

  function clearStateCookie(reply: FastifyReply): void {
    reply.setCookie(OAUTH_STATE_COOKIE, '', { ...oauthCookieOptions(secure), maxAge: 0 });
  }

  /** 404 body for an unknown provider (NOT_FOUND) or an unconfigured one. */
  function rejectProvider(reply: FastifyReply, provider: OAuthProvider | null): void {
    if (provider === null) {
      void reply.code(404).send({ error: 'NOT_FOUND' });
      return;
    }
    void reply.code(404).send({ error: 'PROVIDER_DISABLED' });
  }

  app.get<{ Params: { provider: string } }>(
    '/api/auth/:provider/start',
    { logLevel: 'warn' },
    async (req, reply) => {
      const provider = parseProvider(req.params.provider);
      if (provider === null || credentialsFor(oauth, provider) === null) {
        rejectProvider(reply, provider);
        return reply;
      }

      const mode = readQueryString(req, 'mode') ?? 'login';
      if (mode !== 'login' && mode !== 'link') {
        return reply
          .code(400)
          .send({ statusCode: 400, error: 'Bad Request', message: 'Invalid OAuth mode' });
      }

      // `returnTo` and `next` are deliberately ignored: a callback never
      // redirects to a caller-supplied destination.
      let userId: string | null = null;
      if (mode === 'link') {
        const current = sessionUserId(req, sessions);
        if (current === null || !isActiveUser(h, current)) {
          return reply
            .code(401)
            .send({ statusCode: 401, error: 'Unauthorized', message: 'Authentication required' });
        }
        userId = current;
      }

      const state = randomBytes(RANDOM_BYTES).toString('base64url');
      const codeVerifier = randomBytes(RANDOM_BYTES).toString('base64url');
      const nonce = randomBytes(RANDOM_BYTES).toString('base64url');
      const payload: OAuthStatePayload = {
        v: 1,
        provider,
        mode,
        state,
        codeVerifier,
        nonce,
        userId,
        exp: clock.now() + OAUTH_STATE_TTL_MS,
      };

      reply.setCookie(
        OAUTH_STATE_COOKIE,
        sealOAuthState(payload, keys.oauthState),
        oauthCookieOptions(secure),
      );
      const authorizeUrl = oauth.client.buildAuthorizeUrl(provider, {
        redirectUri: redirectUriFor(provider),
        state,
        codeChallenge: pkceChallenge(codeVerifier),
        nonce,
      });
      return reply.redirect(authorizeUrl, 302);
    },
  );

  app.get<{ Params: { provider: string } }>(
    '/api/auth/:provider/callback',
    { logLevel: 'warn' },
    async (req, reply) => {
      const provider = parseProvider(req.params.provider);
      if (provider === null || credentialsFor(oauth, provider) === null) {
        rejectProvider(reply, provider);
        return reply;
      }

      const rawCookie = readCookie(req.headers.cookie, OAUTH_STATE_COOKIE);
      const payload =
        rawCookie === undefined ? null : openOAuthState(rawCookie, keys.oauthState, clock.now());
      const stateParam = readQueryString(req, 'state') ?? '';
      if (
        payload === null ||
        payload.provider !== provider ||
        !constantTimeEquals(stateParam, payload.state)
      ) {
        clearStateCookie(reply);
        return reply.redirect(failurePath('login', 'invalid_state'), 302);
      }

      const mode = payload.mode;
      const fail = (code: string) => {
        clearStateCookie(reply);
        return reply.redirect(failurePath(mode, code), 302);
      };

      // The user said no (or the provider refused); nothing to exchange.
      if (readQueryString(req, 'error') !== undefined) return fail('cancelled');

      // A link callback must be completed by the same session that started it.
      if (mode === 'link' && sessionUserId(req, sessions) !== payload.userId) {
        return fail('session_mismatch');
      }

      const code = readQueryString(req, 'code');
      if (code === undefined || code.length === 0) return fail('exchange_failed');

      let subject: string;
      try {
        const result = await oauth.client.exchangeCode(provider, {
          code,
          redirectUri: redirectUriFor(provider),
          codeVerifier: payload.codeVerifier,
          expectedNonce: payload.nonce,
        });
        subject = result.subject;
      } catch {
        // Never log or surface the provider's error: it can carry the code.
        return fail('exchange_failed');
      }

      const identity = h.sqlite
        .prepare('SELECT user_id AS userId FROM identities WHERE provider = ? AND subject = ?')
        .get(provider, subject) as { userId: string } | undefined;

      if (mode === 'link') {
        const userId = payload.userId;
        if (userId === null) return fail('session_mismatch');
        if (identity !== undefined && identity.userId !== userId) return fail('already_linked');
        if (identity === undefined) {
          try {
            const now = clock.now();
            h.sqlite
              .prepare(
                `INSERT INTO identities (user_id, provider, subject, linked_at, created_at)
                 VALUES (?, ?, ?, ?, ?)`,
              )
              .run(userId, provider, subject, now, now);
          } catch {
            // A concurrent link won the unique index: nothing changed for us.
            return fail('already_linked');
          }
        }
        clearStateCookie(reply);
        return reply.redirect(`/settings?oauthLinked=${provider}`, 302);
      }

      if (identity === undefined) return fail('not_linked');
      if (!isActiveUser(h, identity.userId)) return fail('account_disabled');

      const onboarded = h.sqlite
        .prepare('SELECT onboarding_done_at AS onboardingDoneAt FROM profiles WHERE user_id = ?')
        .get(identity.userId) as { onboardingDoneAt: number | null } | undefined;

      // Rotate: a session planted before the login must not survive it.
      const previous = readCookie(req.headers.cookie, SESSION_COOKIE);
      if (previous !== undefined) sessions.delete(previous);
      const token = sessions.create(identity.userId, {
        userAgent: req.headers['user-agent'] ?? null,
      });
      reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(secure));
      clearStateCookie(reply);
      return reply.redirect(
        onboarded === undefined || onboarded.onboardingDoneAt === null ? '/onboard-creature' : '/',
        302,
      );
    },
  );
}

/** Reads one repeated query parameter as a string, or `undefined`. */
function readQueryString(req: FastifyRequest, name: string): string | undefined {
  const query = req.query;
  if (typeof query !== 'object' || query === null) return undefined;
  const value = (query as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : undefined;
}
