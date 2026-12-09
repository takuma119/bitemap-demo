/**
 * LINE & Google OAuth sign-in and account linking (`rules.md` §1, D13).
 *
 * The HTTP flow is a two-step redirect dance:
 * start → provider → callback. The `state` value and the PKCE verifier travel
 * in a signed, single-use `bm_oauth` cookie, never in the URL alone. The
 * callback exchanges the code for an ID token, verifies it against the
 * provider's keys and then signs in (or links) the matching identity.
 */
import type { Clock, OAuthProvider } from '@bitemap/shared';
import type { FastifyInstance } from 'fastify';
import type { JWTVerifyGetKey } from 'jose';

import type { DbHandle } from '../db';
import type { AppKeys } from '../secrets';
import type { SessionStore } from './session';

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

/** Seals the state payload into the cookie value (signed, tamper-evident). */
export function sealOAuthState(_payload: OAuthStatePayload, _key: Buffer): string {
  void _payload;
  void _key;
  throw new Error('NOT_IMPLEMENTED');
}

/** Opens a sealed cookie value; `null` for anything invalid or expired. */
export function openOAuthState(
  _raw: string,
  _key: Buffer,
  _nowMs: number,
): OAuthStatePayload | null {
  void _raw;
  void _key;
  void _nowMs;
  throw new Error('NOT_IMPLEMENTED');
}

/** `base64url(sha256(codeVerifier))`, the RFC 7636 S256 challenge. */
export function pkceChallenge(_codeVerifier: string): string {
  void _codeVerifier;
  throw new Error('NOT_IMPLEMENTED');
}

/** Builds the provider client; the defaults call the real OAuth endpoints. */
export function createOAuthClient(_opts: {
  line: OAuthProviderCredentials | null;
  google: OAuthProviderCredentials | null;
  clock?: Clock;
  fetchImpl?: typeof fetch;
  lineJwks?: JWTVerifyGetKey;
  googleJwks?: JWTVerifyGetKey;
}): OAuthClient {
  void _opts;
  throw new Error('NOT_IMPLEMENTED');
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

/** Registers `/api/auth/:provider/start` and `/api/auth/:provider/callback`. */
export function registerOAuthRoutes(_app: FastifyInstance, _deps: OAuthRouteDeps): void {
  void _app;
  void _deps;
  throw new Error('NOT_IMPLEMENTED');
}
