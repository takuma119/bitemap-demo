import {
  MINUTE_MS,
  NAV_ROUTE_RATE_PER_MIN,
  ROUTE_CACHE_TTL_MS,
  type LatLng,
  type NavRouteOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createTestDb } from '../../db';
import { users } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { FakeRoutingProvider } from '../../routing/fake';
import type { ProviderRoute, RouteRequest, RoutingProvider } from '../../routing/provider';

const FROM: LatLng = { lat: 24.95751, lng: 121.24101 };
const FROM_SAME_ROUNDED: LatLng = { lat: 24.95754, lng: 121.24104 };
const TO_A: LatLng = { lat: 24.9554, lng: 121.2427 };
const TO_B: LatLng = { lat: 24.9562, lng: 121.2435 };

class CountingProvider implements RoutingProvider {
  readonly name = 'counting';
  calls = 0;
  failNext = false;
  private readonly inner = new FakeRoutingProvider();

  async route(req: RouteRequest): Promise<ProviderRoute> {
    this.calls += 1;
    if (this.failNext) {
      this.failNext = false;
      throw new Error('provider down');
    }
    return this.inner.route(req);
  }
}

async function trpcNavRoute(
  app: ReturnType<typeof buildApp>,
  input: { from: LatLng; to: LatLng; placeName?: string },
  cookie?: string,
) {
  const qs = encodeURIComponent(JSON.stringify(input));
  return app.inject({
    method: 'GET',
    url: `/api/trpc/nav.route?input=${qs}`,
    headers: cookie ? { cookie } : undefined,
  });
}

describe('nav.route', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
  });

  async function setup(provider: RoutingProvider, getNow: () => number) {
    const clock = { now: getNow };
    const h = createTestDb();
    const ids = createRuntimeIds(clock);
    const userId = ids.next();
    h.db
      .insert(users)
      .values({
        id: userId,
        phoneE164: '+886900000123',
        role: 'user',
        status: 'active',
        isMock: false,
        adultConfirmedAt: clock.now(),
        createdAt: clock.now(),
      })
      .run();

    const app = buildApp({
      h,
      db: h,
      clock,
      devAuth: true,
      routing: provider,
    } as Parameters<typeof buildApp>[0]);
    apps.push(app);
    await app.ready();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      payload: { userId },
    });
    const cookie = loginRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(cookie) ? cookie[0] : cookie;
    return { app, cookieHeader: cookieHeader?.split(';')[0] ?? '' };
  }

  it('rejects anonymous callers with UNAUTHORIZED', async () => {
    const provider = new CountingProvider();
    const { app } = await setup(provider, () => 1_765_000_000_000);
    const res = await trpcNavRoute(app, { from: FROM, to: TO_A });
    expect(res.statusCode).toBe(401);
  });

  it('caches by rounded from + to for 10 min, separates different to, and populates textZh', async () => {
    let now = 1_765_000_000_000;
    const provider = new CountingProvider();
    const { app, cookieHeader } = await setup(provider, () => now);

    const r1 = await trpcNavRoute(
      app,
      { from: FROM, to: TO_A, placeName: '巷口咖哩' },
      cookieHeader,
    );
    expect(r1.statusCode).toBe(200);
    const d1 = r1.json<{ result: { data: NavRouteOutput } }>().result.data;
    expect(d1.fallback).toBe(false);
    expect(d1.steps.length).toBeGreaterThanOrEqual(2);
    for (const step of d1.steps) {
      expect(typeof step.textZh).toBe('string');
      expect(step.textZh.length).toBeGreaterThan(0);
    }
    expect(provider.calls).toBe(1);

    // Same rounded from + same to within 10 min → cached
    const r2 = await trpcNavRoute(
      app,
      { from: FROM_SAME_ROUNDED, to: TO_A, placeName: '巷口咖哩' },
      cookieHeader,
    );
    expect(r2.statusCode).toBe(200);
    expect(provider.calls).toBe(1);

    // Different to → separate provider call
    const r3 = await trpcNavRoute(app, { from: FROM, to: TO_B }, cookieHeader);
    expect(r3.statusCode).toBe(200);
    expect(provider.calls).toBe(2);

    // After 10 min → cache expired, provider called again
    now += ROUTE_CACHE_TTL_MS;
    const r4 = await trpcNavRoute(app, { from: FROM, to: TO_A }, cookieHeader);
    expect(r4.statusCode).toBe(200);
    expect(provider.calls).toBe(3);
  });

  it('returns fallback on provider failure and does not cache the fallback', async () => {
    const provider = new CountingProvider();
    provider.failNext = true;
    const { app, cookieHeader } = await setup(provider, () => 1_765_000_000_000);

    const r1 = await trpcNavRoute(
      app,
      { from: FROM, to: TO_A, placeName: '巷口咖哩' },
      cookieHeader,
    );
    expect(r1.statusCode).toBe(200);
    const d1 = r1.json<{ result: { data: NavRouteOutput } }>().result.data;
    expect(d1.fallback).toBe(true);
    expect(d1.steps[0]?.textZh).toBe('往巷口咖哩方向走');
    expect(provider.calls).toBe(1);

    // Next call retries provider and succeeds
    const r2 = await trpcNavRoute(
      app,
      { from: FROM, to: TO_A, placeName: '巷口咖哩' },
      cookieHeader,
    );
    expect(r2.statusCode).toBe(200);
    expect(r2.json<{ result: { data: NavRouteOutput } }>().result.data.fallback).toBe(false);
    expect(provider.calls).toBe(2);
  });

  it('enforces per-user rate limit of 30/min and resets the next minute', async () => {
    let now = 1_765_000_000_000;
    const provider = new CountingProvider();
    const { app, cookieHeader } = await setup(provider, () => now);

    for (let i = 0; i < NAV_ROUTE_RATE_PER_MIN; i += 1) {
      const res = await trpcNavRoute(app, { from: FROM, to: TO_A }, cookieHeader);
      expect(res.statusCode).toBe(200);
    }

    const over = await trpcNavRoute(app, { from: FROM, to: TO_A }, cookieHeader);
    expect(over.statusCode).toBe(429);

    now += MINUTE_MS;
    const afterMinute = await trpcNavRoute(app, { from: FROM, to: TO_A }, cookieHeader);
    expect(afterMinute.statusCode).toBe(200);
  });
});
