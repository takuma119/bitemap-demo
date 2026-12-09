/**
 * Frozen HTTP acceptance tests for the LINE & Google OAuth flow (`rules.md`
 * §1, D13): start/callback redirects, state-cookie checks, login, account
 * linking and `me.unlinkProvider`. The provider client is a fake injected
 * through `buildApp`, so no request leaves the process.
 */
import { OAUTH_STATE_COOKIE, OAUTH_STATE_TTL_MS } from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SEC_HOST,
  closeSecurityRigs,
  createUser,
  makeSecurityRig,
  trpcMutate,
  trpcQuery,
  type SecurityRig,
} from '../security/security-rig.fixture';
import { SESSION_COOKIE } from './session';
import type { OAuthClient, OAuthConfig } from './oauth';

const PUBLIC_ORIGIN = 'https://bitemap.balford.app';
const PROVIDERS = ['line', 'google'] as const;
type Provider = (typeof PROVIDERS)[number];

interface ClientState {
  subject: string;
  fail: boolean;
}

function fakeClient(state: ClientState): OAuthClient {
  return {
    buildAuthorizeUrl(provider, params) {
      const base =
        provider === 'line'
          ? 'https://access.line.me/oauth2/v2.1/authorize'
          : 'https://accounts.google.com/o/oauth2/v2/auth';
      const url = new URL(base);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', provider === 'line' ? 'line-id' : 'google-id');
      url.searchParams.set('redirect_uri', params.redirectUri);
      url.searchParams.set('state', params.state);
      url.searchParams.set('nonce', params.nonce);
      url.searchParams.set('code_challenge', params.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      url.searchParams.set('scope', 'openid profile');
      return url.toString();
    },
    exchangeCode() {
      if (state.fail) return Promise.reject(new Error('exchange failed'));
      return Promise.resolve({ subject: state.subject });
    },
  };
}

interface OAuthRigOptions {
  line?: boolean;
  google?: boolean;
  cookieSecure?: boolean;
}

function makeOAuthRig(state: ClientState, opts: OAuthRigOptions = {}): SecurityRig {
  const oauth: OAuthConfig = {
    publicOrigin: PUBLIC_ORIGIN,
    line: opts.line === false ? null : { clientId: 'line-id', clientSecret: 'line-secret' },
    google: opts.google === false ? null : { clientId: 'google-id', clientSecret: 'google-secret' },
    client: fakeClient(state),
  };
  return makeSecurityRig({ oauth, cookieSecure: opts.cookieSecure ?? false });
}

function setCookies(response: LightMyRequestResponse): string[] {
  const raw = response.headers['set-cookie'];
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function cookieNamed(response: LightMyRequestResponse, name: string): string | undefined {
  return setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));
}

function cookiePair(cookie: string): string {
  return cookie.split(';')[0] ?? '';
}

function resultData<T>(response: LightMyRequestResponse): T {
  return response.json<{ result: { data: T } }>().result.data;
}

function locationOf(response: LightMyRequestResponse): string {
  const location = response.headers.location;
  if (typeof location !== 'string') throw new Error('response has no Location header');
  return location;
}

async function injectGet(
  app: FastifyInstance,
  url: string,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { host: SEC_HOST };
  if (cookie !== undefined) headers.cookie = cookie;
  return app.inject({ method: 'GET', url, headers });
}

interface Started {
  oauthCookie: string;
  state: string;
  response: LightMyRequestResponse;
}

async function start(
  rig: SecurityRig,
  provider: Provider,
  mode: string,
  opts: { cookie?: string; extra?: string } = {},
): Promise<LightMyRequestResponse> {
  const extra = opts.extra === undefined ? '' : `&${opts.extra}`;
  return injectGet(rig.app, `/api/auth/${provider}/start?mode=${mode}${extra}`, opts.cookie);
}

async function begin(
  rig: SecurityRig,
  provider: Provider,
  mode: 'login' | 'link',
  opts: { cookie?: string; extra?: string } = {},
): Promise<Started> {
  const response = await start(rig, provider, mode, opts);
  expect(response.statusCode, 'start should redirect').toBe(302);
  const oauthCookie = cookieNamed(response, OAUTH_STATE_COOKIE);
  if (oauthCookie === undefined) throw new Error('start set no bm_oauth cookie');
  const state = new URL(locationOf(response)).searchParams.get('state');
  if (state === null) throw new Error('authorize URL has no state');
  return { oauthCookie: cookiePair(oauthCookie), state, response };
}

function callback(
  rig: SecurityRig,
  provider: string,
  query: string,
  opts: { cookie?: string } = {},
): Promise<LightMyRequestResponse> {
  return injectGet(rig.app, `/api/auth/${provider}/callback?${query}`, opts.cookie);
}

function callbackQuery(started: Started, code = 'the-code'): string {
  return `code=${code}&state=${encodeURIComponent(started.state)}`;
}

function expectRedirect(response: LightMyRequestResponse, location: string): void {
  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe(location);
}

function expectOAuthCookieCleared(response: LightMyRequestResponse): void {
  const cleared = cookieNamed(response, OAUTH_STATE_COOKIE);
  expect(cleared, 'callback must clear bm_oauth').toBeDefined();
  expect(cleared).toMatch(/Max-Age=0/i);
}

function sessionCookie(response: LightMyRequestResponse): string | undefined {
  return cookieNamed(response, SESSION_COOKIE);
}

function sessionToken(response: LightMyRequestResponse): string {
  const cookie = sessionCookie(response);
  if (cookie === undefined) throw new Error('response set no session cookie');
  const match = new RegExp(`^${SESSION_COOKIE}=([^;]+)`).exec(cookie);
  if (match?.[1] === undefined) throw new Error('malformed session cookie');
  return decodeURIComponent(match[1]);
}

function tokenFromCookie(cookie: string): string {
  return cookie.slice(`${SESSION_COOKIE}=`.length);
}

function usersCount(rig: SecurityRig): number {
  const row = rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  return row.n;
}

function insertIdentity(
  rig: SecurityRig,
  userId: string,
  provider: Provider,
  subject: string,
): void {
  const now = rig.clock.now();
  rig.h.sqlite
    .prepare(
      `INSERT INTO identities (user_id, provider, subject, linked_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(userId, provider, subject, now, now);
}

function identityOwner(rig: SecurityRig, provider: Provider, subject: string): string | undefined {
  const row = rig.h.sqlite
    .prepare('SELECT user_id AS userId FROM identities WHERE provider = ? AND subject = ?')
    .get(provider, subject) as { userId: string } | undefined;
  return row?.userId;
}

function linkedProvidersOf(rig: SecurityRig, cookie: string): Promise<LightMyRequestResponse> {
  return trpcQuery(rig.app, 'me.get', undefined, { cookie });
}

describe('auth.config OAuth flags', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('reports lineEnabled and googleEnabled for all four combinations', async () => {
    const combinations = [
      { line: false, google: false },
      { line: true, google: false },
      { line: false, google: true },
      { line: true, google: true },
    ] as const;

    for (const combo of combinations) {
      const rig = makeOAuthRig({ subject: 'x', fail: false }, combo);
      const response = await trpcQuery(rig.app, 'auth.config');
      expect(response.statusCode).toBe(200);
      expect(resultData(response)).toMatchObject({
        phoneAuthProvider: 'otp',
        lineEnabled: combo.line,
        googleEnabled: combo.google,
      });
    }
  });
});

describe('disabled and unknown providers', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('answers 404 when the provider has no credentials', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false }, { line: false, google: false });

    for (const url of [
      '/api/auth/line/start?mode=login',
      '/api/auth/line/callback?code=the-code&state=whatever',
      '/api/auth/google/start?mode=login',
      '/api/auth/google/callback?code=the-code&state=whatever',
    ]) {
      const response = await injectGet(rig.app, url);
      expect(response.statusCode, url).toBe(404);
    }
  });

  it('answers 404 for a provider that does not exist', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false });

    for (const url of [
      '/api/auth/github/start?mode=login',
      '/api/auth/github/callback?code=the-code&state=whatever',
    ]) {
      const response = await injectGet(rig.app, url);
      expect(response.statusCode, url).toBe(404);
    }
  });
});

describe('start validation', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('redirects to the provider with PKCE parameters and a sealed cookie', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false });

    const response = await start(rig, 'line', 'login');

    expect(response.statusCode).toBe(302);
    const url = new URL(locationOf(response));
    expect(url.origin).toBe('https://access.line.me');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('line-id');
    expect(url.searchParams.get('redirect_uri')).toBe(`${PUBLIC_ORIGIN}/api/auth/line/callback`);
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.searchParams.get('nonce')).toBeTruthy();
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    const cookie = cookieNamed(response, OAUTH_STATE_COOKIE) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth(;|$)/i);
    expect(cookie).toMatch(new RegExp(`Max-Age=${String(OAUTH_STATE_TTL_MS / 1_000)}`));
    expect(cookie).not.toMatch(/;\s*Secure/i);
  });

  it('marks the state cookie Secure when the app does', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false }, { cookieSecure: true });

    const response = await start(rig, 'line', 'login');

    const cookie = cookieNamed(response, OAUTH_STATE_COOKIE) ?? '';
    expect(cookie).toMatch(/;\s*Secure/i);
  });

  it('rejects an unknown mode with 400', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false });

    const response = await start(rig, 'line', 'invalid');

    expect(response.statusCode).toBe(400);
  });

  it('requires a session for link mode', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false });

    const response = await start(rig, 'line', 'link');

    expect(response.statusCode).toBe(401);
  });

  it('rejects link mode for a banned or deleted session', async () => {
    const rig = makeOAuthRig({ subject: 'x', fail: false });
    const banned = createUser(rig, { status: 'banned' });
    const deleted = createUser(rig);
    rig.h.sqlite
      .prepare('UPDATE users SET status = ?, deleted_at = ? WHERE id = ?')
      .run('deleted', rig.clock.now(), deleted.userId);

    expect((await start(rig, 'line', 'link', { cookie: banned.cookie })).statusCode).toBe(401);
    expect((await start(rig, 'line', 'link', { cookie: deleted.cookie })).statusCode).toBe(401);
  });

  it('never redirects to an attacker-controlled returnTo', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');

    const started = await begin(rig, 'line', 'login', {
      extra: 'returnTo=https://evil.example',
    });
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expect(response.statusCode).toBe(302);
    const location = locationOf(response);
    expect(location).not.toContain('evil.example');
    expect(location.startsWith('/')).toBe(true);
  });
});

for (const provider of PROVIDERS) {
  describe(`callback security checks (${provider})`, () => {
    afterEach(async () => {
      await closeSecurityRigs();
    });

    it('rejects a missing state cookie', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });

      const response = await callback(rig, provider, 'code=the-code&state=whatever');

      expectRedirect(response, '/onboard-phone?oauthError=invalid_state');
      expectOAuthCookieCleared(response);
      expect(sessionCookie(response)).toBeUndefined();
    });

    it('rejects a tampered state cookie', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });
      const started = await begin(rig, provider, 'login');
      const last = started.oauthCookie.slice(-1);
      const tampered = `${started.oauthCookie.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;

      const response = await callback(rig, provider, callbackQuery(started), {
        cookie: tampered,
      });

      expectRedirect(response, '/onboard-phone?oauthError=invalid_state');
      expectOAuthCookieCleared(response);
    });

    it('rejects an expired state cookie', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });
      const started = await begin(rig, provider, 'login');
      rig.clock.advance(OAUTH_STATE_TTL_MS);

      const response = await callback(rig, provider, callbackQuery(started), {
        cookie: started.oauthCookie,
      });

      expectRedirect(response, '/onboard-phone?oauthError=invalid_state');
      expectOAuthCookieCleared(response);
    });

    it('rejects a state mismatch', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });
      const started = await begin(rig, provider, 'login');

      const response = await callback(rig, provider, `code=the-code&state=wrong`, {
        cookie: started.oauthCookie,
      });

      expectRedirect(response, '/onboard-phone?oauthError=invalid_state');
      expectOAuthCookieCleared(response);
    });

    it('rejects a provider mismatch', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });
      const other: Provider = provider === 'line' ? 'google' : 'line';
      const started = await begin(rig, provider, 'login');

      const response = await callback(rig, other, callbackQuery(started), {
        cookie: started.oauthCookie,
      });

      expectRedirect(response, '/onboard-phone?oauthError=invalid_state');
      expectOAuthCookieCleared(response);
    });

    it('maps a provider error report to cancelled', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: false });
      const started = await begin(rig, provider, 'login');

      const response = await callback(
        rig,
        provider,
        `error=access_denied&state=${encodeURIComponent(started.state)}`,
        { cookie: started.oauthCookie },
      );

      expectRedirect(response, '/onboard-phone?oauthError=cancelled');
      expectOAuthCookieCleared(response);
      expect(sessionCookie(response)).toBeUndefined();
    });

    it('maps an exchange failure to exchange_failed', async () => {
      const rig = makeOAuthRig({ subject: 'x', fail: true });
      const started = await begin(rig, provider, 'login');

      const response = await callback(rig, provider, callbackQuery(started), {
        cookie: started.oauthCookie,
      });

      expectRedirect(response, '/onboard-phone?oauthError=exchange_failed');
      expectOAuthCookieCleared(response);
      expect(sessionCookie(response)).toBeUndefined();
    });

    it('clears the state cookie even on a successful login', async () => {
      const rig = makeOAuthRig({ subject: `${provider}-subject`, fail: false });
      const user = createUser(rig);
      insertIdentity(rig, user.userId, provider, `${provider}-subject`);
      const started = await begin(rig, provider, 'login');

      const response = await callback(rig, provider, callbackQuery(started), {
        cookie: started.oauthCookie,
      });

      expect(response.statusCode).toBe(302);
      expectOAuthCookieCleared(response);
    });
  });
}

describe('login flow', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('rejects an unlinked identity without creating a user or session', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const before = usersCount(rig);

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expectRedirect(response, '/onboard-phone?oauthError=not_linked');
    expect(sessionCookie(response)).toBeUndefined();
    expect(usersCount(rig)).toBe(before);
  });

  it('signs in a linked onboarded user and sets a fresh session', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expect(response.statusCode).toBe(302);
    expect(locationOf(response)).toBe('/');
    const cookie = sessionCookie(response) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const session = await trpcQuery(rig.app, 'auth.session', undefined, {
      cookie: `${SESSION_COOKIE}=${sessionToken(response)}`,
    });
    expect(resultData(session)).toMatchObject({ userId: user.userId });
  });

  it('sends a linked but un-onboarded user to the creature step', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');
    rig.h.sqlite
      .prepare('UPDATE profiles SET onboarding_done_at = NULL WHERE user_id = ?')
      .run(user.userId);

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expectRedirect(response, '/onboard-creature');
    expect(sessionCookie(response)).toBeDefined();

    const session = await trpcQuery(rig.app, 'auth.session', undefined, {
      cookie: `${SESSION_COOKIE}=${sessionToken(response)}`,
    });
    expect(resultData(session)).toMatchObject({ userId: user.userId, onboardingDone: false });
  });

  it('refuses a linked banned user without a session', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');
    rig.h.sqlite.prepare("UPDATE users SET status = 'banned' WHERE id = ?").run(user.userId);

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expectRedirect(response, '/onboard-phone?oauthError=account_disabled');
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('refuses a linked deleted user without a session', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');
    rig.h.sqlite
      .prepare('UPDATE users SET status = ?, deleted_at = ? WHERE id = ?')
      .run('deleted', rig.clock.now(), user.userId);

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expectRedirect(response, '/onboard-phone?oauthError=account_disabled');
    expect(sessionCookie(response)).toBeUndefined();
  });

  it('replaces an existing session when logging in as another user', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const userA = createUser(rig);
    const userB = createUser(rig);
    insertIdentity(rig, userB.userId, 'line', 'line-subject');

    const started = await begin(rig, 'line', 'login', { cookie: userA.cookie });
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: `${userA.cookie}; ${started.oauthCookie}`,
    });

    expect(response.statusCode).toBe(302);
    const newToken = sessionToken(response);
    expect(newToken).not.toBe(tokenFromCookie(userA.cookie));

    const session = await trpcQuery(rig.app, 'auth.session', undefined, {
      cookie: `${SESSION_COOKIE}=${newToken}`,
    });
    expect(resultData(session)).toMatchObject({ userId: userB.userId });
  });
});

describe('account linking and me.unlinkProvider', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('links a provider to the signed-in user', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);

    const started = await begin(rig, 'line', 'link', { cookie: user.cookie });
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: `${user.cookie}; ${started.oauthCookie}`,
    });

    expectRedirect(response, '/settings?oauthLinked=line');
    expect(identityOwner(rig, 'line', 'line-subject')).toBe(user.userId);
    expectOAuthCookieCleared(response);

    const me = await linkedProvidersOf(rig, user.cookie);
    expect(resultData<{ linkedProviders: string[] }>(me).linkedProviders).toEqual(['line']);
  });

  it('treats linking the same identity again as idempotent', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = await begin(rig, 'line', 'link', { cookie: user.cookie });
      const response = await callback(rig, 'line', callbackQuery(started), {
        cookie: `${user.cookie}; ${started.oauthCookie}`,
      });
      expectRedirect(response, '/settings?oauthLinked=line');
    }

    const count = rig.h.sqlite
      .prepare('SELECT COUNT(*) AS n FROM identities WHERE provider = ? AND subject = ?')
      .get('line', 'line-subject') as { n: number };
    expect(count.n).toBe(1);
  });

  it('refuses to link an identity owned by another user', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const owner = createUser(rig);
    const other = createUser(rig);
    insertIdentity(rig, owner.userId, 'line', 'line-subject');

    const started = await begin(rig, 'line', 'link', { cookie: other.cookie });
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: `${other.cookie}; ${started.oauthCookie}`,
    });

    expectRedirect(response, '/settings?oauthError=already_linked');
    expect(identityOwner(rig, 'line', 'line-subject')).toBe(owner.userId);
    const me = await linkedProvidersOf(rig, other.cookie);
    expect(resultData<{ linkedProviders: string[] }>(me).linkedProviders).toEqual([]);
  });

  it('rejects a link callback completed by another or no session', async () => {
    const rig = makeOAuthRig({ subject: 'google-subject', fail: false });
    const initiator = createUser(rig);
    const attacker = createUser(rig);

    const started = await begin(rig, 'google', 'link', { cookie: initiator.cookie });

    const asAttacker = await callback(rig, 'google', callbackQuery(started), {
      cookie: `${attacker.cookie}; ${started.oauthCookie}`,
    });
    expectRedirect(asAttacker, '/settings?oauthError=session_mismatch');

    const asAnon = await callback(rig, 'google', callbackQuery(started), {
      cookie: started.oauthCookie,
    });
    expectRedirect(asAnon, '/settings?oauthError=session_mismatch');

    expect(identityOwner(rig, 'google', 'google-subject')).toBeUndefined();
  });

  it('links both providers and reports them in a stable order', async () => {
    const rig = makeOAuthRig({ subject: 'shared-subject', fail: false });
    const user = createUser(rig);

    for (const provider of PROVIDERS) {
      const started = await begin(rig, provider, 'link', { cookie: user.cookie });
      const response = await callback(rig, provider, callbackQuery(started), {
        cookie: `${user.cookie}; ${started.oauthCookie}`,
      });
      expectRedirect(response, `/settings?oauthLinked=${provider}`);
    }

    const me = await linkedProvidersOf(rig, user.cookie);
    expect(resultData<{ linkedProviders: string[] }>(me).linkedProviders).toEqual([
      'line',
      'google',
    ]);
  });

  it('unlinks only the requested provider and is idempotent', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');
    insertIdentity(rig, user.userId, 'google', 'google-subject');

    const first = await trpcMutate(
      rig.app,
      'me.unlinkProvider',
      { provider: 'line' },
      { cookie: user.cookie },
    );
    expect(first.statusCode).toBe(200);
    expect(resultData(first)).toEqual({ ok: true, linkedProviders: ['google'] });
    expect(identityOwner(rig, 'line', 'line-subject')).toBeUndefined();
    expect(identityOwner(rig, 'google', 'google-subject')).toBe(user.userId);

    const second = await trpcMutate(
      rig.app,
      'me.unlinkProvider',
      { provider: 'line' },
      { cookie: user.cookie },
    );
    expect(second.statusCode).toBe(200);
    expect(resultData(second)).toEqual({ ok: true, linkedProviders: ['google'] });
  });

  it('requires a session to unlink a provider', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });

    const response = await trpcMutate(rig.app, 'me.unlinkProvider', { provider: 'line' });

    expect(response.statusCode).toBe(401);
  });

  it('fails an OAuth login for an unlinked provider', async () => {
    const rig = makeOAuthRig({ subject: 'line-subject', fail: false });
    const user = createUser(rig);
    insertIdentity(rig, user.userId, 'line', 'line-subject');

    const unlink = await trpcMutate(
      rig.app,
      'me.unlinkProvider',
      { provider: 'line' },
      { cookie: user.cookie },
    );
    expect(unlink.statusCode).toBe(200);

    const started = await begin(rig, 'line', 'login');
    const response = await callback(rig, 'line', callbackQuery(started), {
      cookie: started.oauthCookie,
    });

    expectRedirect(response, '/onboard-phone?oauthError=not_linked');
    expect(sessionCookie(response)).toBeUndefined();
  });
});
