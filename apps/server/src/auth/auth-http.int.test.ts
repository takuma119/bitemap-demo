import {
  OTP_RESEND_MS,
  OTP_TTL_MS,
  SESSION_EXTEND_MIN_INTERVAL_MS,
  createFakeClock,
  type FakeClock,
} from '@bitemap/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createTestDb, type DbHandle } from '../db';
import { createUser, createUserWithProfile } from '../db/test-fixtures';
import { SESSION_COOKIE, SESSION_MAX_AGE_S } from './session';
import { DevSmsAdapter } from './sms';

const NOW = 1_800_000_000_000;
const ORIGIN = 'http://127.0.0.1:5181';
const HOST = '127.0.0.1:5181';
const PHONE = '0912345678';
const PHONE_E164 = '+886912345678';
const CODE = '123456';

const MUTATION_HEADERS: Record<string, string> = {
  origin: ORIGIN,
  host: HOST,
  'content-type': 'application/json',
};

interface Rig {
  app: FastifyInstance;
  h: DbHandle;
  clock: FakeClock;
  sms: DevSmsAdapter;
}

interface TrpcErrorBody {
  error: {
    message: string;
    code: number;
    data: {
      code: string;
      httpStatus: number;
      auth?: {
        code: string;
        retryAt?: number;
        attemptsLeft?: number;
        scope?: string;
      };
    };
  };
}

const rigs: Rig[] = [];

afterEach(async () => {
  for (const rig of rigs) {
    await rig.app.close();
    if (rig.h.sqlite.open) rig.h.close();
  }
  rigs.length = 0;
});

function makeRig(overrides: Parameters<typeof buildApp>[0] = {}): Rig {
  const h = createTestDb();
  const clock = createFakeClock(NOW);
  const sms = new DevSmsAdapter({ clock });
  const app = buildApp({
    db: h,
    clock,
    sms,
    otpFixedCode: CODE,
    nodeEnv: 'test',
    devAuth: true,
    cookieSecure: false,
    ...overrides,
  });
  const rig: Rig = { app, h, clock, sms };
  rigs.push(rig);
  return rig;
}

function post(
  rig: Rig,
  path: string,
  payload: object,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  return rig.app.inject({
    method: 'POST',
    url: `/api/trpc/${path}`,
    headers: { ...MUTATION_HEADERS, ...headers },
    payload,
  });
}

function get(
  rig: Rig,
  path: string,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  return rig.app.inject({ method: 'GET', url: `/api/trpc/${path}`, headers });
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

function cookieHeader(token: string): string {
  return `${SESSION_COOKIE}=${token}`;
}

function userIdByPhone(h: DbHandle): string {
  const row = h.sqlite.prepare('SELECT id FROM users WHERE phone_e164 = ?').get(PHONE_E164) as
    { id: string } | undefined;
  if (row === undefined) throw new Error('no user for the phone');
  return row.id;
}

function errorBody(response: LightMyRequestResponse): TrpcErrorBody {
  return response.json<TrpcErrorBody>();
}

async function expectAuthFailure(
  rig: Rig,
  path: string,
  payload: object,
  expected: {
    httpStatus: number;
    trpcCode: string;
    auth: Record<string, unknown>;
  },
): Promise<LightMyRequestResponse> {
  const response = await post(rig, path, payload);
  expect(response.statusCode).toBe(expected.httpStatus);
  expect(errorBody(response).error.data).toMatchObject({
    code: expected.trpcCode,
    httpStatus: expected.httpStatus,
    auth: expected.auth,
  });
  return response;
}

async function requestCode(rig: Rig): Promise<void> {
  const response = await post(rig, 'auth.requestOtp', { phone: PHONE });
  expect(response.statusCode).toBe(200);
}

async function signIn(rig: Rig): Promise<{ token: string; userId: string }> {
  await requestCode(rig);
  const response = await post(rig, 'auth.verifyOtp', { phone: PHONE, code: CODE });
  expect(response.statusCode).toBe(200);
  return { token: tokenFrom(response), userId: userIdByPhone(rig.h) };
}

/** A distinct valid Taiwan mobile for index `i`. */
function mobile(i: number): string {
  return `09${String(i).padStart(8, '0')}`;
}

describe('auth over HTTP', () => {
  it('requestOtp returns the resend and expiry instants', async () => {
    const rig = makeRig();

    const response = await post(rig, 'auth.requestOtp', { phone: PHONE });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      result: { data: { resendAt: NOW + OTP_RESEND_MS, expiresAt: NOW + OTP_TTL_MS } },
    });
    expect(rig.sms.sent).toHaveLength(1);
  });

  it('verifyOtp returns isNew and sets the session cookie attributes', async () => {
    const rig = makeRig();
    await requestCode(rig);

    const response = await post(rig, 'auth.verifyOtp', { phone: PHONE, code: CODE });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { data: { isNew: true } } });
    const cookie = sessionCookie(response) ?? '';
    expect(cookie).toMatch(/^bm_sid=[A-Za-z0-9_-]{43}/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(new RegExp(`Max-Age=${String(SESSION_MAX_AGE_S)}`));
    expect(cookie).not.toMatch(/;\s*Secure/i);
  });

  it('marks the session cookie Secure when cookieSecure is on', async () => {
    const rig = makeRig({ cookieSecure: true });
    await requestCode(rig);

    const response = await post(rig, 'auth.verifyOtp', { phone: PHONE, code: CODE });

    expect(sessionCookie(response) ?? '').toMatch(/;\s*Secure/i);
  });

  it('auth.session is null anonymously and reports the user when signed in', async () => {
    const rig = makeRig();
    const anonymous = await get(rig, 'auth.session');
    expect(anonymous.statusCode).toBe(200);
    expect(anonymous.json()).toEqual({ result: { data: null } });

    const { token, userId } = await signIn(rig);
    const authed = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    expect(authed.json()).toEqual({
      result: { data: { userId, role: 'user', onboardingDone: false } },
    });
  });

  it('logout clears the cookie and deletes the session', async () => {
    const rig = makeRig();
    const { token } = await signIn(rig);

    const response = await post(rig, 'auth.logout', {}, { cookie: cookieHeader(token) });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { data: { ok: true } } });
    expect(sessionCookie(response) ?? '').toMatch(/(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
    expect(rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toMatchObject({
      n: 0,
    });
    const after = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    expect(after.json()).toEqual({ result: { data: null } });
  });

  it('rolls the cookie only after an hour', async () => {
    const rig = makeRig();
    const { token } = await signIn(rig);

    const fresh = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    expect(sessionCookie(fresh)).toBeUndefined();

    rig.clock.advance(SESSION_EXTEND_MIN_INTERVAL_MS - 1);
    const almost = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    expect(sessionCookie(almost)).toBeUndefined();

    rig.clock.advance(1);
    const rolled = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    const cookie = sessionCookie(rolled) ?? '';
    expect(cookie).toMatch(/^bm_sid=/);
    expect(tokenFrom(rolled)).toBe(token);
    expect(cookie).toMatch(new RegExp(`Max-Age=${String(SESSION_MAX_AGE_S)}`));
  });

  it('treats a banned user with a stale cookie as signed out', async () => {
    const rig = makeRig();
    const { token, userId } = await signIn(rig);
    rig.h.sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run('banned', userId);

    const response = await get(rig, 'auth.session', { cookie: cookieHeader(token) });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { data: null } });
  });
});

describe('auth error mapping', () => {
  it('maps INVALID_PHONE to 400 BAD_REQUEST', async () => {
    const rig = makeRig();
    await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: 'abc' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'INVALID_PHONE' },
      },
    );
    expect(rig.sms.sent).toHaveLength(0);
  });

  it('maps NO_ACTIVE_CODE to 400 BAD_REQUEST', async () => {
    const rig = makeRig();
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'NO_ACTIVE_CODE' },
      },
    );
  });

  it('maps CODE_EXPIRED to 400 BAD_REQUEST', async () => {
    const rig = makeRig();
    await requestCode(rig);
    rig.clock.advance(OTP_TTL_MS);
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'CODE_EXPIRED' },
      },
    );
  });

  it('maps CODE_WRONG to 400 BAD_REQUEST with attemptsLeft', async () => {
    const rig = makeRig();
    await requestCode(rig);
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: '000000' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'CODE_WRONG', attemptsLeft: 4 },
      },
    );
  });

  it('maps TOO_MANY_ATTEMPTS to 400 BAD_REQUEST', async () => {
    const rig = makeRig();
    await requestCode(rig);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await post(rig, 'auth.verifyOtp', { phone: PHONE, code: '000000' });
      expect(wrong.statusCode).toBe(400);
    }
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'TOO_MANY_ATTEMPTS' },
      },
    );
  });

  it('maps RESEND_TOO_SOON to 429 TOO_MANY_REQUESTS with retryAt', async () => {
    const rig = makeRig();
    await requestCode(rig);
    await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: PHONE },
      {
        httpStatus: 429,
        trpcCode: 'TOO_MANY_REQUESTS',
        auth: { code: 'RESEND_TOO_SOON', retryAt: NOW + OTP_RESEND_MS },
      },
    );
  });

  it('maps RATE_LIMITED to 429 TOO_MANY_REQUESTS with its scope', async () => {
    const rig = makeRig();
    for (let send = 0; send < 5; send += 1) {
      await requestCode(rig);
      rig.clock.advance(OTP_RESEND_MS);
    }
    const response = await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: PHONE },
      {
        httpStatus: 429,
        trpcCode: 'TOO_MANY_REQUESTS',
        auth: { code: 'RATE_LIMITED', scope: 'phone_hour', retryAt: NOW + 60 * 60_000 },
      },
    );
    expect(errorBody(response).error.data.auth?.scope).toBe('phone_hour');
  });

  it('maps ACCOUNT_DISABLED to 403 FORBIDDEN', async () => {
    const rig = makeRig();
    createUser(rig.h.sqlite, { phone_e164: PHONE_E164, status: 'banned' });
    await requestCode(rig);
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 403,
        trpcCode: 'FORBIDDEN',
        auth: { code: 'ACCOUNT_DISABLED' },
      },
    );
    expect(rig.h.sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toMatchObject({
      n: 0,
    });
  });
});

describe('mutation origins', () => {
  it('rejects a cross-origin mutation', async () => {
    const rig = makeRig();
    const response = await rig.app.inject({
      method: 'POST',
      url: '/api/trpc/auth.requestOtp',
      headers: { ...MUTATION_HEADERS, origin: 'http://evil.example' },
      payload: { phone: PHONE },
    });
    expect(response.statusCode).toBe(403);
    expect(rig.sms.sent).toHaveLength(0);
  });

  it('rejects a mutation with no Origin header', async () => {
    const rig = makeRig();
    const response = await rig.app.inject({
      method: 'POST',
      url: '/api/trpc/auth.requestOtp',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { phone: PHONE },
    });
    expect(response.statusCode).toBe(403);
    expect(rig.sms.sent).toHaveLength(0);
  });

  it('accepts a same-origin mutation', async () => {
    const rig = makeRig();
    const response = await post(rig, 'auth.requestOtp', { phone: PHONE });
    expect(response.statusCode).toBe(200);
    expect(rig.sms.sent).toHaveLength(1);
  });
});

describe('auth IP backstop', () => {
  it('rate-limits only auth procedures per IP', async () => {
    const rig = makeRig({ authRateLimit: { max: 3, timeWindowMs: 60_000 } });
    for (let call = 0; call < 3; call += 1) {
      const ok = await post(rig, 'auth.requestOtp', { phone: mobile(call) });
      expect(ok.statusCode).toBe(200);
    }

    const fourth = await post(rig, 'auth.requestOtp', { phone: mobile(3) });
    expect(fourth.statusCode).toBe(429);

    const otherIp = await rig.app.inject({
      method: 'POST',
      url: '/api/trpc/auth.requestOtp',
      headers: MUTATION_HEADERS,
      payload: { phone: mobile(4) },
      remoteAddress: '198.51.100.9',
    });
    expect(otherIp.statusCode).toBe(200);

    const ping = await rig.app.inject({
      method: 'GET',
      url: '/api/trpc/health.ping',
      headers: { host: HOST },
    });
    expect(ping.statusCode).toBe(200);
  });
});

describe('dev routes', () => {
  it('serves the last OTP code through the dev sink', async () => {
    const rig = makeRig();
    const before = await rig.app.inject({
      method: 'GET',
      url: '/api/dev/otp?phone=0912345678',
    });
    expect(before.statusCode).toBe(404);

    await requestCode(rig);
    const after = await rig.app.inject({
      method: 'GET',
      url: '/api/dev/otp?phone=0912345678',
    });
    expect(after.statusCode).toBe(200);
    const body = after.json<{ code: string }>();
    expect(body).toEqual({ code: CODE });
    expect(body.code).toBe(rig.sms.lastCodeFor(PHONE_E164));
  });

  it('does not serve the dev sink without DEV_AUTH', async () => {
    const rig = makeRig({ devAuth: false });
    const response = await rig.app.inject({
      method: 'GET',
      url: '/api/dev/otp?phone=0912345678',
    });
    expect(response.statusCode).toBe(404);
  });

  it('creates a minimal active user for an arbitrary dev session id', async () => {
    const rig = makeRig();
    const response = await rig.app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { userId: 'dev-user-1' },
    });
    expect(response.statusCode).toBe(200);

    const user = rig.h.sqlite.prepare('SELECT * FROM users WHERE id = ?').get('dev-user-1');
    expect(user).toMatchObject({ role: 'user', status: 'active' });

    const token = tokenFrom(response);
    const session = await get(rig, 'auth.session', { cookie: cookieHeader(token) });
    expect(session.json()).toMatchObject({
      result: { data: { userId: 'dev-user-1', role: 'user' } },
    });
  });

  it('signs in by profile handle and 404s an unknown handle', async () => {
    const rig = makeRig();
    const userId = createUserWithProfile(rig.h.sqlite);
    rig.h.sqlite
      .prepare('UPDATE profiles SET handle = ? WHERE user_id = ?')
      .run('xiaoqing', userId);

    const response = await rig.app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { handle: 'xiaoqing' },
    });
    expect(response.statusCode).toBe(200);

    const session = await get(rig, 'auth.session', { cookie: cookieHeader(tokenFrom(response)) });
    expect(session.json()).toMatchObject({ result: { data: { userId } } });

    const unknown = await rig.app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: { host: HOST, 'content-type': 'application/json' },
      payload: { handle: 'nobody' },
    });
    expect(unknown.statusCode).toBe(404);
  });
});

describe('dev accept-any (nodeEnv development)', () => {
  it('accepts an arbitrary phone and any code after a request', async () => {
    const rig = makeRig({ nodeEnv: 'development' });

    const request = await post(rig, 'auth.requestOtp', { phone: '5551234' });
    expect(request.statusCode).toBe(200);
    expect(rig.sms.sent).toHaveLength(1);

    const response = await post(rig, 'auth.verifyOtp', { phone: '5551234', code: 'whatever' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { data: { isNew: true } } });
    expect(sessionCookie(response)).toBeDefined();
    const user = rig.h.sqlite
      .prepare('SELECT phone_e164 FROM users WHERE phone_e164 = ?')
      .get('+5551234');
    expect(user).toBeDefined();
  });

  it('accepts any code with no prior requestOtp at all', async () => {
    const rig = makeRig({ nodeEnv: 'development' });

    const response = await post(rig, 'auth.verifyOtp', { phone: 'testuser', code: 'anything' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ result: { data: { isNew: true } } });
  });

  it('never resend-rate-limits in dev', async () => {
    const rig = makeRig({ nodeEnv: 'development' });

    const first = await post(rig, 'auth.requestOtp', { phone: 'testuser' });
    const second = await post(rig, 'auth.requestOtp', { phone: 'testuser' });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(rig.sms.sent).toHaveLength(2);
  });

  it('still rejects an empty phone and an empty code in dev', async () => {
    const rig = makeRig({ nodeEnv: 'development' });
    await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: '   ' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'INVALID_PHONE' },
      },
    );
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: '   ' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'CODE_WRONG' },
      },
    );
  });

  it('still rejects a banned account in dev', async () => {
    const rig = makeRig({ nodeEnv: 'development' });
    createUser(rig.h.sqlite, { phone_e164: '+dev-testuser', status: 'banned' });

    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: 'testuser', code: 'anything' },
      {
        httpStatus: 403,
        trpcCode: 'FORBIDDEN',
        auth: { code: 'ACCOUNT_DISABLED' },
      },
    );
  });
});

describe('strict OTP (nodeEnv test and production)', () => {
  it('test mode rejects an invalid phone, a missing code, and a wrong code', async () => {
    const rig = makeRig({ nodeEnv: 'test' });
    await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: 'testuser' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'INVALID_PHONE' },
      },
    );
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'NO_ACTIVE_CODE' },
      },
    );
    await requestCode(rig);
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: '000000' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'CODE_WRONG' },
      },
    );
  });

  it('production mode rejects an invalid phone and a wrong code', async () => {
    const rig = makeRig({
      nodeEnv: 'production',
      devAuth: false,
      otpPepper: 'production-test-pepper',
    });
    await expectAuthFailure(
      rig,
      'auth.requestOtp',
      { phone: 'testuser' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'INVALID_PHONE' },
      },
    );
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: CODE },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'NO_ACTIVE_CODE' },
      },
    );
    await requestCode(rig);
    await expectAuthFailure(
      rig,
      'auth.verifyOtp',
      { phone: PHONE, code: '000000' },
      {
        httpStatus: 400,
        trpcCode: 'BAD_REQUEST',
        auth: { code: 'CODE_WRONG' },
      },
    );
  });
});
