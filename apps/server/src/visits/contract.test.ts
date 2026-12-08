import { fixedClock } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createRuntimeIds } from '../ids';
import { appRouter } from '../trpc/root';
import { INITIAL_ENGINE_STATE } from './engine';

const BASE_NOW = Date.UTC(2026, 4, 15, 4, 0, 0);

describe('WP5 Batch A contract', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) {
      await app.close();
    }
  });

  it('exposes INITIAL_ENGINE_STATE with kind none', () => {
    expect(INITIAL_ENGINE_STATE.kind).toBe('none');
  });

  it('exposes app.visits with every required method', () => {
    const app = buildApp({ clock: fixedClock(BASE_NOW) });
    apps.push(app);
    expect(typeof app.visits.onFix).toBe('function');
    expect(typeof app.visits.tickAll).toBe('function');
    expect(typeof app.visits.current).toBe('function');
    expect(typeof app.visits.visit).toBe('function');
    expect(typeof app.visits.press).toBe('function');
    expect(typeof app.visits.skip).toBe('function');
    expect(typeof app.visits.switchCandidates).toBe('function');
    expect(typeof app.visits.switchPlace).toBe('function');
    expect(typeof app.visits.comment).toBe('function');
    expect(typeof app.visits.notifyWhenCounted).toBe('function');
    expect(typeof app.visits.recover).toBe('function');
    expect(typeof app.visits.forget).toBe('function');
  });

  it('registers all WP5 Batch A tRPC procedures', () => {
    const procedures = Object.keys(appRouter._def.procedures);
    const expected = [
      'nav.route',
      'stamps.current',
      'stamps.visit',
      'stamps.press',
      'stamps.skip',
      'stamps.switchCandidates',
      'stamps.switchPlace',
      'stamps.comment',
      'stamps.notifyWhenCounted',
      'wardrobe.catalog',
      'wardrobe.buy',
      'wardrobe.equip',
      'places.photos',
      'places.removePhoto',
    ];
    for (const name of expected) {
      expect(procedures).toContain(name);
    }
  });

  it('validates presence.update with navPlaceId and returns visit: null on stub path', async () => {
    const app = buildApp({ clock: fixedClock(BASE_NOW), devAuth: true });
    apps.push(app);
    await app.ready();

    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const userId = ids.next();
    const navPlaceId = ids.next();

    const sessionRes = await app.inject({
      method: 'POST',
      url: '/api/dev/session',
      payload: { userId },
    });
    expect(sessionRes.statusCode).toBe(200);
    const cookie = sessionRes.headers['set-cookie'];
    expect(cookie).toBeDefined();
    const cookieHeader = Array.isArray(cookie) ? (cookie[0] ?? '') : (cookie ?? '');

    const res = await app.inject({
      method: 'POST',
      url: '/api/trpc/presence.update',
      headers: {
        origin: 'http://localhost',
        host: 'localhost',
        cookie: cookieHeader,
        'content-type': 'application/json',
      },
      payload: {
        lat: 24.957,
        lng: 121.241,
        accuracy: 10,
        at: BASE_NOW,
        navPlaceId,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      result: { data: { townId: string | null; inTown: boolean; visit: unknown } };
    }>();
    expect(body.result.data).toEqual({ townId: null, inTown: false, visit: null });
  });
});
