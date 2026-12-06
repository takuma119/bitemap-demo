import { CHAT_ERRORS, DAY_MS, HOUR_MS, fixedClock, type ChatMessage } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { createStarterPack } from '../../mock/starter-pack';
import { serverEventSchema } from '../../realtime/events';
import {
  addFriend,
  addMessage,
  addUser,
  anyPlaceId,
  closeFixtures,
  createDm,
  createMealChat,
  makeServer,
  newClientId,
  NOW,
  take,
} from './chat.fixture';

afterAll(closeFixtures);

function findMessage(items: ChatMessage[], id: string): ChatMessage {
  const row = items.find((item) => item.id === id);
  if (row === undefined) throw new Error(`message ${id} missing`);
  return row;
}

describe('conversations.send idempotency', () => {
  it('deduplicates a clientId, rejects another sender and allows another conversation', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const callerA = server.caller(a);
    const callerB = server.caller(b);

    const stream = server.hub.subscribeUser(b);
    await stream.next();

    const clientId = newClientId();
    const first = await callerA.conversations.send({ conversationId: dm, body: '嗨', clientId });
    const second = await callerA.conversations.send({ conversationId: dm, body: '嗨', clientId });
    expect(second.id).toBe(first.id);

    const rows = server.h.sqlite
      .prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?')
      .get(dm) as { n: number };
    expect(rows.n).toBe(1);

    const events = await take(stream, 2);
    const messages = events.filter((entry) => entry.event.type === 'message');
    expect(messages).toHaveLength(1);

    await expect(
      callerB.conversations.send({ conversationId: dm, body: '換我送', clientId }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: CHAT_ERRORS.CLIENT_ID_CONFLICT });

    const c = addUser(server.h, '阿丙');
    const otherDm = createDm(server.h, a, c);
    const elsewhere = await callerA.conversations.send({
      conversationId: otherDm,
      body: '另一邊',
      clientId,
    });
    expect(elsewhere.id).not.toBe(first.id);
  });
});

describe('conversations.send delivery', () => {
  it('publishes one validated message event to the peer before resolving', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);

    const stream = server.hub.subscribeUser(b);
    await stream.next();

    const sent = await server.caller(a).conversations.send({
      conversationId: dm,
      body: '晚餐吃拉麵',
      clientId: newClientId(),
    });

    const [entry] = await take(stream, 1);
    const event = serverEventSchema.parse(entry?.event);
    expect(event.type).toBe('message');
    if (event.type !== 'message') throw new Error('expected a message event');
    expect(event.message.body).toBe('晚餐吃拉麵');
    expect(event.message.senderKey).toBe(`u:${a}`);
    expect(event.message.id).toBe(sent.id);
  });
});

describe('unread counts and read pointers', () => {
  it('counts only other people, moves the pointer forward and honours mute', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const callerA = server.caller(a);
    const callerB = server.caller(b);

    const sent: ChatMessage[] = [];
    for (const body of ['一', '二', '三']) {
      server.clock.advance(1_000);
      sent.push(
        await callerB.conversations.send({ conversationId: dm, body, clientId: newClientId() }),
      );
    }
    // My own line and a system line never count.
    addMessage(server.h, dm, `u:${a}`, '我說的');
    addMessage(server.h, dm, null, '小美 到了');

    const listed = (await callerA.conversations.list({ limit: 50 })).items.find(
      (row) => row.id === dm,
    );
    expect(listed?.unread).toBe(3);
    expect((await callerA.conversations.badge()).meals).toBe(3);

    await callerA.conversations.markRead({ conversationId: dm, messageId: sent[1]!.id });
    expect(
      (await callerA.conversations.list({ limit: 50 })).items.find((row) => row.id === dm)?.unread,
    ).toBe(1);
    expect((await callerA.conversations.badge()).meals).toBe(1);

    // The pointer never moves backwards.
    await callerA.conversations.markRead({ conversationId: dm, messageId: sent[0]!.id });
    expect(
      (await callerA.conversations.list({ limit: 50 })).items.find((row) => row.id === dm)?.unread,
    ).toBe(1);

    await callerA.conversations.mute({ conversationId: dm, on: true });
    expect(
      (await callerA.conversations.list({ limit: 50 })).items.find((row) => row.id === dm)?.unread,
    ).toBe(1);
    expect((await callerA.conversations.badge()).meals).toBe(0);
  });

  it('rejects a message id from another conversation without moving the pointer', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    const c = addUser(server.h, '阿丙');
    const dm = createDm(server.h, a, b);
    const other = createDm(server.h, a, c);
    const foreign = addMessage(server.h, other, `u:${a}`, '別處');
    await expect(
      server.caller(b).conversations.markRead({ conversationId: dm, messageId: foreign }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('conversations.list', () => {
  it('sends the reader to the next page by last activity and id', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    const c = addUser(server.h, '阿丙');
    addMessage(server.h, createDm(server.h, a, b, { at: NOW - 2 * HOUR_MS }), `u:${b}`, '舊', {
      at: NOW - 2 * HOUR_MS,
    });
    const middle = createDm(server.h, a, c, { at: NOW - HOUR_MS });
    addMessage(server.h, middle, `u:${c}`, '中', { at: NOW - HOUR_MS });
    const d = addUser(server.h, '阿丁');
    const newest = createDm(server.h, a, d, { at: NOW });
    addMessage(server.h, newest, `u:${d}`, '新', { at: NOW });

    const first = await server.caller(a).conversations.list({ limit: 2 });
    expect(first.items.map((row) => row.id)).toEqual([newest, middle]);
    expect(first.nextCursor).not.toBeNull();
    const second = await server
      .caller(a)
      .conversations.list({ limit: 2, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
  });
});

describe('conversations.openDm', () => {
  it('creates one DM for friends and is idempotent', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const caller = server.caller(a);

    const first = await caller.conversations.openDm({ userId: b });
    const second = await caller.conversations.openDm({ userId: b });
    expect(second.conversationId).toBe(first.conversationId);

    const conversations = server.h.sqlite
      .prepare('SELECT COUNT(*) AS n FROM conversations WHERE dm_key IS NOT NULL')
      .get() as { n: number };
    expect(conversations.n).toBe(1);
    const members = server.h.sqlite
      .prepare('SELECT COUNT(*) AS n FROM conversation_members WHERE conversation_id = ?')
      .get(first.conversationId) as { n: number };
    expect(members.n).toBe(2);
  });

  it('refuses strangers and myself', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    const caller = server.caller(a);
    await expect(caller.conversations.openDm({ userId: b })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(caller.conversations.openDm({ userId: a })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('reopens an existing DM even after the friendship is gone', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    server.h.sqlite.prepare('DELETE FROM friendships').run();
    const opened = await server.caller(a).conversations.openDm({ userId: b });
    expect(opened.conversationId).toBe(dm);
  });
});

describe('示範資料 visibility', () => {
  it('shows and then hides the starter pack DM and meal chat', async () => {
    const server = makeServer({ seedMock: true });
    const userId = addUser(server.h, '小晴');
    const created = createStarterPack(server.h, userId, fixedClock(NOW));
    expect(created.created).toBe(true);

    const caller = server.caller(userId);
    const visible = (await caller.conversations.list({ limit: 50 })).items;
    expect(visible.some((row) => row.kind === 'dm' && row.peer?.displayName === '小美')).toBe(true);
    expect(visible.some((row) => row.kind === 'meal' && row.title.includes('四人組'))).toBe(true);

    server.h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(userId);
    expect((await caller.conversations.list({ limit: 50 })).items).toEqual([]);
  });

  it('hides mock conversations when MOCK_WORLD is off', async () => {
    const server = makeServer({ seedMock: true, mockWorld: false });
    const userId = addUser(server.h, '小晴');
    createStarterPack(server.h, userId, fixedClock(NOW));
    expect((await server.caller(userId).conversations.list({ limit: 50 })).items).toEqual([]);
  });
});

describe('conversations.get', () => {
  it('reports the plan, 剛認識 and the safety tip at their boundaries', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b, NOW - (6 * DAY_MS + 23 * HOUR_MS));
    const dm = createDm(server.h, a, b, { at: NOW - HOUR_MS });
    const placeId = anyPlaceId(server.h);
    const { mealId } = createMealChat(server.h, {
      hostId: a,
      memberIds: [b],
      state: 'decided',
      meetAt: NOW - HOUR_MS,
      placeId,
      title: '拉麵局',
    });

    const first = await server.caller(a).conversations.get({ conversationId: dm });
    expect(first.newConnection).toBe(true);
    expect(first.showSafetyTip).toBe(true);
    expect(first.plan).toMatchObject({ mealId, placeId, memberCount: 2 });

    server.h.sqlite
      .prepare('UPDATE friendships SET created_at = ?')
      .run(NOW - (7 * DAY_MS + HOUR_MS));
    expect((await server.caller(a).conversations.get({ conversationId: dm })).newConnection).toBe(
      false,
    );

    server.h.sqlite
      .prepare('UPDATE conversations SET created_at = ? WHERE id = ?')
      .run(NOW - (2 * DAY_MS + 23 * HOUR_MS), dm);
    expect((await server.caller(a).conversations.get({ conversationId: dm })).showSafetyTip).toBe(
      true,
    );
    server.h.sqlite
      .prepare('UPDATE conversations SET created_at = ? WHERE id = ?')
      .run(NOW - (3 * DAY_MS + HOUR_MS), dm);
    expect((await server.caller(a).conversations.get({ conversationId: dm })).showSafetyTip).toBe(
      false,
    );

    server.clock.set(NOW + 2 * HOUR_MS);
    expect((await server.caller(a).conversations.get({ conversationId: dm })).plan).toBeNull();
  });
});

describe('conversations.messages pagination', () => {
  it('returns 30/30/15 pages oldest-first with no gaps or repeats', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const inserted: string[] = [];
    for (let index = 0; index < 75; index += 1) {
      inserted.push(
        addMessage(server.h, dm, `u:${index % 2 === 0 ? a : b}`, `訊息 ${index}`, {
          at: NOW + index * 1_000,
        }),
      );
    }

    const caller = server.caller(a);
    const first = await caller.conversations.messages({ conversationId: dm, limit: 30 });
    expect(first.items).toHaveLength(30);
    expect(first.nextCursor).not.toBeNull();
    const second = await caller.conversations.messages({
      conversationId: dm,
      limit: 30,
      before: first.nextCursor!,
    });
    expect(second.items).toHaveLength(30);
    expect(second.nextCursor).not.toBeNull();
    const third = await caller.conversations.messages({
      conversationId: dm,
      limit: 30,
      before: second.nextCursor!,
    });
    expect(third.items).toHaveLength(15);
    expect(third.nextCursor).toBeNull();

    expect(third.items.map((row) => row.id)).toEqual(inserted.slice(0, 15));
    expect(second.items.map((row) => row.id)).toEqual(inserted.slice(15, 45));
    expect(first.items.map((row) => row.id)).toEqual(inserted.slice(45, 75));

    const allIds = [...first.items, ...second.items, ...third.items].map((row) => row.id);
    expect(new Set(allIds).size).toBe(75);
    for (const page of [first.items, second.items, third.items]) {
      const ids = page.map((row) => row.id);
      expect(ids).toEqual([...ids].sort());
    }
  });

  it('resolves sender names: 你, profiles, guests and the system', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const guestId = '01901234-5678-7abc-8def-0123456789ab';
    server.h.sqlite
      .prepare(
        `INSERT INTO meal_guests (id, meal_id, nickname, species, colour, token_hash, created_at)
         VALUES (?, ?, ?, 'pig', 'orig', 'hash', ?)`,
      )
      .run(guestId, createMealChat(server.h, { hostId: a, memberIds: [b] }).mealId, '小訪', NOW);
    addMessage(server.h, dm, `u:${a}`, '我');
    addMessage(server.h, dm, `u:${b}`, '他');
    addMessage(server.h, dm, `g:${guestId}`, '訪客');
    addMessage(server.h, dm, null, '系統');

    const items = (await server.caller(a).conversations.messages({ conversationId: dm, limit: 10 }))
      .items;
    expect(findMessage(items, items[0]!.id).senderName).toBe('你');
    expect(findMessage(items, items[1]!.id).senderName).toBe('阿乙');
    expect(findMessage(items, items[2]!.id).senderName).toBe('小訪');
    expect(findMessage(items, items[3]!.id).senderName).toBeNull();
  });
});
