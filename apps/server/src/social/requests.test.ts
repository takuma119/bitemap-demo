/**
 * §6 message-request acceptance tests (`rules.md` §6, `data-and-api.md` §2
 * `requests`). A ghost is visible only through the same privacy engine the map
 * uses: anon, a 10–15 minute old fix in daytime, outside any home zone, plus
 * an active `nearby` intent. Fixes enter only through `presence.update`.
 */
import {
  MESSAGE_REQUEST_COOLDOWN_MS,
  REQUEST_ERRORS,
  addDays,
  taipeiDay,
  taipeiTimeAt,
  type BadgeOutput,
  type FoodKey,
  type RequestInboxOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addMessageRequest,
  addUser,
  aliasFor,
  closeRigs,
  enterFix,
  eventsOfType,
  expectTrpcError,
  ghostCard,
  ghostIdOf,
  makeRig,
  mutateRaw,
  nextId,
  queryRaw,
  readData,
  setIntent,
  signIn,
  spyPublishes,
  type Rig,
} from './social-rig.fixture';

afterEach(async () => {
  delete process.env.DEMO_SCENARIO;
  await closeRigs();
});

function sendRequest(
  rig: Rig,
  cookie: string,
  ghostId: string,
  body: string,
): ReturnType<typeof mutateRaw> {
  return mutateRaw(rig, cookie, 'requests.send', { ghostId, body });
}

function fetchInbox(rig: Rig, cookie: string): Promise<RequestInboxOutput> {
  return queryRaw(rig, cookie, 'requests.inbox').then((response) =>
    readData<RequestInboxOutput>(response),
  );
}

function acceptRequest(rig: Rig, cookie: string, id: string) {
  return mutateRaw(rig, cookie, 'requests.accept', { id });
}

function removeRequest(rig: Rig, cookie: string, id: string) {
  return mutateRaw(rig, cookie, 'requests.remove', { id });
}

interface GhostSubject {
  id: string;
  cookie: string;
  intentId: string | null;
}

/**
 * A user who can become a visible ghost: signed in, plus (by default) a
 * `nearby` intent. The caller enters the fix and advances the clock so the
 * stranger delay elapses.
 */
async function ghostSubject(
  rig: Rig,
  opts: {
    displayName?: string;
    foodKey?: FoodKey;
    audience?: 'nearby' | 'friends';
    intent?: boolean;
    untilAt?: number;
  } = {},
): Promise<GhostSubject> {
  const id = addUser(rig.h, { displayName: opts.displayName ?? '食靈' });
  const cookie = await signIn(rig, id);
  const intentId =
    opts.intent === false
      ? null
      : setIntent(rig.h, id, {
          foodKey: opts.foodKey ?? 'ramen',
          untilAt: opts.untilAt ?? rig.clock.now() + 2 * 3_600_000,
          ...(opts.audience === undefined ? {} : { audience: opts.audience }),
          at: rig.clock.now(),
        });
  return { id, cookie, intentId };
}

async function senderRig(): Promise<{ rig: Rig; sender: string; cookie: string }> {
  const rig = makeRig();
  const sender = addUser(rig.h, { displayName: '寄件人' });
  const cookie = await signIn(rig, sender);
  return { rig, sender, cookie };
}

describe('§6 requests.send validation', () => {
  it('accepts a trimmed 80-character body and rejects 81 or blank', async () => {
    const { rig, cookie } = await senderRig();
    const subject = await ghostSubject(rig);
    expect((await enterFix(rig, subject.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    const ghostId = ghostIdOf(rig, subject.id);
    expect((await ghostCard(rig, cookie, ghostId)).statusCode).toBe(200);

    expectTrpcError(await sendRequest(rig, cookie, ghostId, 'x'.repeat(81)), 'BAD_REQUEST');
    expectTrpcError(await sendRequest(rig, cookie, ghostId, '   '), 'BAD_REQUEST');
    expectTrpcError(await sendRequest(rig, cookie, ghostId, ''), 'BAD_REQUEST');

    expect(readData<{ ok: true }>(await sendRequest(rig, cookie, ghostId, 'y'.repeat(80)))).toEqual(
      { ok: true },
    );
  });

  it('rejects an unknown ghost and a ghost that is not visible right now', async () => {
    const { rig, cookie } = await senderRig();
    const hidden = await ghostSubject(rig, { displayName: '隱身' });
    const noFix = addUser(rig.h, { displayName: '沒訊號' });
    // The hidden user has a fix, but mode hidden keeps it off the map.
    rig.h.sqlite
      .prepare('UPDATE profiles SET visibility = ? WHERE user_id = ?')
      .run('hidden', hidden.id);
    expect((await enterFix(rig, hidden.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    expectTrpcError(
      await sendRequest(rig, cookie, 'AAAAAAAAAAAAAAAA', '嗨'),
      'NOT_FOUND',
      REQUEST_ERRORS.notFound,
    );
    expectTrpcError(
      await sendRequest(rig, cookie, ghostIdOf(rig, hidden.id), '嗨'),
      'NOT_FOUND',
      REQUEST_ERRORS.notFound,
    );
    expectTrpcError(
      await sendRequest(rig, cookie, ghostIdOf(rig, noFix), '嗨'),
      'NOT_FOUND',
      REQUEST_ERRORS.notFound,
    );
  });

  it('rejects a visible ghost with no visible intent, in every form', async () => {
    const { rig, cookie } = await senderRig();
    const noIntent = await ghostSubject(rig, { intent: false });
    const ended = await ghostSubject(rig);
    const expired = await ghostSubject(rig, { untilAt: NOW - 1 });
    const friendsOnly = await ghostSubject(rig, { audience: 'friends' });

    rig.h.sqlite.prepare('UPDATE intents SET ended_at = ? WHERE id = ?').run(NOW, ended.intentId);

    for (const subject of [noIntent, ended, expired, friendsOnly]) {
      expect((await enterFix(rig, subject.cookie, GATE)).statusCode).toBe(200);
    }
    rig.clock.advance(11 * 60_000);

    for (const subject of [noIntent, ended, expired, friendsOnly]) {
      expect((await ghostCard(rig, cookie, ghostIdOf(rig, subject.id))).statusCode).toBe(200);
      expectTrpcError(
        await sendRequest(rig, cookie, ghostIdOf(rig, subject.id), '想約飯'),
        'FORBIDDEN',
        REQUEST_ERRORS.noIntent,
      );
    }
  });

  it('allows 10 sends per Taipei day and rejects the 11th until the next day', async () => {
    const { rig, cookie } = await senderRig();
    const subjects: GhostSubject[] = [];
    for (let index = 0; index < 12; index += 1) {
      const subject = await ghostSubject(rig, { displayName: `對象${index + 1}` });
      expect((await enterFix(rig, subject.cookie, GATE)).statusCode).toBe(200);
      subjects.push(subject);
    }
    rig.clock.advance(11 * 60_000);

    for (let index = 0; index < 10; index += 1) {
      const subject = subjects[index];
      if (subject === undefined) throw new Error('missing subject');
      expect(
        readData<{ ok: true }>(
          await sendRequest(rig, cookie, ghostIdOf(rig, subject.id), `第 ${index + 1} 則`),
        ),
      ).toEqual({ ok: true });
    }

    const eleventh = subjects[10];
    if (eleventh === undefined) throw new Error('missing subject');
    expectTrpcError(
      await sendRequest(rig, cookie, ghostIdOf(rig, eleventh.id), '第十一則'),
      'TOO_MANY_REQUESTS',
      REQUEST_ERRORS.daily,
    );

    // The next Taipei day resets the cap; the ghost and intent are re-created.
    const nextDayFixAt = taipeiTimeAt(addDays(taipeiDay(rig.clock.now()), 1), 11 * 60 + 49);
    rig.clock.advance(nextDayFixAt - rig.clock.now());
    const nextDaySubject = subjects[11];
    if (nextDaySubject === undefined) throw new Error('missing subject');
    setIntent(rig.h, nextDaySubject.id, {
      at: nextDayFixAt,
      untilAt: nextDayFixAt + 2 * 3_600_000,
    });
    expect((await enterFix(rig, nextDaySubject.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookie, ghostIdOf(rig, nextDaySubject.id), '隔天再試'),
      ),
    ).toEqual({ ok: true });
  });

  it('allows only one pending request per ordered pair', async () => {
    const { rig, cookie } = await senderRig();
    const subject = await ghostSubject(rig);
    expect((await enterFix(rig, subject.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    const ghostId = ghostIdOf(rig, subject.id);

    expect(readData<{ ok: true }>(await sendRequest(rig, cookie, ghostId, '第一次'))).toEqual({
      ok: true,
    });
    expectTrpcError(
      await sendRequest(rig, cookie, ghostId, '第二次'),
      'CONFLICT',
      REQUEST_ERRORS.pending,
    );
  });
});

describe('§6 cooldown after a delete', () => {
  it('rejects until decided_at + 7 days, accepts at the boundary, per pair only', async () => {
    const rig = makeRig();
    const sender = addUser(rig.h, { displayName: '寄件人' });
    const cookieSender = await signIn(rig, sender);
    const recipient = addUser(rig.h, { displayName: '收件人' });
    const cookieRecipient = await signIn(rig, recipient);
    const other = addUser(rig.h, { displayName: '另一位' });
    const cookieOther = await signIn(rig, other);

    const requestId = addMessageRequest(rig.h, {
      from: sender,
      to: recipient,
      createdAt: NOW,
    });
    expect(readData<{ ok: true }>(await removeRequest(rig, cookieRecipient, requestId))).toEqual({
      ok: true,
    });
    const decidedAt = rig.clock.now();

    const boundaryAt = decidedAt + MESSAGE_REQUEST_COOLDOWN_MS;
    const beforeBoundary = boundaryAt - 1;
    const fixAt = boundaryAt - 14 * 60_000;
    rig.clock.advance(fixAt - rig.clock.now());
    setIntent(rig.h, recipient, { at: fixAt, untilAt: boundaryAt + 3_600_000 });
    setIntent(rig.h, other, { at: fixAt, untilAt: boundaryAt + 3_600_000 });
    expect((await enterFix(rig, cookieRecipient, GATE)).statusCode).toBe(200);
    expect((await enterFix(rig, cookieOther, GATE)).statusCode).toBe(200);

    rig.clock.advance(beforeBoundary - rig.clock.now());
    expectTrpcError(
      await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient), '七天內'),
      'FORBIDDEN',
      REQUEST_ERRORS.cooldown,
    );
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, other), '換一位就好'),
      ),
    ).toEqual({ ok: true });

    rig.clock.advance(1);
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient), '滿七天'),
      ),
    ).toEqual({ ok: true });
  });
});

describe('§6 requests.accept', () => {
  it('creates the friendship and DM, notifies the sender and does not start a cooldown', async () => {
    const { rig, sender, cookie: cookieSender } = await senderRig();
    const recipient = await ghostSubject(rig, { displayName: '收件人' });
    expect((await enterFix(rig, recipient.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    const body = '要不要一起吃拉麵';
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient.id), body),
      ),
    ).toEqual({ ok: true });
    const inbox = await fetchInbox(rig, recipient.cookie);
    const request = inbox.items[0];
    if (request === undefined) throw new Error('request missing from inbox');

    const spy = spyPublishes();
    const accepted = readData<{ conversationId: string }>(
      await acceptRequest(rig, recipient.cookie, request.id),
    );

    const [low, high] = sender < recipient.id ? [sender, recipient.id] : [recipient.id, sender];
    const friendship = rig.h.sqlite
      .prepare('SELECT source FROM friendships WHERE user_low = ? AND user_high = ?')
      .get(low, high) as { source: string } | undefined;
    expect(friendship?.source).toBe('message_request');

    const messages = readData<{
      items: Array<{ body: string; senderKey: string | null; mine: boolean }>;
    }>(
      await queryRaw(rig, recipient.cookie, 'conversations.messages', {
        conversationId: accepted.conversationId,
      }),
    );
    expect(messages.items[0]).toMatchObject({ body, senderKey: `u:${sender}`, mine: false });

    const recipientList = readData<{ items: Array<{ id: string; title: string }> }>(
      await queryRaw(rig, recipient.cookie, 'conversations.list', {}),
    );
    expect(recipientList.items.find((item) => item.id === accepted.conversationId)?.title).toBe(
      '寄件人',
    );
    const senderList = readData<{ items: Array<{ id: string; title: string }> }>(
      await queryRaw(rig, cookieSender, 'conversations.list', {}),
    );
    expect(senderList.items.find((item) => item.id === accepted.conversationId)?.title).toBe(
      '收件人',
    );

    const friendEvents = eventsOfType(spy, sender, 'friend');
    expect(friendEvents.some((event) => event.kind === 'accepted')).toBe(true);

    const stranger = addUser(rig.h, { displayName: '路人' });
    const cookieStranger = await signIn(rig, stranger);
    for (const response of [
      await acceptRequest(rig, cookieStranger, request.id),
      await removeRequest(rig, cookieStranger, request.id),
      await acceptRequest(rig, cookieSender, request.id),
    ]) {
      expectTrpcError(response, 'NOT_FOUND', REQUEST_ERRORS.gone);
    }
    for (const response of [
      await acceptRequest(rig, recipient.cookie, request.id),
      await removeRequest(rig, recipient.cookie, request.id),
    ]) {
      expectTrpcError(response, 'NOT_FOUND', REQUEST_ERRORS.gone);
    }

    // Acceptance is not a delete: removing the new friendship does not start a
    // cooldown, so the same sender may request the same ghost again right away.
    expect(
      readData<{ ok: true }>(
        await mutateRaw(rig, cookieSender, 'friends.remove', { userId: recipient.id }),
      ),
    ).toEqual({ ok: true });
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient.id), '再說一次'),
      ),
    ).toEqual({ ok: true });
  });
});

describe('§6 requests.remove', () => {
  it('deletes the request, clears the badge and tells the sender nothing', async () => {
    const { rig, sender, cookie: cookieSender } = await senderRig();
    const recipient = await ghostSubject(rig, { displayName: '收件人' });
    expect((await enterFix(rig, recipient.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient.id), '嗨'),
      ),
    ).toEqual({ ok: true });

    const spy = spyPublishes();
    const inbox = await fetchInbox(rig, recipient.cookie);
    const request = inbox.items[0];
    if (request === undefined) throw new Error('request missing from inbox');
    expect(
      readData<BadgeOutput>(await queryRaw(rig, recipient.cookie, 'conversations.badge')).requests,
    ).toBe(1);

    expect(readData<{ ok: true }>(await removeRequest(rig, recipient.cookie, request.id))).toEqual({
      ok: true,
    });
    expect((await fetchInbox(rig, recipient.cookie)).items).toEqual([]);
    expect(
      readData<BadgeOutput>(await queryRaw(rig, recipient.cookie, 'conversations.badge')).requests,
    ).toBe(0);

    const row = rig.h.sqlite
      .prepare('SELECT status FROM message_requests WHERE id = ?')
      .get(request.id) as { status: string } | undefined;
    expect(row?.status).toBe('deleted');
    expect(spy.countFor(sender)).toBe(0);

    expectTrpcError(
      await removeRequest(rig, cookieSender, request.id),
      'NOT_FOUND',
      REQUEST_ERRORS.gone,
    );
    expectTrpcError(
      await removeRequest(rig, recipient.cookie, nextId()),
      'NOT_FOUND',
      REQUEST_ERRORS.gone,
    );
  });
});

describe('§6 inbox payload', () => {
  it('carries the send-day alias and creature but never the sender identity', async () => {
    const { rig, sender, cookie: cookieSender } = await senderRig();
    rig.h.sqlite
      .prepare(
        `UPDATE profiles
            SET display_name = ?, handle = ?, acc = ?, species = ?, colour = ?, hat = ?
          WHERE user_id = ?`,
      )
      .run('祕密寄件人', 'secret_handle', 'chopsticks', 'taro', 'matcha', 'ramen', sender);
    const recipient = await ghostSubject(rig, { displayName: '收件人', foodKey: 'ramen' });
    expect((await enterFix(rig, recipient.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);

    const badgeBase = readData<BadgeOutput>(
      await queryRaw(rig, recipient.cookie, 'conversations.badge'),
    );
    const spy = spyPublishes();
    const sentAt = rig.clock.now();
    const body = '一起吃拉麵嗎';
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient.id), body),
      ),
    ).toEqual({ ok: true });

    const requestEvents = eventsOfType(spy, recipient.id, 'request');
    expect(requestEvents).toHaveLength(1);
    const badgeEvents = eventsOfType(spy, recipient.id, 'badge');
    expect(badgeEvents.at(-1)?.requests).toBe(badgeBase.requests + 1);

    const listBefore = await queryRaw(rig, recipient.cookie, 'conversations.list', {});
    expect(listBefore.statusCode).toBe(200);

    // Send day 1, read day 2: the alias stays frozen at the send day.
    const nextNoon = taipeiTimeAt(addDays(taipeiDay(rig.clock.now()), 1), 12 * 60);
    rig.clock.advance(nextNoon - rig.clock.now());
    const inbox = await fetchInbox(rig, recipient.cookie);
    expect(inbox.items).toHaveLength(1);
    const item = inbox.items[0];
    if (item === undefined) throw new Error('request missing from inbox');
    expect(item.alias).toBe(aliasFor(sender, taipeiDay(sentAt)));
    expect(item.species).toBe('taro');
    expect(item.colour).toBe('matcha');
    expect(item.hat).toBe('ramen');
    expect(item.foodKey).toBe('ramen');
    expect(item.body).toBe(body);
    expect(item.createdAt).toBe(sentAt);

    const secretPieces = [sender, '祕密寄件人', 'secret_handle', 'chopsticks'];
    const payloads = [
      JSON.stringify(inbox),
      JSON.stringify(requestEvents[0]),
      JSON.stringify(badgeEvents.at(-1)),
      JSON.stringify(readData(listBefore)),
    ];
    for (const payload of payloads) {
      for (const secret of secretPieces) expect(payload).not.toContain(secret);
    }

    expect((await fetchInbox(rig, cookieSender)).items).toEqual([]);

    const senderEventsBefore = spy.countFor(sender);
    const again = await fetchInbox(rig, recipient.cookie);
    const requestId = again.items[0]?.id ?? item.id;
    expect(spy.countFor(sender)).toBe(senderEventsBefore);
    expect(readData<{ ok: true }>(await removeRequest(rig, recipient.cookie, requestId))).toEqual({
      ok: true,
    });
    expect(spy.countFor(sender)).toBe(senderEventsBefore);
  });
});

describe('§6 示範資料', () => {
  it('hides a mock sender from an inbox with 示範資料 off', async () => {
    const rig = makeRig();
    const recipient = await ghostSubject(rig, { displayName: '真收件人' });
    rig.h.sqlite
      .prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?')
      .run(recipient.id);
    const mockSender = addUser(rig.h, { displayName: '模擬寄件人', isMock: true });
    const cookieMock = await signIn(rig, mockSender);

    expect((await enterFix(rig, recipient.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieMock, ghostIdOf(rig, recipient.id), '嗨'),
      ),
    ).toEqual({ ok: true });
    expect((await fetchInbox(rig, recipient.cookie)).items).toEqual([]);

    rig.h.sqlite
      .prepare('UPDATE profiles SET mock_visible = 1 WHERE user_id = ?')
      .run(recipient.id);
    expect((await fetchInbox(rig, recipient.cookie)).items).toHaveLength(1);
  });
});

describe('§6 accept notification banner (B5)', () => {
  async function acceptFlow(accepterName: string): Promise<{
    rig: Rig;
    sender: string;
    conversationId: string;
    spy: ReturnType<typeof spyPublishes>;
  }> {
    const { rig, sender, cookie: cookieSender } = await senderRig();
    const recipient = await ghostSubject(rig, { displayName: accepterName });
    expect((await enterFix(rig, recipient.cookie, GATE)).statusCode).toBe(200);
    rig.clock.advance(11 * 60_000);
    expect(
      readData<{ ok: true }>(
        await sendRequest(rig, cookieSender, ghostIdOf(rig, recipient.id), '要不要一起吃拉麵'),
      ),
    ).toEqual({ ok: true });
    const inbox = await fetchInbox(rig, recipient.cookie);
    const request = inbox.items[0];
    if (request === undefined) throw new Error('request missing from inbox');
    const spy = spyPublishes();
    const accepted = readData<{ conversationId: string }>(
      await acceptRequest(rig, recipient.cookie, request.id),
    );
    return { rig, sender, conversationId: accepted.conversationId, spy };
  }

  function onlyAcceptNotification(
    spy: ReturnType<typeof spyPublishes>,
    sender: string,
  ): { title: string; body: string; href?: string; kind: string } {
    const events = eventsOfType(spy, sender, 'notification');
    expect(events).toHaveLength(1);
    const notification = events[0]?.notification;
    if (notification === undefined) throw new Error('notification missing');
    return notification;
  }

  it('notifies the requester with the accepter name and a DM deep link', async () => {
    const { rig, sender, conversationId, spy } = await acceptFlow('收件人');
    try {
      const notification = onlyAcceptNotification(spy, sender);
      expect(notification.title).toBe('收件人 接受了你的打招呼！');
      expect(notification.body).toBe('你們已經是好友了，去打個招呼吧！');
      expect(notification.href).toBe(`/dm?id=${conversationId}`);
      expect(notification.kind).toBe('message.dm');
      const row = rig.h.sqlite
        .prepare(
          'SELECT title, body FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
        )
        .get(sender) as { title: string; body: string } | undefined;
      expect(row).toEqual({
        title: '收件人 接受了你的打招呼！',
        body: '你們已經是好友了，去打個招呼吧！',
      });
    } finally {
      spy.restore();
    }
  });

  it('previews the demo ramen reply when 害羞的蛋餅 accepts in demo mode', async () => {
    process.env.DEMO_SCENARIO = 'on';
    const { sender, conversationId, spy } = await acceptFlow('害羞的蛋餅');
    try {
      const notification = onlyAcceptNotification(spy, sender);
      expect(notification.title).toBe('害羞的蛋餅 接受了你的打招呼！');
      expect(notification.body).toBe('好呀！我也想吃拉麵～校門口見！');
      expect(notification.href).toBe(`/dm?id=${conversationId}`);
    } finally {
      spy.restore();
    }
  });

  it('keeps the generic body for 害羞的蛋餅 when demo mode is off', async () => {
    const { sender, spy } = await acceptFlow('害羞的蛋餅');
    try {
      const notification = onlyAcceptNotification(spy, sender);
      expect(notification.title).toBe('害羞的蛋餅 接受了你的打招呼！');
      expect(notification.body).toBe('你們已經是好友了，去打個招呼吧！');
    } finally {
      spy.restore();
    }
  });
});
