import type Database from 'better-sqlite3';
import { CHAT_ERRORS, REPORTS_DAILY_LIMIT, REPORTS_RATE_WINDOW_MS } from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { insertRow } from '../../db/test-fixtures';
import { areFriends } from '../../social/relations';
import {
  addFriend,
  addMessage,
  addUser,
  closeFixtures,
  createDm,
  makeServer,
  newClientId,
  NOW,
} from './chat.fixture';

afterAll(closeFixtures);

function scalar<T>(sqlite: Database.Database, sql: string, ...args: unknown[]): T {
  return sqlite.prepare(sql).get(...args) as T;
}

describe('blocks', () => {
  for (const direction of ['a-blocks-b', 'b-blocks-a'] as const) {
    it(`hides the DM both ways and deletes the pending links (${direction})`, async () => {
      const server = makeServer();
      const a = addUser(server.h, '阿甲');
      const b = addUser(server.h, '阿乙');
      addFriend(server.h, a, b);
      const dm = createDm(server.h, a, b);
      addMessage(server.h, dm, `u:${a}`, '封鎖前');
      insertRow(server.h.sqlite, 'friend_requests', {
        id: newClientId(),
        from_user_id: a,
        to_user_id: b,
        status: 'pending',
        decided_at: null,
        created_at: NOW,
      });
      insertRow(server.h.sqlite, 'message_requests', {
        id: newClientId(),
        from_user_id: b,
        to_user_id: a,
        intent_id: null,
        body: '嗨',
        status: 'pending',
        decided_at: null,
        created_at: NOW,
      });

      const blocker = direction === 'a-blocks-b' ? a : b;
      const blocked = blocker === a ? b : a;
      const callerBlocker = server.caller(blocker);
      const callerBlocked = server.caller(blocked);

      await callerBlocker.safety.blocks.add({ userId: blocked });
      const listForBlocker = await callerBlocker.conversations.list({ limit: 50 });
      const listForBlocked = await callerBlocked.conversations.list({ limit: 50 });
      expect(listForBlocker.items.some((row) => row.id === dm)).toBe(false);
      expect(listForBlocked.items.some((row) => row.id === dm)).toBe(false);

      for (const caller of [callerBlocker, callerBlocked]) {
        await expect(caller.conversations.get({ conversationId: dm })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        });
        await expect(caller.conversations.messages({ conversationId: dm })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        });
        await expect(
          caller.conversations.send({
            conversationId: dm,
            body: '還在嗎',
            clientId: newClientId(),
          }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN', message: CHAT_ERRORS.BLOCKED });
        const other = caller === callerBlocker ? blocked : blocker;
        await expect(caller.conversations.openDm({ userId: other })).rejects.toMatchObject({
          code: 'NOT_FOUND',
        });
      }

      const friendship = scalar<{ n: number }>(
        server.h.sqlite,
        'SELECT COUNT(*) AS n FROM friendships',
      );
      expect(friendship.n).toBe(0);
      const friendRequest = scalar<{ status: string }>(
        server.h.sqlite,
        'SELECT status FROM friend_requests',
      );
      expect(friendRequest.status).toBe('cancelled');
      const messageRequest = scalar<{ status: string }>(
        server.h.sqlite,
        'SELECT status FROM message_requests',
      );
      expect(messageRequest.status).toBe('deleted');

      const blockedList = await callerBlocker.safety.blocks.list();
      expect(blockedList.items.map((row) => row.userId)).toEqual([blocked]);

      await callerBlocker.safety.blocks.remove({ userId: blocked });
      expect(
        (await callerBlocker.conversations.list({ limit: 50 })).items.some((row) => row.id === dm),
      ).toBe(true);
      expect(
        (await callerBlocked.conversations.list({ limit: 50 })).items.some((row) => row.id === dm),
      ).toBe(true);
      expect(areFriends(server.h, a, b)).toBe(false);
      expect((await callerBlocker.safety.blocks.list()).items).toEqual([]);
    });
  }

  it('rejects blocking myself', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    await expect(server.caller(a).safety.blocks.add({ userId: a })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});

describe('reports', () => {
  it('resolves the target for user and message reports', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const messageId = addMessage(server.h, dm, `u:${b}`, '檢舉我');
    const caller = server.caller(a);

    await caller.safety.reports.create({ targetKind: 'user', targetId: b, reason: 'harass' });
    await caller.safety.reports.create({
      targetKind: 'message',
      targetId: messageId,
      reason: 'scam',
    });

    const userReport = scalar<{ target_user_id: string }>(
      server.h.sqlite,
      `SELECT target_user_id FROM reports WHERE target_kind = 'user'`,
    );
    expect(userReport.target_user_id).toBe(b);
    const messageReport = scalar<{ target_user_id: string }>(
      server.h.sqlite,
      `SELECT target_user_id FROM reports WHERE target_kind = 'message'`,
    );
    expect(messageReport.target_user_id).toBe(b);
  });

  it('refuses a message report for a conversation I cannot see', async () => {
    const server = makeServer();
    const a = addUser(server.h, '阿甲');
    const b = addUser(server.h, '阿乙');
    addFriend(server.h, a, b);
    const dm = createDm(server.h, a, b);
    const messageId = addMessage(server.h, dm, `u:${b}`, '看不到');
    const stranger = addUser(server.h, '阿丙');
    await expect(
      server
        .caller(stranger)
        .safety.reports.create({ targetKind: 'message', targetId: messageId, reason: 'other' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('caps reports per reporter per rolling 24 h', async () => {
    const server = makeServer();
    const reporter = addUser(server.h, '檢舉人');
    const target = addUser(server.h, '目標');
    const caller = server.caller(reporter);
    for (let index = 0; index < REPORTS_DAILY_LIMIT; index += 1) {
      await caller.safety.reports.create({
        targetKind: 'user',
        targetId: target,
        reason: 'other',
      });
    }
    await expect(
      caller.safety.reports.create({
        targetKind: 'user',
        targetId: target,
        reason: 'other',
      }),
    ).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });

    server.clock.advance(REPORTS_RATE_WINDOW_MS + 1);
    await expect(
      caller.safety.reports.create({
        targetKind: 'user',
        targetId: target,
        reason: 'other',
      }),
    ).resolves.toEqual({ ok: true });
  });
});
