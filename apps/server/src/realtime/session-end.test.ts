import { createFakeClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { SESSION_COOKIE } from '../auth/session';
import { createTestDb } from '../db';
import { insertRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';

async function openSseAndWaitReady(
  baseUrl: string,
  cookie: string,
): Promise<{ closed: Promise<void>; abort: () => void }> {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/trpc/events.stream`, {
    headers: { cookie },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  const body = res.body;
  expect(body).not.toBeNull();

  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const closed = (async () => {
    try {
      for (;;) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // Aborted or stream closed.
    }
  })();

  return { closed, abort: () => controller.abort() };
}

describe('WP6.4 R3: SSE streams end with the session', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app !== undefined) await app.close();
    }
  });

  it('closes the stream within 1 s on me.deleteAccount and rejects reconnect with 401', async () => {
    const clock = createFakeClock(Date.UTC(2026, 4, 1, 4, 0, 0));
    const h = createTestDb();
    const ids = createRuntimeIds(clock);
    const app = buildApp({ db: h, clock, devAuth: true, logger: false });
    apps.push(app);

    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const origin = new URL(address).origin;

    const userId = ids.next();
    const now = clock.now();
    insertRow(h.sqlite, 'users', {
      id: userId,
      phone_e164: '+886933333333',
      role: 'user',
      status: 'active',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });
    insertRow(h.sqlite, 'profiles', {
      user_id: userId,
      display_name: '測試員',
      handle: 'test_r3_del',
      species: 'pig',
      colour: 'orig',
      budget_band: 'any',
      visibility: 'anon',
      total_xp: 0,
      bites_balance: 0,
      title_key: 'newbie',
      phone_searchable: 1,
      mock_visible: 1,
      demo_location_on: 0,
      clock_speed: 1,
      deck_taught: 0,
      onboarding_done_at: now,
      created_at: now,
      updated_at: now,
    });

    const loginRes = await fetch(`${address}/api/dev/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);

    const stream = await openSseAndWaitReady(address, cookie);
    try {
      const delRes = await fetch(`${address}/api/trpc/me.deleteAccount`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: '刪除' }),
      });
      expect(delRes.status).toBe(200);

      const race = await Promise.race([
        stream.closed.then(() => 'closed' as const),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000)),
      ]);
      expect(race).toBe('closed');
    } finally {
      stream.abort();
    }

    const reconnect = await fetch(`${address}/api/trpc/events.stream`, {
      headers: { cookie },
    });
    expect(reconnect.status).toBe(401);
  });

  it('closes the stream within 1 s on auth.logout and rejects reconnect with 401', async () => {
    const clock = createFakeClock(Date.UTC(2026, 4, 1, 4, 0, 0));
    const h = createTestDb();
    const ids = createRuntimeIds(clock);
    const app = buildApp({ db: h, clock, devAuth: true, logger: false });
    apps.push(app);

    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const origin = new URL(address).origin;

    const userId = ids.next();
    const now = clock.now();
    insertRow(h.sqlite, 'users', {
      id: userId,
      phone_e164: '+886944444444',
      role: 'user',
      status: 'active',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });

    const loginRes = await fetch(`${address}/api/dev/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    const stream = await openSseAndWaitReady(address, cookie);
    try {
      const logoutRes = await fetch(`${address}/api/trpc/auth.logout`, {
        method: 'POST',
        headers: { origin, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(logoutRes.status).toBe(200);

      const race = await Promise.race([
        stream.closed.then(() => 'closed' as const),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000)),
      ]);
      expect(race).toBe('closed');
    } finally {
      stream.abort();
    }

    const reconnect = await fetch(`${address}/api/trpc/events.stream`, {
      headers: { cookie },
    });
    expect(reconnect.status).toBe(401);
  });
});
