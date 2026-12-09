import {
  FIREBASE_CLOCK_TOLERANCE_S,
  FIREBASE_ID_TOKEN_MAX_CHARS,
  FIREBASE_MAX_AUTH_AGE_MS,
  MAP_TILE_ORIGINS,
  createFakeClock,
} from '@bitemap/shared';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  SEC_HOST,
  SEC_NOW,
  SEC_ORIGIN,
  closeSecurityRigs,
  createGuestForMeal,
  createUser,
  insertTestMeal,
  makeSecurityRig,
  trpcMutate,
  trpcQuery,
} from '../security/security-rig.fixture';
import { FIREBASE_CSP_SOURCES, createFirebaseVerifier, type FirebaseAuthConfig } from './firebase';
import { SESSION_COOKIE, SESSION_MAX_AGE_S } from './session';

const PROJECT_ID = 'bitemap-test';
const KID = 'test-kid';
const PHONE = '+886912345678';
const PHONE_INPUT = '0912345678';
const CODE = '123456';
const NOW_S = SEC_NOW / 1_000;
const SUB = 'a'.repeat(28);

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let keys: KeyPair;
let localJwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  keys = await generateKeyPair('RS256', { extractable: true });
  const publicJwk: JWK = {
    ...(await exportJWK(keys.publicKey)),
    kid: KID,
    alg: 'RS256',
    use: 'sig',
  };
  localJwks = createLocalJWKSet({ keys: [publicJwk] });
});

function firebaseConfig(): FirebaseAuthConfig {
  return {
    projectId: PROJECT_ID,
    apiKey: 'test-api-key',
    authDomain: 'bitemap-test.firebaseapp.com',
    verifier: createFirebaseVerifier({
      projectId: PROJECT_ID,
      clock: createFakeClock(SEC_NOW),
      keys: localJwks,
    }),
  };
}

function makeFirebaseRig(opts: Parameters<typeof makeSecurityRig>[0] = {}) {
  return makeSecurityRig({ ...opts, firebase: firebaseConfig() });
}

function claimsFor(
  phone: string,
  overrides: { uid?: string; aud?: string; exp?: number } = {},
): Record<string, unknown> {
  return {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: overrides.aud ?? PROJECT_ID,
    sub: overrides.uid ?? SUB,
    iat: NOW_S - 30,
    auth_time: NOW_S - 30,
    exp: overrides.exp ?? NOW_S + 3_600,
    phone_number: phone,
    firebase: { sign_in_provider: 'phone', identities: { phone: [phone] } },
  };
}

async function sign(claims: Record<string, unknown>): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: KID }).sign(keys.privateKey);
}

async function tokenFor(phone: string, overrides: { uid?: string } = {}): Promise<string> {
  return sign(claimsFor(phone, overrides));
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

interface ErrorData {
  code: string;
  httpStatus: number;
  auth?: { code?: string };
}

function resultData<T>(response: LightMyRequestResponse): T {
  return response.json<{ result: { data: T } }>().result.data;
}

function errorData(response: LightMyRequestResponse): ErrorData {
  return response.json<{ error: { data: ErrorData } }>().error.data;
}

function setCookies(response: LightMyRequestResponse): string[] {
  const raw = response.headers['set-cookie'];
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function sessionCookie(response: LightMyRequestResponse): string | undefined {
  return setCookies(response).find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`));
}

function tokenFrom(response: LightMyRequestResponse): string {
  const cookie = sessionCookie(response);
  if (cookie === undefined) throw new Error('response set no session cookie');
  const match = /^bm_sid=([^;]+)/.exec(cookie);
  if (match?.[1] === undefined) throw new Error('malformed session cookie');
  return decodeURIComponent(match[1]);
}

function sessionCount(rig: ReturnType<typeof makeSecurityRig>, userId: string): number {
  const row = rig.h.sqlite
    .prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?')
    .get(userId) as { n: number };
  return row.n;
}

function userRow(rig: ReturnType<typeof makeSecurityRig>, phone: string): Record<string, unknown> {
  const row = rig.h.sqlite.prepare('SELECT * FROM users WHERE phone_e164 = ?').get(phone) as
    Record<string, unknown> | undefined;
  if (row === undefined) throw new Error(`no user for ${phone}`);
  return row;
}

function compareRows(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  drop: readonly string[],
): void {
  const leftKeys = Object.keys(left)
    .filter((key) => !drop.includes(key))
    .sort();
  const rightKeys = Object.keys(right)
    .filter((key) => !drop.includes(key))
    .sort();
  expect(rightKeys).toEqual(leftKeys);
  for (const key of leftKeys) {
    expect(right[key], `column ${key}`).toEqual(left[key]);
  }
}

function parseCsp(header: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of header.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const directive = tokens[0]?.toLowerCase();
    if (directive === undefined) continue;
    map.set(directive, tokens.slice(1));
  }
  return map;
}

function cspOf(response: LightMyRequestResponse): Map<string, string[]> {
  return parseCsp(String(response.headers['content-security-policy'] ?? ''));
}

describe('auth.config', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('reports the OTP provider when Firebase is not configured', async () => {
    const rig = makeSecurityRig();

    const response = await trpcQuery(rig.app, 'auth.config');

    expect(response.statusCode).toBe(200);
    expect(resultData(response)).toEqual({
      phoneAuthProvider: 'otp',
      lineEnabled: false,
      googleEnabled: false,
    });
  });

  it('reports exactly the public Firebase config when Firebase is configured', async () => {
    const rig = makeFirebaseRig();

    const response = await trpcQuery(rig.app, 'auth.config');

    expect(response.statusCode).toBe(200);
    expect(resultData(response)).toEqual({
      phoneAuthProvider: 'firebase',
      lineEnabled: false,
      googleEnabled: false,
      firebase: {
        apiKey: 'test-api-key',
        authDomain: 'bitemap-test.firebaseapp.com',
        projectId: PROJECT_ID,
      },
    });
  });
});

describe('auth.verifyFirebasePhone', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('answers 412 PROVIDER_DISABLED when Firebase is not configured', async () => {
    const rig = makeSecurityRig();

    const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: 'anything',
    });

    expect(response.statusCode).toBe(412);
    expect(errorData(response)).toMatchObject({
      code: 'PRECONDITION_FAILED',
      httpStatus: 412,
      auth: { code: 'PROVIDER_DISABLED' },
    });
    expect(setCookies(response)).toHaveLength(0);
  });

  it('disables the OTP procedures and writes no code when Firebase is configured', async () => {
    const rig = makeFirebaseRig();

    const request = await trpcMutate(rig.app, 'auth.requestOtp', { phone: PHONE_INPUT });
    expect(request.statusCode).toBe(412);
    expect(errorData(request)).toMatchObject({ auth: { code: 'PROVIDER_DISABLED' } });

    const verify = await trpcMutate(rig.app, 'auth.verifyOtp', {
      phone: PHONE_INPUT,
      code: CODE,
    });
    expect(verify.statusCode).toBe(412);
    expect(errorData(verify)).toMatchObject({ auth: { code: 'PROVIDER_DISABLED' } });

    const count = rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM otp_codes').get() as {
      n: number;
    };
    expect(count.n).toBe(0);
  });

  it('signs a new phone in with the same cookie flags as verifyOtp', async () => {
    const rig = makeFirebaseRig();

    const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: await tokenFor(PHONE),
    });

    expect(response.statusCode).toBe(200);
    expect(resultData(response)).toEqual({ isNew: true });
    const cookie = sessionCookie(response) ?? '';
    expect(cookie).toMatch(/^bm_sid=[A-Za-z0-9_-]{43}/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(new RegExp(`Max-Age=${String(SESSION_MAX_AGE_S)}`));
    expect(cookie).not.toMatch(/;\s*Secure/i);

    const user = userRow(rig, PHONE);
    expect(user.phone_e164).toBe(PHONE);
    expect(user.adult_confirmed_at).toBe(SEC_NOW);
    const profile = rig.h.sqlite
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(user.id) as Record<string, unknown> | undefined;
    expect(profile, 'profile stub must exist').toBeDefined();

    const session = await trpcQuery(rig.app, 'auth.session', undefined, {
      cookie: `${SESSION_COOKIE}=${tokenFrom(response)}`,
    });
    expect(resultData(session)).toMatchObject({ userId: user.id });
  });

  it('creates the same rows as an OTP sign-in for the same phone', async () => {
    const otpRig = makeSecurityRig({ otpFixedCode: CODE });
    await trpcMutate(otpRig.app, 'auth.requestOtp', { phone: PHONE_INPUT });
    const otpResponse = await trpcMutate(otpRig.app, 'auth.verifyOtp', {
      phone: PHONE_INPUT,
      code: CODE,
    });
    expect(otpResponse.statusCode).toBe(200);

    const firebaseRig = makeFirebaseRig();
    const firebaseResponse = await trpcMutate(firebaseRig.app, 'auth.verifyFirebasePhone', {
      idToken: await tokenFor(PHONE),
    });
    expect(firebaseResponse.statusCode).toBe(200);

    const otpUser = userRow(otpRig, PHONE);
    const firebaseUser = userRow(firebaseRig, PHONE);
    compareRows(otpUser, firebaseUser, ['id', 'adult_confirmed_at', 'created_at', 'deleted_at']);

    const otpProfile = otpRig.h.sqlite
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(otpUser.id) as Record<string, unknown>;
    const firebaseProfile = firebaseRig.h.sqlite
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(firebaseUser.id) as Record<string, unknown>;
    compareRows(otpProfile, firebaseProfile, ['user_id', 'handle', 'created_at', 'updated_at']);

    expect(otpProfile.handle).toMatch(/^u[a-z2-7]{10}$/);
    expect(firebaseProfile.handle).toMatch(/^u[a-z2-7]{10}$/);
  });

  it('signs an existing phone into the same account and keeps earlier sessions', async () => {
    const rig = makeFirebaseRig();
    const user = createUser(rig, { phone: PHONE });

    const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: await tokenFor(PHONE),
    });

    expect(response.statusCode).toBe(200);
    expect(resultData(response)).toEqual({ isNew: false });
    const session = await trpcQuery(rig.app, 'auth.session', undefined, { cookie: user.cookie });
    expect(resultData(session)).toMatchObject({ userId: user.userId });
  });

  it('rejects a banned user without creating a session', async () => {
    const rig = makeFirebaseRig();
    const user = createUser(rig, { phone: PHONE, status: 'banned' });
    const before = sessionCount(rig, user.userId);

    const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: await tokenFor(PHONE),
    });

    expect(response.statusCode).toBe(403);
    expect(errorData(response)).toMatchObject({
      code: 'FORBIDDEN',
      httpStatus: 403,
      auth: { code: 'ACCOUNT_DISABLED' },
    });
    expect(setCookies(response)).toHaveLength(0);
    expect(sessionCount(rig, user.userId)).toBe(before);
  });

  it('creates a new account for a deleted user whose phone was cleared', async () => {
    const rig = makeFirebaseRig();
    const deleted = createUser(rig, { phone: PHONE });
    rig.h.sqlite
      .prepare('UPDATE users SET status = ?, phone_e164 = NULL, deleted_at = ? WHERE id = ?')
      .run('deleted', SEC_NOW, deleted.userId);

    const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: await tokenFor(PHONE),
    });

    expect(response.statusCode).toBe(200);
    expect(resultData(response)).toEqual({ isNew: true });
    expect(userRow(rig, PHONE).id).not.toBe(deleted.userId);
  });

  it('upgrades a meal guest to a user while keeping the guest cookie', async () => {
    const rig = makeFirebaseRig();
    const host = createUser(rig);
    const { mealId, conversationId } = insertTestMeal(rig, host.userId);
    const guest = createGuestForMeal(rig, mealId, conversationId);

    const response = await trpcMutate(
      rig.app,
      'auth.verifyFirebasePhone',
      { idToken: await tokenFor(PHONE) },
      { cookie: guest.cookie },
    );
    expect(response.statusCode).toBe(200);

    const bothCookies = `${guest.cookie}; ${SESSION_COOKIE}=${tokenFrom(response)}`;
    const session = await trpcQuery(rig.app, 'auth.session', undefined, { cookie: bothCookies });
    const sessionUser = resultData<{ userId: string }>(session);
    expect(sessionUser).toMatchObject({ userId: userRow(rig, PHONE).id });

    const me = await trpcQuery(rig.app, 'me.get', undefined, { cookie: bothCookies });
    expect(me.statusCode).toBe(200);
  });

  it('rejects invalid tokens over HTTP without a cookie or token leak', async () => {
    const rig = makeFirebaseRig();
    const wrongAudience = await sign(claimsFor(PHONE, { aud: 'other-project' }));
    const expired = await sign(claimsFor(PHONE, { exp: NOW_S - 60 }));
    const unsigned = `${base64urlJson({ alg: 'none', kid: KID })}.${base64urlJson(
      claimsFor(PHONE),
    )}.`;

    for (const token of [wrongAudience, expired, unsigned]) {
      const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', { idToken: token });
      expect(response.statusCode).toBe(400);
      expect(errorData(response)).toMatchObject({ auth: { code: 'FIREBASE_TOKEN_INVALID' } });
      expect(setCookies(response)).toHaveLength(0);
      expect(response.body).not.toContain(token);
    }

    const tooLong = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: 'a'.repeat(FIREBASE_ID_TOKEN_MAX_CHARS + 1),
    });
    expect(tooLong.statusCode).toBe(400);
    expect(setCookies(tooLong)).toHaveLength(0);
  });
});

describe('Firebase Phone Auth constants', () => {
  it('keeps the token and sign-in age limits the verifier uses', () => {
    expect(FIREBASE_ID_TOKEN_MAX_CHARS).toBe(4_096);
    expect(FIREBASE_MAX_AUTH_AGE_MS).toBe(5 * 60_000);
    expect(FIREBASE_CLOCK_TOLERANCE_S).toBe(10);
  });
});

describe('Firebase Phone Auth rate limits', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it('counts auth.verifyFirebasePhone in the per-IP limiter', async () => {
    const rig = makeFirebaseRig({ authRateLimit: { max: 3, timeWindowMs: 60_000 } });

    for (let call = 0; call < 3; call += 1) {
      const response = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
        idToken: 'garbage',
      });
      expect(response.statusCode, `call #${call + 1}`).not.toBe(429);
    }

    const fourth = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', { idToken: 'garbage' });
    expect(fourth.statusCode).toBe(429);
  });

  it('shares one per-IP counter between OTP and Firebase sign-in', async () => {
    const rig = makeFirebaseRig({ authRateLimit: { max: 3, timeWindowMs: 60_000 } });

    for (let call = 0; call < 2; call += 1) {
      const response = await trpcMutate(rig.app, 'auth.verifyOtp', {
        phone: PHONE_INPUT,
        code: '000000',
      });
      expect(response.statusCode, `verifyOtp #${call + 1}`).not.toBe(429);
    }
    const firebaseCall = await trpcMutate(rig.app, 'auth.verifyFirebasePhone', {
      idToken: 'garbage',
    });
    expect(firebaseCall.statusCode).not.toBe(429);

    const fourth = await trpcMutate(rig.app, 'auth.verifyOtp', {
      phone: PHONE_INPUT,
      code: '000000',
    });
    expect(fourth.statusCode).toBe(429);
  });

  it('counts a batched POST path containing auth.verifyFirebasePhone', async () => {
    const rig = makeFirebaseRig({ authRateLimit: { max: 1, timeWindowMs: 60_000 } });
    const batched = () =>
      rig.app.inject({
        method: 'POST',
        url: '/api/trpc/auth.session,auth.verifyFirebasePhone?batch=1',
        headers: { host: SEC_HOST, origin: SEC_ORIGIN, 'content-type': 'application/json' },
        payload: JSON.stringify({ '1': { idToken: 'garbage' } }),
      });

    const first = await batched();
    expect(first.statusCode).not.toBe(429);

    const second = await batched();
    expect(second.statusCode).toBe(429);
  });
});

describe('Firebase Phone Auth Content-Security-Policy', () => {
  afterEach(async () => {
    await closeSecurityRigs();
  });

  it("keeps today's exact directives and adds no Google host without Firebase", async () => {
    const rig = makeSecurityRig();

    const response = await trpcQuery(rig.app, 'health.ping');
    const csp = cspOf(response);
    const tiles = [...MAP_TILE_ORIGINS];

    expect([...csp.keys()]).toEqual([
      'default-src',
      'script-src',
      'style-src',
      'img-src',
      'font-src',
      'connect-src',
      'worker-src',
      'child-src',
      'manifest-src',
      'frame-ancestors',
      'base-uri',
      'form-action',
      'object-src',
    ]);
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp.get('img-src')).toEqual(["'self'", 'data:', 'blob:', ...tiles]);
    expect(csp.get('font-src')).toEqual(["'self'", 'data:']);
    expect(csp.get('connect-src')).toEqual(["'self'", ...tiles]);
    expect(csp.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(csp.get('child-src')).toEqual(['blob:']);
    expect(csp.get('manifest-src')).toEqual(["'self'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.has('frame-src')).toBe(false);

    const raw = String(response.headers['content-security-policy'] ?? '');
    expect(raw).not.toMatch(/google\.com|gstatic\.com|identitytoolkit|securetoken\.googleapis/);
  });

  it('adds only the Firebase script, frame and connect sources when configured', async () => {
    const baseRig = makeSecurityRig();
    const firebaseRig = makeFirebaseRig();
    const base = cspOf(await trpcQuery(baseRig.app, 'health.ping'));
    const csp = cspOf(await trpcQuery(firebaseRig.app, 'health.ping'));

    expect(csp.get('script-src')).toEqual(["'self'", ...FIREBASE_CSP_SOURCES.script]);
    expect(csp.get('frame-src')).toEqual([...FIREBASE_CSP_SOURCES.frame]);
    expect(csp.get('connect-src')).toEqual([
      "'self'",
      ...MAP_TILE_ORIGINS,
      ...FIREBASE_CSP_SOURCES.connect,
    ]);

    expect([...csp.keys()].sort()).toEqual([...base.keys(), 'frame-src'].sort());
    for (const [directive, values] of base) {
      if (directive === 'script-src' || directive === 'connect-src') continue;
      expect(csp.get(directive), directive).toEqual(values);
    }

    for (const directive of ['script-src', 'frame-src', 'connect-src']) {
      const values = csp.get(directive) ?? [];
      expect(values, `${directive} wildcard`).not.toContain('*');
      expect(values, `${directive} scheme`).not.toContain('https:');
      expect(values, `${directive} data:`).not.toContain('data:');
    }
    expect(csp.get('script-src')).not.toContain("'unsafe-eval'");
    expect(csp.get('script-src')).not.toContain("'unsafe-inline'");
  });
});
