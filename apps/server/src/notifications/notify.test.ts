import { pushPayloadSchema } from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createTestDb } from '../db';
import { blocks, notifications, profiles, pushSubscriptions, users } from '../db/schema';
import { createUserWithProfile } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { FakePushTransport } from './fake-push';
import { drainPushes, notify } from './notify';

function makeClock(start = 1_780_000_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

function seedUser(
  h: ReturnType<typeof createTestDb>,
  clock: { now: () => number },
  opts: {
    displayName: string;
    isMock?: boolean;
    status?: 'active' | 'deleted' | 'suspended';
    mockVisible?: boolean;
    phone?: string;
  },
): string {
  const id = createRuntimeIds(clock).next();
  createUserWithProfile(h.sqlite, {
    id,
    phone_e164: opts.phone ?? null,
    status: opts.status ?? 'active',
    created_at: clock.now(),
  });
  if (opts.isMock) {
    h.db.update(users).set({ isMock: true }).where(eq(users.id, id)).run();
  }
  if (opts.mockVisible === false) {
    h.db.update(profiles).set({ mockVisible: false }).where(eq(profiles.userId, id)).run();
  }
  return id;
}

function addSub(
  h: ReturnType<typeof createTestDb>,
  clock: { now: () => number },
  userId: string,
  endpoint: string,
): string {
  const id = createRuntimeIds(clock).next();
  h.db
    .insert(pushSubscriptions)
    .values({
      id,
      userId,
      endpoint,
      p256dh: 'p256dh_key_value',
      auth: 'auth_secret_value',
      lastOkAt: null,
      createdAt: clock.now(),
    })
    .run();
  return id;
}

async function openStream(
  hub: EventHub,
  userId: string,
): Promise<{
  events: ServerEvent[];
  close: () => void;
}> {
  const ac = new AbortController();
  const events: ServerEvent[] = [];
  const iter = hub.subscribeUser(userId, { signal: ac.signal });
  const first = await iter.next();
  expect(first.done).toBe(false);
  void (async () => {
    for await (const tracked of iter) {
      events.push(tracked.event);
    }
  })();
  return {
    events,
    close: () => ac.abort(),
  };
}

describe('notify', () => {
  it('inserts row and publishes notification + badge when stream is open, with no push', async () => {
    const h = createTestDb();
    const clock = makeClock();
    const hub = new EventHub({ clock });
    const push = new FakePushTransport();
    const userId = seedUser(h, clock, { displayName: '小王' });
    addSub(h, clock, userId, 'https://push.example/sub-open');

    const stream = await openStream(hub, userId);
    try {
      await notify(
        { h, hub, clock, push, mockWorld: true },
        {
          userId,
          kind: 'friend.request',
          refType: 'user',
          refId: userId,
          body: '阿明 想加你好友',
        },
      );
      await drainPushes();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const rows = h.db.select().from(notifications).where(eq(notifications.userId, userId)).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.body).toBe('阿明 想加你好友');

      const notifEvent = stream.events.find((e) => e.type === 'notification');
      expect(notifEvent).toBeDefined();
      const badgeEvent = stream.events.find((e) => e.type === 'badge');
      expect(badgeEvent).toMatchObject({ type: 'badge', bell: 1 });

      expect(push.sent).toHaveLength(0);
    } finally {
      stream.close();
      h.close();
    }
  });

  it('sends one push per subscription when no stream is open, handles ok/gone, and leaks no PII', async () => {
    const h = createTestDb();
    const clock = makeClock();
    const hub = new EventHub({ clock });
    const push = new FakePushTransport();
    const userId = seedUser(h, clock, { displayName: '小王', phone: '+886912345678' });
    const actorId = seedUser(h, clock, { displayName: '阿明', phone: '+886987654321' });
    const okSubId = addSub(h, clock, userId, 'https://push.example/sub-ok');
    const goneSubId = addSub(h, clock, userId, 'https://push.example/sub-gone');

    clock.advance(5_000);
    await notify(
      { h, hub, clock, push, mockWorld: true },
      {
        userId,
        actorId,
        kind: 'request.message',
        refType: 'request',
        refId: createRuntimeIds(clock).next(),
        body: '有人傳訊息給你',
      },
    );
    await drainPushes();

    expect(push.sent).toHaveLength(2);
    for (const entry of push.sent) {
      const parsed = pushPayloadSchema.parse(entry.payload);
      const raw = JSON.stringify(parsed);
      expect(raw).not.toMatch(/\d+\.\d{4,}/);
      expect(raw).not.toContain('0912');
      expect(raw).not.toContain('0987');
      expect(raw).not.toContain(actorId);
    }

    const okRow = h.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.id, okSubId))
      .get();
    expect(okRow?.lastOkAt).toBe(clock.now());

    const goneRow = h.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.id, goneSubId))
      .get();
    expect(goneRow).toBeUndefined();
    h.close();
  });

  it('skips persona recipients, mock actors when recipient hides mock, and blocked pairs', async () => {
    const h = createTestDb();
    const clock = makeClock();
    const hub = new EventHub({ clock });
    const push = new FakePushTransport();

    const persona = seedUser(h, clock, { displayName: '阿哲', isMock: true });
    const hidesMockUser = seedUser(h, clock, { displayName: '隱身', mockVisible: false });
    const realA = seedUser(h, clock, { displayName: 'A' });
    const realB = seedUser(h, clock, { displayName: 'B' });

    h.db
      .insert(blocks)
      .values({ blockerId: realA, blockedId: realB, createdAt: clock.now() })
      .run();

    await notify(
      { h, hub, clock, push, mockWorld: true },
      { userId: persona, kind: 'friend.request', refType: 'user', refId: realA, body: 'hi' },
    );
    await notify(
      { h, hub, clock, push, mockWorld: true },
      {
        userId: hidesMockUser,
        actorId: persona,
        kind: 'friend.request',
        refType: 'user',
        refId: persona,
        body: 'hi',
      },
    );
    await notify(
      { h, hub, clock, push, mockWorld: true },
      {
        userId: realA,
        actorId: realB,
        kind: 'friend.request',
        refType: 'user',
        refId: realB,
        body: 'hi',
      },
    );
    await notify(
      { h, hub, clock, push, mockWorld: true },
      {
        userId: realB,
        actorId: realA,
        kind: 'friend.request',
        refType: 'user',
        refId: realA,
        body: 'hi',
      },
    );
    await drainPushes();

    expect(h.db.select().from(notifications).all()).toHaveLength(0);
    expect(push.sent).toHaveLength(0);
    h.close();
  });

  it('supports bell:false (push only, no notifications row)', async () => {
    const h = createTestDb();
    const clock = makeClock();
    const hub = new EventHub({ clock });
    const push = new FakePushTransport();
    const userId = seedUser(h, clock, { displayName: '小王' });
    addSub(h, clock, userId, 'https://push.example/sub-dm');

    await notify(
      { h, hub, clock, push, mockWorld: true },
      {
        userId,
        kind: 'message.dm',
        refType: 'conversation',
        refId: createRuntimeIds(clock).next(),
        body: '阿明：你好',
        tag: 'conv:123',
        bell: false,
      },
    );
    await drainPushes();

    expect(h.db.select().from(notifications).all()).toHaveLength(0);
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]?.payload.tag).toBe('conv:123');
    h.close();
  });
});
