import { createFakeClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { SESSION_COOKIE } from '../auth/session';
import { createTestDb } from '../db';
import { insertRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';

interface OpenStream {
  /** Resolves to `'done'` on a clean EOF or `'error'` if the stream errored/aborted. */
  closed: Promise<'done' | 'error'>;
  abort: () => void;
}

async function openSseAndWaitReady(baseUrl: string, cookie: string): Promise<OpenStream> {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/trpc/events.stream`, {
    headers: { cookie },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  const body = res.body;
  expect(body).not.toBeNull();

  const reader = (body as ReadableStream<Uint8Array>).getReader();
  // Wait for the initial chunk (ready event) so the subscription is registered on the hub.
  const first = await reader.read();
  expect(first.done).toBe(false);

  const closed = (async (): Promise<'done' | 'error'> => {
    try {
      for (;;) {
        const { done } = await reader.read();
        if (done) return 'done';
      }
    } catch {
      return 'error';
    }
  })();

  return { closed, abort: () => controller.abort() };
}

async function loginDev(baseUrl: string, userId: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/dev/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  expect(res.status).toBe(200);
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
  return cookie;
}

function waitClosed(stream: OpenStream, ms: number): Promise<'done' | 'error' | 'timeout'> {
  return Promise.race([
    stream.closed,
    new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms)),
  ]);
}

describe('WP6.4 R3: SSE streams end with the session', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app !== undefined) await app.close();
    }
  });

  it('deleteAccount via A ends B gracefully within 1 s, leaves A open, and rejects B reconnect with 401', async () => {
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

    const cookieA = await loginDev(address, userId);
    const cookieB = await loginDev(address, userId);

    const streamA = await openSseAndWaitReady(address, cookieA);
    const streamB = await openSseAndWaitReady(address, cookieB);
    try {
      const delRes = await fetch(`${address}/api/trpc/me.deleteAccount`, {
        method: 'POST',
        headers: { origin, cookie: cookieA, 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: '刪除' }),
      });
      expect(delRes.status).toBe(200);

      expect(await waitClosed(streamB, 1000)).toBe('done');
      expect(await waitClosed(streamA, 150)).toBe('timeout');
    } finally {
      streamA.abort();
      streamB.abort();
    }

    const reconnectB = await fetch(`${address}/api/trpc/events.stream`, {
      headers: { cookie: cookieB },
    });
    expect(reconnectB.status).toBe(401);
  });

  it('logout via A leaves both streams open, rejects new A stream with 401, and keeps B working', async () => {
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

    const cookieA = await loginDev(address, userId);
    const cookieB = await loginDev(address, userId);

    const streamA = await openSseAndWaitReady(address, cookieA);
    const streamB = await openSseAndWaitReady(address, cookieB);
    try {
      const logoutRes = await fetch(`${address}/api/trpc/auth.logout`, {
        method: 'POST',
        headers: { origin, cookie: cookieA, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(logoutRes.status).toBe(200);

      expect(await waitClosed(streamA, 150)).toBe('timeout');
      expect(await waitClosed(streamB, 150)).toBe('timeout');

      const reconnectA = await fetch(`${address}/api/trpc/events.stream`, {
        headers: { cookie: cookieA },
      });
      expect(reconnectA.status).toBe(401);

      const sessionB = await fetch(`${address}/api/trpc/auth.session`, {
        headers: { cookie: cookieB },
      });
      expect(sessionB.status).toBe(200);
      const bodyB = (await sessionB.json()) as { result: { data: { userId: string } | null } };
      expect(bodyB.result.data?.userId).toBe(userId);
    } finally {
      streamA.abort();
      streamB.abort();
    }
  });

  it('admin ban ends both A and B gracefully within 1 s and rejects reconnect with 401', async () => {
    const clock = createFakeClock(Date.UTC(2026, 4, 1, 4, 0, 0));
    const h = createTestDb();
    const ids = createRuntimeIds(clock);
    const app = buildApp({ db: h, clock, devAuth: true, logger: false });
    apps.push(app);

    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const origin = new URL(address).origin;

    const now = clock.now();
    const adminId = ids.next();
    insertRow(h.sqlite, 'users', {
      id: adminId,
      phone_e164: '+886955555551',
      role: 'admin',
      status: 'active',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });
    const userId = ids.next();
    insertRow(h.sqlite, 'users', {
      id: userId,
      phone_e164: '+886955555552',
      role: 'user',
      status: 'active',
      adult_confirmed_at: now,
      is_mock: 0,
      created_at: now,
    });

    const adminCookie = await loginDev(address, adminId);
    const cookieA = await loginDev(address, userId);
    const cookieB = await loginDev(address, userId);

    const streamA = await openSseAndWaitReady(address, cookieA);
    const streamB = await openSseAndWaitReady(address, cookieB);
    try {
      const banRes = await fetch(`${address}/api/trpc/admin.users.ban`, {
        method: 'POST',
        headers: { origin, cookie: adminCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, reason: 'test ban' }),
      });
      expect(banRes.status).toBe(200);

      const [resA, resB] = await Promise.all([
        waitClosed(streamA, 1000),
        waitClosed(streamB, 1000),
      ]);
      expect(resA).toBe('done');
      expect(resB).toBe('done');
    } finally {
      streamA.abort();
      streamB.abort();
    }

    const reconnectA = await fetch(`${address}/api/trpc/events.stream`, {
      headers: { cookie: cookieA },
    });
    expect(reconnectA.status).toBe(401);
  });
});
