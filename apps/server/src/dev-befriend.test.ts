import { createFakeClock } from '@bitemap/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createTestDb, type DbHandle } from './db';
import { createUserWithProfile } from './db/test-fixtures';

const NOW = 1_800_000_000_000;

const apps: FastifyInstance[] = [];
const handles: DbHandle[] = [];

afterEach(async () => {
  for (const app of apps) await app.close();
  for (const h of handles) if (h.sqlite.open) h.close();
  apps.length = 0;
  handles.length = 0;
});

function makeDb(): DbHandle {
  const h = createTestDb();
  handles.push(h);
  return h;
}

function makeApp(h: DbHandle, devAuth: boolean): FastifyInstance {
  const app = buildApp({ devAuth, db: h, clock: createFakeClock(NOW) });
  apps.push(app);
  return app;
}

/** The single friendship row, or undefined. */
function friendship(
  h: DbHandle,
): { user_low: string; user_high: string; created_at: number } | undefined {
  return h.sqlite.prepare('SELECT user_low, user_high, created_at FROM friendships').get() as
    { user_low: string; user_high: string; created_at: number } | undefined;
}

describe('/api/dev/befriend', () => {
  it('does not exist without DEV_AUTH', async () => {
    const h = makeDb();
    const a = createUserWithProfile(h.sqlite);
    const b = createUserWithProfile(h.sqlite);
    const response = await makeApp(h, false).inject({
      method: 'POST',
      url: '/api/dev/befriend',
      payload: { a, b },
    });
    expect(response.statusCode).toBe(404);
    expect(friendship(h)).toBeUndefined();
  });

  it('creates the friendship once, ordered, and is idempotent', async () => {
    const h = makeDb();
    const a = createUserWithProfile(h.sqlite);
    const b = createUserWithProfile(h.sqlite);
    const app = makeApp(h, true);

    const first = await app.inject({
      method: 'POST',
      url: '/api/dev/befriend',
      payload: { a: b, b: a, ageMs: 60_000 },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true });
    const row = friendship(h);
    expect(row).toEqual({
      user_low: a < b ? a : b,
      user_high: a < b ? b : a,
      created_at: NOW - 60_000,
    });

    const second = await app.inject({
      method: 'POST',
      url: '/api/dev/befriend',
      payload: { a, b },
    });
    expect(second.statusCode).toBe(200);
    expect(friendship(h)?.created_at).toBe(NOW - 60_000);
    expect(h.sqlite.prepare('SELECT count(*) AS n FROM friendships').get()).toEqual({ n: 1 });
  });
});
