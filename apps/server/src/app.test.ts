import { createFakeClock, TRPC_MAX_PARAM_LENGTH } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createTestDb } from './db';

describe('buildApp', () => {
  let app: ReturnType<typeof buildApp> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('serves GET /healthz as JSON', async () => {
    app = buildApp();

    const response = await app.inject({ method: 'GET', url: '/healthz' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('replies 404 JSON for an unknown route', async () => {
    app = buildApp();

    const response = await app.inject({ method: 'GET', url: '/nope' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ statusCode: 404 });
  });

  it('does not serve /api/dev/clock without DEV_AUTH', async () => {
    app = buildApp({ nodeEnv: 'test' });

    const response = await app.inject({
      method: 'POST',
      url: '/api/dev/clock',
      payload: { offsetMs: 60_000 },
    });

    expect(response.statusCode).toBe(404);
  });

  it('does not serve /api/dev/presence/reset without DEV_AUTH', async () => {
    app = buildApp({ nodeEnv: 'test' });

    const response = await app.inject({ method: 'POST', url: '/api/dev/presence/reset' });

    expect(response.statusCode).toBe(404);
  });

  it('does not serve /api/dev/role or /api/dev/seed-moderation without DEV_AUTH', async () => {
    app = buildApp({ nodeEnv: 'test' });

    const roleRes = await app.inject({
      method: 'POST',
      url: '/api/dev/role',
      payload: { userId: 'u1', role: 'admin' },
    });
    expect(roleRes.statusCode).toBe(404);

    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/dev/seed-moderation',
      payload: { userId: 'u1', placeId: 'p1' },
    });
    expect(seedRes.statusCode).toBe(404);
  });

  it('empties the presence store through /api/dev/presence/reset', async () => {
    const base = createFakeClock(1_800_000_000_000);
    app = buildApp({
      clock: base,
      devAuth: true,
      nodeEnv: 'test',
      cookieSecure: false,
      logger: false,
    });

    const host = '127.0.0.1:5181';
    const headers = { host, origin: `http://${host}`, 'content-type': 'application/json' };
    const signedIn = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers,
      payload: { userId: 'user-presence-reset' },
    });
    const raw = signedIn.headers['set-cookie'];
    const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const cookie = cookies.find((value) => value.startsWith('bm_sid='))?.split(';')[0] ?? '';
    expect(cookie).not.toBe('');

    const update = () =>
      app?.inject({
        method: 'POST',
        url: '/api/trpc/presence.update',
        headers: { ...headers, cookie },
        payload: { lat: 24.957228, lng: 121.240428, accuracy: 12, at: base.now() },
      });

    expect((await update())?.statusCode).toBe(200);

    const reset = await app.inject({
      method: 'POST',
      url: '/api/dev/presence/reset',
      headers,
      payload: {},
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toEqual({ ok: true });

    // The stored fix (and its rate limit) is gone, so the same instant accepts.
    expect((await update())?.statusCode).toBe(200);
  });

  it('creates a profile stub for a new synthetic user when asked', async () => {
    const h = createTestDb();
    const devApp = buildApp({
      clock: createFakeClock(1_800_000_000_000),
      db: h,
      devAuth: true,
      nodeEnv: 'test',
      cookieSecure: false,
      logger: false,
    });

    try {
      const host = '127.0.0.1:5181';
      const response = await devApp.inject({
        method: 'POST',
        url: '/api/dev/session',
        headers: { host, origin: `http://${host}`, 'content-type': 'application/json' },
        payload: { userId: 'user-profile-stub', profile: true },
      });
      expect(response.statusCode).toBe(200);

      const row = h.sqlite
        .prepare('SELECT COUNT(*) AS n FROM profiles WHERE user_id = ?')
        .get('user-profile-stub') as { n: number };
      expect(row.n).toBe(1);
    } finally {
      await devApp.close();
      h.close();
    }
  });

  it('creates no profile stub for a new synthetic user by default', async () => {
    const h = createTestDb();
    const devApp = buildApp({
      clock: createFakeClock(1_800_000_000_000),
      db: h,
      devAuth: true,
      nodeEnv: 'test',
      cookieSecure: false,
      logger: false,
    });

    try {
      const host = '127.0.0.1:5181';
      const response = await devApp.inject({
        method: 'POST',
        url: '/api/dev/session',
        headers: { host, origin: `http://${host}`, 'content-type': 'application/json' },
        payload: { userId: 'user-profile-none' },
      });
      expect(response.statusCode).toBe(200);

      const row = h.sqlite
        .prepare('SELECT COUNT(*) AS n FROM profiles WHERE user_id = ?')
        .get('user-profile-none') as { n: number };
      expect(row.n).toBe(0);
    } finally {
      await devApp.close();
      h.close();
    }
  });

  it('serves a batched tRPC query whose path segment is longer than 100 chars', async () => {
    app = buildApp({ devAuth: true, nodeEnv: 'test', cookieSecure: false, logger: false });

    const host = '127.0.0.1:5181';
    const headers = { host, origin: `http://${host}`, 'content-type': 'application/json' };
    const signedIn = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers,
      payload: { userId: 'user-batch-path' },
    });
    const raw = signedIn.headers['set-cookie'];
    const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const cookie = cookies.find((value) => value.startsWith('bm_sid='))?.split(';')[0] ?? '';
    expect(cookie).not.toBe('');

    const procedures = [
      'friends.list',
      'friends.overview',
      'friends.incoming',
      'friends.suggestions',
      'requests.inbox',
      'conversations.badge',
    ];
    const pathSegment = procedures.join(',');
    expect(pathSegment.length).toBeGreaterThan(100);

    const response = await app.inject({
      method: 'GET',
      url: `/api/trpc/${pathSegment}?batch=1&input={}`,
      headers: { ...headers, cookie },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json<unknown[]>();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(procedures.length);

    const tooLong = await app.inject({
      method: 'GET',
      url: `/api/trpc/${'a'.repeat(TRPC_MAX_PARAM_LENGTH + 1)}?batch=1&input={}`,
      headers: { ...headers, cookie },
    });
    expect(tooLong.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('shifts the presence store clock through /api/dev/clock', async () => {
    const base = createFakeClock(1_800_000_000_000);
    app = buildApp({
      clock: base,
      devAuth: true,
      nodeEnv: 'test',
      cookieSecure: false,
      logger: false,
    });

    const host = '127.0.0.1:5181';
    const headers = { host, origin: `http://${host}`, 'content-type': 'application/json' };
    const signedIn = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers,
      payload: { userId: 'user-clock' },
    });
    const raw = signedIn.headers['set-cookie'];
    const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const cookie = cookies.find((value) => value.startsWith('bm_sid='))?.split(';')[0] ?? '';
    expect(cookie).not.toBe('');

    const update = () =>
      app?.inject({
        method: 'POST',
        url: '/api/trpc/presence.update',
        headers: { ...headers, cookie },
        payload: { lat: 24.957228, lng: 121.240428, accuracy: 12, at: base.now() },
      });

    // Same instant twice: the store rejects the second fix (one per 5 s).
    expect((await update())?.statusCode).toBe(200);
    expect((await update())?.statusCode).toBe(429);

    const shifted = await app.inject({
      method: 'POST',
      url: '/api/dev/clock',
      headers,
      payload: { offsetMs: 5_000 },
    });
    expect(shifted.statusCode).toBe(200);
    expect(shifted.json()).toEqual({ now: base.now() + 5_000 });

    // The presence store reads the shifted clock, so the next fix is accepted.
    expect((await update())?.statusCode).toBe(200);
  });
});
