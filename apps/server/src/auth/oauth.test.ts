/**
 * Frozen acceptance tests for the OAuth state cookie, PKCE and provider client
 * (`rules.md` §1, D13). Everything runs offline: JWKS are local and the token
 * endpoint is a mocked `fetch`.
 */
import { OAUTH_STATE_TTL_MS, createFakeClock } from '@bitemap/shared';
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  exportSPKI,
  generateKeyPair,
  type JWK,
  type JWTVerifyGetKey,
} from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createOAuthClient,
  openOAuthState,
  pkceChallenge,
  sealOAuthState,
  type OAuthStatePayload,
} from './oauth';

const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1_000;
const LINE_ID = 'line-channel-id';
const LINE_SECRET = 'line-channel-secret';
const GOOGLE_ID = 'google-client-id.apps.googleusercontent.com';
const GOOGLE_SECRET = 'google-client-secret';
const NONCE = 'nonce-1234567890abcdef';
const VERIFIER = 'verifier-abcdefghijklmnopqrstuvwxyz0123456789';
const CODE = 'authorization-code';
const REDIRECT = 'https://bitemap.balford.app/api/auth/line/callback';

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 8);

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let rsaKeys: KeyPair;
let rsaPublicSpki: string;
let googleJwks: JWTVerifyGetKey;
let ecKeys: KeyPair;
let lineJwks: JWTVerifyGetKey;

beforeAll(async () => {
  rsaKeys = await generateKeyPair('RS256', { extractable: true });
  rsaPublicSpki = await exportSPKI(rsaKeys.publicKey);
  const googlePublic: JWK = {
    ...(await exportJWK(rsaKeys.publicKey)),
    kid: 'google-key',
    alg: 'RS256',
    use: 'sig',
  };
  googleJwks = createLocalJWKSet({ keys: [googlePublic] });

  ecKeys = await generateKeyPair('ES256', { extractable: true });
  const linePublic: JWK = {
    ...(await exportJWK(ecKeys.publicKey)),
    kid: 'line-key',
    alg: 'ES256',
    use: 'sig',
  };
  lineJwks = createLocalJWKSet({ keys: [linePublic] });
});

function statePayload(overrides: Partial<OAuthStatePayload> = {}): OAuthStatePayload {
  return {
    v: 1,
    provider: 'line',
    mode: 'login',
    state: 'state-value-123',
    codeVerifier: VERIFIER,
    nonce: NONCE,
    userId: null,
    exp: NOW + OAUTH_STATE_TTL_MS,
    ...overrides,
  };
}

describe('pkceChallenge', () => {
  it('is base64url(sha256(verifier)) with the RFC 7636 alphabet', () => {
    for (let sample = 0; sample < 20; sample += 1) {
      const verifier = randomBytes(32).toString('base64url');
      const expected = createHash('sha256').update(verifier).digest('base64url');
      expect(pkceChallenge(verifier), verifier).toBe(expected);
    }

    const challenge = pkceChallenge('a'.repeat(43));
    expect(challenge).not.toMatch(/[=+/]/);
    expect(challenge).toHaveLength(43);
  });
});

describe('signed OAuth state cookie', () => {
  it('round-trips a login payload', () => {
    const payload = statePayload();

    expect(openOAuthState(sealOAuthState(payload, KEY), KEY, NOW)).toEqual(payload);
  });

  it('round-trips a link payload carrying the user id', () => {
    const payload = statePayload({ mode: 'link', userId: 'user-123' });

    expect(openOAuthState(sealOAuthState(payload, KEY), KEY, NOW)).toEqual(payload);
  });

  it('rejects a tampered payload', () => {
    const raw = sealOAuthState(statePayload(), KEY);
    const parts = raw.split('.');
    const index = parts.length >= 3 ? 1 : 0;
    const value = parts[index] ?? '';
    parts[index] = `${value[0] === 'A' ? 'B' : 'A'}${value.slice(1)}`;

    expect(openOAuthState(parts.join('.'), KEY, NOW)).toBeNull();
  });

  it('rejects a tampered signature', () => {
    const raw = sealOAuthState(statePayload(), KEY);
    const parts = raw.split('.');
    const index = parts.length - 1;
    const value = parts[index] ?? '';
    parts[index] = `${value[0] === 'A' ? 'B' : 'A'}${value.slice(1)}`;

    expect(openOAuthState(parts.join('.'), KEY, NOW)).toBeNull();
  });

  it('rejects a cookie sealed with a different key', () => {
    expect(openOAuthState(sealOAuthState(statePayload(), OTHER_KEY), KEY, NOW)).toBeNull();
  });

  it('expires exactly at exp and accepts one millisecond before', () => {
    const payload = statePayload({ exp: NOW });
    const raw = sealOAuthState(payload, KEY);

    expect(openOAuthState(raw, KEY, NOW)).toBeNull();
    expect(openOAuthState(raw, KEY, NOW - 1)).toEqual(payload);
  });

  it('rejects malformed cookie values', () => {
    for (const raw of ['', 'not-a-token', 'a', '.', 'a.b.c', '..']) {
      expect(openOAuthState(raw, KEY, NOW), raw).toBeNull();
    }
  });

  it('rejects a payload with an unknown version', () => {
    const forged = { ...statePayload(), v: 2 } as unknown as OAuthStatePayload;

    expect(openOAuthState(sealOAuthState(forged, KEY), KEY, NOW)).toBeNull();
  });
});

interface AuthorizeParams {
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
}

const AUTHORIZE_PARAMS: AuthorizeParams = {
  redirectUri: REDIRECT,
  state: 'state-1',
  codeChallenge: 'challenge-1',
  nonce: NONCE,
};

function makeClient(fetchImpl?: typeof fetch) {
  return createOAuthClient({
    line: { clientId: LINE_ID, clientSecret: LINE_SECRET },
    google: { clientId: GOOGLE_ID, clientSecret: GOOGLE_SECRET },
    clock: createFakeClock(NOW),
    fetchImpl,
    lineJwks,
    googleJwks,
  });
}

describe('buildAuthorizeUrl', () => {
  it('builds the LINE authorize URL with PKCE and OIDC parameters', () => {
    const url = new URL(makeClient().buildAuthorizeUrl('line', AUTHORIZE_PARAMS));

    expect(url.origin).toBe('https://access.line.me');
    expect(url.pathname).toBe('/oauth2/v2.1/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(LINE_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('nonce')).toBe(NONCE);
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')?.split(' ')).toContain('openid');
  });

  it('builds the Google authorize URL with PKCE and OIDC parameters', () => {
    const url = new URL(makeClient().buildAuthorizeUrl('google', AUTHORIZE_PARAMS));

    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.pathname).toBe('/o/oauth2/v2/auth');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(GOOGLE_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('nonce')).toBe(NONCE);
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')?.split(' ')).toContain('openid');
  });

  it('refuses a provider without credentials', () => {
    const client = createOAuthClient({ line: null, google: null });

    expect(() => client.buildAuthorizeUrl('line', AUTHORIZE_PARAMS)).toThrow();
    expect(() => client.buildAuthorizeUrl('google', AUTHORIZE_PARAMS)).toThrow();
  });
});

interface FetchStub {
  fn: ReturnType<typeof vi.fn>;
  fetchImpl: typeof fetch;
}

function mockFetch(idToken: string | null, status = 200): FetchStub {
  const fn = vi.fn(() =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(idToken === null ? {} : { id_token: idToken }),
    }),
  );
  return { fn, fetchImpl: fn as unknown as typeof fetch };
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function googleClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://accounts.google.com',
    aud: GOOGLE_ID,
    sub: 'google-subject',
    nonce: NONCE,
    iat: NOW_S - 30,
    exp: NOW_S + 3_600,
    ...overrides,
  };
}

async function signGoogle(
  claims: Record<string, unknown>,
  overrides: { kid?: string | null; key?: KeyPair['privateKey'] } = {},
): Promise<string> {
  const header: { alg: string; kid?: string } = { alg: 'RS256' };
  if (overrides.kid !== null) header.kid = overrides.kid ?? 'google-key';
  return new SignJWT(claims).setProtectedHeader(header).sign(overrides.key ?? rsaKeys.privateKey);
}

async function exchangeGoogle(fetchImpl: typeof fetch, _idToken: string) {
  void _idToken;
  return makeClient(fetchImpl).exchangeCode('google', {
    code: CODE,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    expectedNonce: NONCE,
  });
}

describe('exchangeCode: Google RS256 ID tokens', () => {
  it('accepts a valid token and returns its subject', async () => {
    const { fetchImpl } = mockFetch(await signGoogle(googleClaims()));

    await expect(exchangeGoogle(fetchImpl, 'unused')).resolves.toEqual({
      subject: 'google-subject',
    });
  });

  it('accepts both documented Google issuers', async () => {
    for (const iss of ['https://accounts.google.com', 'accounts.google.com']) {
      const token = await signGoogle(googleClaims({ iss }));
      const { fetchImpl } = mockFetch(token);
      await expect(exchangeGoogle(fetchImpl, token)).resolves.toEqual({
        subject: 'google-subject',
      });
    }
  });

  it('rejects a wrong audience', async () => {
    const token = await signGoogle(googleClaims({ aud: 'other-client' }));
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a wrong issuer', async () => {
    const token = await signGoogle(googleClaims({ iss: 'https://evil.example' }));
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a wrong or missing nonce', async () => {
    const wrong = await signGoogle(googleClaims({ nonce: 'another-nonce' }));
    const missing = await signGoogle(googleClaims({ nonce: undefined }));

    await expect(exchangeGoogle(mockFetch(wrong).fetchImpl, wrong)).rejects.toThrow();
    await expect(exchangeGoogle(mockFetch(missing).fetchImpl, missing)).rejects.toThrow();
  });

  it('rejects an expired token', async () => {
    const token = await signGoogle(googleClaims({ exp: NOW_S - 60 }));
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a missing or empty subject', async () => {
    const missing = await signGoogle(googleClaims({ sub: undefined }));
    const empty = await signGoogle(googleClaims({ sub: '' }));

    await expect(exchangeGoogle(mockFetch(missing).fetchImpl, missing)).rejects.toThrow();
    await expect(exchangeGoogle(mockFetch(empty).fetchImpl, empty)).rejects.toThrow();
  });

  it('rejects an unsigned alg:none token', async () => {
    const token = `${base64urlJson({ alg: 'none', kid: 'google-key' })}.${base64urlJson(
      googleClaims(),
    )}.`;
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects an HS256 token signed with the public key', async () => {
    const token = await new SignJWT(googleClaims())
      .setProtectedHeader({ alg: 'HS256', kid: 'google-key' })
      .sign(new TextEncoder().encode(rsaPublicSpki));
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects an unknown kid', async () => {
    const token = await signGoogle(googleClaims(), { kid: 'unknown-kid' });
    await expect(exchangeGoogle(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a non-200 token endpoint response and a missing id_token', async () => {
    const token = await signGoogle(googleClaims());
    const failed = mockFetch(token, 400);
    const empty = mockFetch(null);

    await expect(exchangeGoogle(failed.fetchImpl, token)).rejects.toThrow();
    await expect(exchangeGoogle(empty.fetchImpl, token)).rejects.toThrow();
  });

  it('posts the authorization code as a form body', async () => {
    const token = await signGoogle(googleClaims());
    const { fn, fetchImpl } = mockFetch(token);

    await exchangeGoogle(fetchImpl, token);

    expect(fn).toHaveBeenCalledTimes(1);
    const call = fn.mock.calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    const init = call[1] as RequestInit | undefined;
    expect(String(init?.method ?? 'GET').toUpperCase()).toBe('POST');
    const body = formBody(init?.body);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe(CODE);
    expect(body.get('code_verifier')).toBe(VERIFIER);
    expect(body.get('redirect_uri')).toBe(REDIRECT);
    expect(body.get('client_id')).toBe(GOOGLE_ID);
    expect(body.get('client_secret')).toBe(GOOGLE_SECRET);
  });
});

function lineClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://access.line.me',
    aud: LINE_ID,
    sub: 'line-subject',
    nonce: NONCE,
    iat: NOW_S - 30,
    exp: NOW_S + 3_600,
    ...overrides,
  };
}

function formBody(body: unknown): URLSearchParams {
  if (typeof body === 'string') return new URLSearchParams(body);
  if (body instanceof URLSearchParams) return body;
  throw new Error('token request body is not form-encoded');
}

function exchangeLine(fetchImpl: typeof fetch, _idToken: string) {
  void _idToken;
  return makeClient(fetchImpl).exchangeCode('line', {
    code: CODE,
    redirectUri: REDIRECT,
    codeVerifier: VERIFIER,
    expectedNonce: NONCE,
  });
}

async function signLineHs256(
  claims: Record<string, unknown>,
  secret: string = LINE_SECRET,
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(secret));
}

async function signLineEs256(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'line-key' })
    .sign(ecKeys.privateKey);
}

describe('exchangeCode: LINE ID tokens', () => {
  it('accepts a valid HS256 token signed with the channel secret', async () => {
    const token = await signLineHs256(lineClaims());

    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).resolves.toEqual({
      subject: 'line-subject',
    });
  });

  it('accepts a valid ES256 token against the LINE JWKS', async () => {
    const token = await signLineEs256(lineClaims());

    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).resolves.toEqual({
      subject: 'line-subject',
    });
  });

  it('rejects an HS256 token signed with the wrong secret', async () => {
    const token = await signLineHs256(lineClaims(), 'wrong-secret');
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a wrong audience', async () => {
    const token = await signLineHs256(lineClaims({ aud: 'other-channel' }));
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a wrong issuer', async () => {
    const token = await signLineHs256(lineClaims({ iss: 'https://evil.example' }));
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a wrong nonce', async () => {
    const token = await signLineHs256(lineClaims({ nonce: 'another-nonce' }));
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects an expired token', async () => {
    const token = await signLineHs256(lineClaims({ exp: NOW_S - 60 }));
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects a missing subject', async () => {
    const token = await signLineHs256(lineClaims({ sub: undefined }));
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });

  it('rejects an unsigned alg:none token', async () => {
    const token = `${base64urlJson({ alg: 'none' })}.${base64urlJson(lineClaims())}.`;
    await expect(exchangeLine(mockFetch(token).fetchImpl, token)).rejects.toThrow();
  });
});
