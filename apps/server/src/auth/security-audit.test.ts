import { createFakeClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp, sanitizeRequestUrl } from '../app';
import { SESSION_COOKIE } from './session';
import { DevSmsAdapter } from './sms';
import { createTestDb } from '../db';
import { insertRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';

const TEST_HOST = '127.0.0.1:5181';
const TEST_ORIGIN = `http://${TEST_HOST}`;

describe('WP6.4 audit unit tests', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app !== undefined) await app.close();
    }
  });

  it('R1: sanitizeRequestUrl strips input= from every /api/trpc/* URL while keeping batch=1', () => {
    const input = encodeURIComponent(
      JSON.stringify({
        '0': { lat: 24.957123, lng: 121.241987 },
        '1': { lat: 24.958456, lng: 121.242654 },
      }),
    );
    const url = `/api/trpc/meals.joinable,places.nearby?batch=1&input=${input}`;
    const sanitized = sanitizeRequestUrl(url);
    expect(sanitized).toBe('/api/trpc/meals.joinable,places.nearby?batch=1');
    expect(sanitized).not.toContain('input=');
    expect(sanitized).not.toContain('24.957');
    expect(sanitized).not.toContain('121.241');

    // Non-batched tRPC call with only input= drops the entire query string.
    expect(sanitizeRequestUrl(`/api/trpc/meals.joinable?input=${input}`)).toBe(
      '/api/trpc/meals.joinable',
    );
    // Non-tRPC URLs are untouched.
    expect(sanitizeRequestUrl('/healthz?check=1')).toBe('/healthz?check=1');
    expect(sanitizeRequestUrl(undefined)).toBeUndefined();
  });

  it('R2: DevSmsAdapter logs OTP code in dev/test and redacts it in production', async () => {
    const clock = createFakeClock(Date.UTC(2026, 4, 1, 4, 0, 0));

    const devLines: string[] = [];
    const devSms = new DevSmsAdapter({
      clock,
      nodeEnv: 'development',
      log: (line) => devLines.push(line),
    });
    await devSms.sendOtp('+886912345678', '482910');
    expect(devLines).toHaveLength(1);
    expect(devLines[0]).toContain('+886 9•• ••• 678');
    expect(devLines[0]).toContain('482910');

    const prodLines: string[] = [];
    const prodSms = new DevSmsAdapter({
      clock,
      nodeEnv: 'production',
      log: (line) => prodLines.push(line),
    });
    await prodSms.sendOtp('+886912345678', '482910');
    expect(prodLines).toHaveLength(1);
    expect(prodLines[0]).toContain('OTP sent to +886 9•• ••• 678');
    expect(prodLines[0]).not.toContain('482910');
  });

  it('safety.reports.create rejects nonexistent and deleted user targets with 404', async () => {
    const clock = createFakeClock(Date.UTC(2026, 4, 1, 4, 0, 0));
    const h = createTestDb();
    const ids = createRuntimeIds(clock);
    const app = buildApp({ db: h, clock, devAuth: true, logger: false });
    apps.push(app);

    const reporterId = ids.next();
    const deletedUserId = ids.next();
    const missingUserId = ids.next();
    const now = clock.now();

    insertRow(h.sqlite, 'users', {
      id: reporterId,
      phone_e164: '+886911111111',
      role: 'user',
      status: 'active',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });
    insertRow(h.sqlite, 'users', {
      id: deletedUserId,
      phone_e164: '+886922222222',
      role: 'user',
      status: 'deleted',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      headers: { host: TEST_HOST, 'content-type': 'application/json' },
      payload: { userId: reporterId },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookie = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    const cookie = (rawCookie ?? '').split(';')[0] ?? '';
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);

    for (const targetId of [missingUserId, deletedUserId]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/trpc/safety.reports.create',
        headers: {
          host: TEST_HOST,
          origin: TEST_ORIGIN,
          cookie,
          'content-type': 'application/json',
        },
        payload: {
          targetKind: 'user',
          targetId,
          reason: 'harass',
        },
      });
      expect(res.statusCode).toBe(404);
    }
  });
});
