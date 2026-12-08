import cookie from '@fastify/cookie';
import { createFakeClock } from '@bitemap/shared';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { DEV_OTP_PEPPER } from '../auth/otp';
import { DbSessionStore, SESSION_COOKIE } from '../auth/session';
import { DevSmsAdapter } from '../auth/sms';
import { createTestDb } from '../db';
import { users } from '../db/schema';
import { createRuntimeIds } from '../ids';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import { createContextFactory } from './context';
import { adminProcedure, router } from './init';

const testRouter = router({
  secret: adminProcedure.query(({ ctx }) => ({ ok: true as const, userId: ctx.userId })),
});

async function setup() {
  const clock = createFakeClock(1_760_000_000_000);
  const h = createTestDb();
  const ids = createRuntimeIds(clock);
  const sessionStore = new DbSessionStore(h, clock);
  const hub = new EventHub({ clock });
  const presence = new PresenceStore({ clock });
  const sms = new DevSmsAdapter({ clock });

  const app = Fastify();
  await app.register(cookie);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: {
      router: testRouter,
      createContext: createContextFactory({
        sessionStore,
        hub,
        h,
        presence,
        clock,
        sms,
        otpPepper: DEV_OTP_PEPPER,
        otpFixedCode: null,
        cookieSecure: false,
      }),
    },
  });
  await app.ready();

  function insertUser(opts: { role: 'user' | 'admin'; status: 'active' | 'banned' }) {
    const id = ids.next();
    h.db
      .insert(users)
      .values({
        id,
        phoneE164: null,
        role: opts.role,
        status: opts.status,
        isMock: false,
        adultConfirmedAt: clock.now(),
        createdAt: clock.now(),
        deletedAt: null,
      })
      .run();
    const token = sessionStore.create(id);
    return { id, cookie: `${SESSION_COOKIE}=${token}` };
  }

  return {
    app,
    h,
    clock,
    hub,
    presence,
    insertUser,
    async close() {
      await app.close();
      h.close();
    },
  };
}

describe('adminProcedure', () => {
  it('enforces auth and active admin role', async () => {
    const ctx = await setup();
    try {
      // Anon -> 401
      const anonRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/trpc/secret',
      });
      expect(anonRes.statusCode).toBe(401);

      // Meal guest (userId null, guest non-null) -> UNAUTHORIZED (401)
      const guestCaller = testRouter.createCaller({
        userId: null,
        guest: { guestId: 'guest-1', mealId: 'meal-1' },
        ip: '127.0.0.1',
        req: {} as never,
        res: {} as never,
        hub: ctx.hub,
        h: ctx.h,
        presence: ctx.presence,
        clock: ctx.clock,
      });
      await expect(guestCaller.secret()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

      // Regular user -> 403
      const regular = ctx.insertUser({ role: 'user', status: 'active' });
      const userRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/trpc/secret',
        headers: { cookie: regular.cookie },
      });
      expect(userRes.statusCode).toBe(403);
      expect(userRes.json()).toMatchObject({ error: { message: 'admin-only' } });

      // Banned admin -> 401 or 403, never 200
      const bannedAdmin = ctx.insertUser({ role: 'admin', status: 'banned' });
      const bannedRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/trpc/secret',
        headers: { cookie: bannedAdmin.cookie },
      });
      expect([401, 403]).toContain(bannedRes.statusCode);
      expect(bannedRes.statusCode).not.toBe(200);

      // Active admin -> 200
      const admin = ctx.insertUser({ role: 'admin', status: 'active' });
      const adminRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/trpc/secret',
        headers: { cookie: admin.cookie },
      });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.json()).toMatchObject({
        result: { data: { ok: true, userId: admin.id } },
      });
    } finally {
      await ctx.close();
    }
  });
});
