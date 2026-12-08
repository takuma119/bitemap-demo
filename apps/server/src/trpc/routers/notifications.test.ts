import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createTestDb } from '../../db';
import { notifications, pushSubscriptions } from '../../db/schema';
import { createUserWithProfile } from '../../db/test-fixtures';
import { createRuntimeIds } from '../../ids';
import { FakePushTransport } from '../../notifications/fake-push';
import { PresenceStore } from '../../presence/store';
import { EventHub } from '../../realtime/hub';
import type { Context } from '../context';
import { appRouter } from '../root';

function makeRig(vapidPublicKey: string | null = null) {
  let now = 1_780_000_000_000;
  const clock = {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
  const h = createTestDb();
  const hub = new EventHub({ clock });
  const presence = new PresenceStore({ clock });
  const push = new FakePushTransport();

  const createUser = (displayName: string) => {
    void displayName;
    const id = createRuntimeIds(clock).next();
    createUserWithProfile(h.sqlite, { id, created_at: clock.now() });
    return id;
  };

  const callerFor = (userId: string | null) =>
    appRouter.createCaller({
      userId,
      guest: null,
      ip: '127.0.0.1',
      req: {} as Context['req'],
      res: {} as Context['res'],
      hub,
      h,
      presence,
      clock,
      mockWorld: true,
      push,
      vapidPublicKey,
    });

  return { h, hub, clock, push, createUser, callerFor };
}

async function expectCode(promise: Promise<unknown>, code: TRPCError['code']) {
  try {
    await promise;
    expect.unreachable(`expected ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe(code);
  }
}

describe('notifications router', () => {
  it('requires auth for all procedures except pushConfig', async () => {
    const rig = makeRig(null);
    const anon = rig.callerFor(null);
    const fakeId = createRuntimeIds(rig.clock).next();

    expect(await anon.notifications.pushConfig()).toEqual({ publicKey: null });
    await expectCode(anon.notifications.list(), 'UNAUTHORIZED');
    await expectCode(anon.notifications.markRead({ all: true }), 'UNAUTHORIZED');
    await expectCode(anon.notifications.markRead({ ids: [fakeId] }), 'UNAUTHORIZED');
    await expectCode(
      anon.notifications.pushSubscribe({
        subscription: {
          endpoint: 'https://push.example/anon',
          keys: { p256dh: 'k1', auth: 'a1' },
        },
      }),
      'UNAUTHORIZED',
    );
    await expectCode(
      anon.notifications.pushUnsubscribe({ endpoint: 'https://push.example/anon' }),
      'UNAUTHORIZED',
    );

    const withKey = makeRig('BTestVapidPublicKey123');
    expect(await withKey.callerFor(null).notifications.pushConfig()).toEqual({
      publicKey: 'BTestVapidPublicKey123',
    });

    rig.h.close();
    withKey.h.close();
  });

  it('paginates 55 rows as 50 + 5 newest first with no duplicates', async () => {
    const rig = makeRig();
    const userId = rig.createUser('小王');
    const ids: string[] = [];
    for (let i = 0; i < 55; i += 1) {
      rig.clock.advance(10);
      const id = createRuntimeIds(rig.clock).next();
      ids.push(id);
      rig.h.db
        .insert(notifications)
        .values({
          id,
          userId,
          kind: 'friend.request',
          refType: 'user',
          refId: userId,
          title: '好友邀請',
          body: `row ${i}`,
          readAt: null,
          createdAt: rig.clock.now(),
        })
        .run();
    }

    const caller = rig.callerFor(userId);
    const page1 = await caller.notifications.list();
    expect(page1.items).toHaveLength(50);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.items[0]?.id).toBe(ids[54]);
    expect(page1.items[0]?.href).toBe('/friends');

    const page2 = await caller.notifications.list({ cursor: page1.nextCursor! });
    expect(page2.items).toHaveLength(5);
    expect(page2.nextCursor).toBeNull();
    expect(page2.items[4]?.id).toBe(ids[0]);

    const seen = new Set([...page1.items, ...page2.items].map((item) => item.id));
    expect(seen.size).toBe(55);
    rig.h.close();
  });

  it('markRead ignores other users ids, supports all, and publishes badge', async () => {
    const rig = makeRig();
    const u1 = rig.createUser('A');
    const u2 = rig.createUser('B');

    const n1 = createRuntimeIds(rig.clock).next();
    const n2 = createRuntimeIds(rig.clock).next();
    const otherN = createRuntimeIds(rig.clock).next();
    rig.h.db
      .insert(notifications)
      .values([
        {
          id: n1,
          userId: u1,
          kind: 'friend.request',
          refType: 'user',
          refId: u2,
          title: '好友邀請',
          body: '1',
          readAt: null,
          createdAt: rig.clock.now(),
        },
        {
          id: n2,
          userId: u1,
          kind: 'friend.request',
          refType: 'user',
          refId: u2,
          title: '好友邀請',
          body: '2',
          readAt: null,
          createdAt: rig.clock.now() + 1,
        },
        {
          id: otherN,
          userId: u2,
          kind: 'friend.request',
          refType: 'user',
          refId: u1,
          title: '好友邀請',
          body: 'other',
          readAt: null,
          createdAt: rig.clock.now() + 2,
        },
      ])
      .run();

    const c1 = rig.callerFor(u1);
    const res1 = await c1.notifications.markRead({ ids: [n1, otherN] });
    expect(res1.unread).toBe(1);

    const otherRow = rig.h.db
      .select()
      .from(notifications)
      .where(eq(notifications.id, otherN))
      .get();
    expect(otherRow?.readAt).toBeNull();

    const res2 = await c1.notifications.markRead({ all: true });
    expect(res2.unread).toBe(0);
    rig.h.close();
  });

  it('pushSubscribe upserts, reassigns endpoint across users, caps at 10, and pushUnsubscribe only deletes mine', async () => {
    const rig = makeRig();
    const u1 = rig.createUser('A');
    const u2 = rig.createUser('B');
    const c1 = rig.callerFor(u1);
    const c2 = rig.callerFor(u2);

    const sharedEndpoint = 'https://push.example/shared';
    await c1.notifications.pushSubscribe({
      subscription: { endpoint: sharedEndpoint, keys: { p256dh: 'p1', auth: 'a1' } },
    });
    // Upsert by same user
    await c1.notifications.pushSubscribe({
      subscription: { endpoint: sharedEndpoint, keys: { p256dh: 'p2', auth: 'a2' } },
    });
    // Reassign to u2
    await c2.notifications.pushSubscribe({
      subscription: { endpoint: sharedEndpoint, keys: { p256dh: 'p3', auth: 'a3' } },
    });
    const row = rig.h.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, sharedEndpoint))
      .get();
    expect(row?.userId).toBe(u2);
    expect(row?.p256dh).toBe('p3');

    // u1 cannot unsubscribe u2's endpoint
    await c1.notifications.pushUnsubscribe({ endpoint: sharedEndpoint });
    expect(
      rig.h.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, sharedEndpoint))
        .get(),
    ).toBeDefined();

    // u2 can unsubscribe its own endpoint
    await c2.notifications.pushUnsubscribe({ endpoint: sharedEndpoint });
    expect(
      rig.h.db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.endpoint, sharedEndpoint))
        .get(),
    ).toBeUndefined();

    // Cap at 10 per user, dropping oldest
    for (let i = 0; i < 12; i += 1) {
      rig.clock.advance(10);
      await c1.notifications.pushSubscribe({
        subscription: {
          endpoint: `https://push.example/u1-${i}`,
          keys: { p256dh: `p${i}`, auth: `a${i}` },
        },
      });
    }
    const mine = rig.h.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, u1))
      .all();
    expect(mine).toHaveLength(10);
    const endpoints = new Set(mine.map((m) => m.endpoint));
    expect(endpoints.has('https://push.example/u1-0')).toBe(false);
    expect(endpoints.has('https://push.example/u1-1')).toBe(false);
    expect(endpoints.has('https://push.example/u1-11')).toBe(true);
    rig.h.close();
  });
});
