/**
 * WP4.2 guest behaviour (§8.7, §8.9): invite links, public preview/join, the
 * guest cookie's scope (its one meal and that meal's chat, events.stream) and
 * meal-chat refs. Preconditions are inserted rows; every action a client takes
 * goes through HTTP.
 */
import {
  GUEST_LINK_TTL_AFTER_MEET_MS,
  MEAL_ERRORS,
  type GuestJoinOutput,
  type GuestPreviewOutput,
  type MealDeckOutput,
  type MealView,
} from '@bitemap/shared';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addBlock,
  addFriend,
  addGuest,
  addMealChat,
  addMealLink,
  addMealMemberRow,
  addMealRow,
  addUser,
  call,
  closeMealRigs,
  cookieFrom,
  data,
  errorOf,
  eventsOfType,
  makeMealRig,
  mealRefOf,
  mutateRaw,
  nextId,
  queryRaw,
  seedDeckPlaces,
  seedMealCandidates,
  signIn,
  spyPublishes,
  type MealRig,
  type PublisherSpy,
} from './meals-rig.fixture';

const spies: PublisherSpy[] = [];

function spyEvents(): PublisherSpy {
  const spy = spyPublishes();
  spies.push(spy);
  return spy;
}

afterEach(async () => {
  for (const spy of spies.splice(0)) spy.restore();
  await closeMealRigs();
});

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface MealSetup {
  mealId: string;
  hostId: string;
  hostCookie: string;
  meetAt: number;
}

/** A choosing meal with a host member, six candidates and a meal chat. */
async function makeMeal(
  rig: MealRig,
  opts: { meetAt?: number; capacity?: number; state?: MealView['state'] } = {},
): Promise<MealSetup> {
  const places = seedDeckPlaces(rig.h, GATE, 6);
  const hostId = addUser(rig.h, { displayName: '主揪阿明' });
  const meetAt = opts.meetAt ?? NOW + 60 * 60_000;
  const mealId = addMealRow(rig.h, {
    hostUserId: hostId,
    meetAt,
    capacity: opts.capacity ?? 5,
    state: opts.state === 'cancelled' ? 'cancelled' : 'choosing',
  });
  addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
  seedMealCandidates(rig.h, mealId, places);
  addMealChat(rig.h, mealId, [`u:${hostId}`]);
  const hostCookie = await signIn(rig, hostId);
  return { mealId, hostId, hostCookie, meetAt };
}

describe('meals.createInviteLink (§8.9)', () => {
  it('mints a fresh 24-byte token per call, stores only its sha256 and expires at meet_at + 3 h', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);

    const first = data<{ token: string; path: string; expiresAt: number }>(
      await call(rig, meal.hostCookie, 'meals.createInviteLink', { id: meal.mealId }),
    );
    expect(first.path).toBe(`/j/${first.token}`);
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(first.expiresAt).toBe(meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS);

    const second = data<{ token: string; path: string; expiresAt: number }>(
      await call(rig, meal.hostCookie, 'meals.createInviteLink', { id: meal.mealId }),
    );
    expect(second.token).not.toBe(first.token);

    const rows = rig.h.sqlite
      .prepare('SELECT token_hash FROM meal_links WHERE meal_id = ? ORDER BY created_at, rowid')
      .all(meal.mealId) as Array<{ token_hash: string }>;
    expect(rows.map((row) => row.token_hash)).toContain(sha256Hex(first.token));
    expect(rows.map((row) => row.token_hash)).toContain(sha256Hex(second.token));
    expect(rows.some((row) => row.token_hash === first.token)).toBe(false);
    expect(rows.some((row) => row.token_hash === second.token)).toBe(false);

    for (const token of [first.token, second.token]) {
      const preview = data<GuestPreviewOutput>(await call(rig, null, 'guest.preview', { token }));
      expect(preview.meetAt).toBe(meal.meetAt);
    }
  });
});

describe('guest.preview (§8.9)', () => {
  it('shows the host, meet time and joined member names for a live token', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);
    const friendId = addUser(rig.h, { displayName: '成員小美' });
    addMealMemberRow(rig.h, meal.mealId, { userId: friendId });
    const link = addMealLink(rig.h, meal.mealId, {
      createdBy: meal.hostId,
      expiresAt: meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS,
    });

    const preview = data<GuestPreviewOutput>(
      await call(rig, null, 'guest.preview', { token: link.token }),
    );
    expect(preview.host.name).toBe('主揪阿明');
    expect(preview.meetAt).toBe(meal.meetAt);
    expect(preview.memberNames.slice().sort()).toEqual(['主揪阿明', '成員小美'].sort());
  });

  it('rejects unknown and expired tokens but accepts one millisecond before expiry', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);
    const link = addMealLink(rig.h, meal.mealId, {
      createdBy: meal.hostId,
      expiresAt: meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS,
    });

    expect((await call(rig, null, 'guest.preview', { token: 'not-a-real-token' })).statusCode).toBe(
      404,
    );

    rig.clock.set(link.expiresAt - 1);
    expect((await call(rig, null, 'guest.preview', { token: link.token })).statusCode).toBe(200);

    rig.clock.set(link.expiresAt);
    const expired = await call(rig, null, 'guest.preview', { token: link.token });
    expect(expired.statusCode).toBe(404);
    expect(errorOf(expired)).toEqual({
      httpStatus: 404,
      code: 'NOT_FOUND',
      message: MEAL_ERRORS.GUEST_LINK_INVALID,
    });
  });

  it('rejects a cancelled meal', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig, { state: 'cancelled' });
    const link = addMealLink(rig.h, meal.mealId, {
      createdBy: meal.hostId,
      expiresAt: meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS,
    });
    const response = await call(rig, null, 'guest.preview', { token: link.token });
    expect(response.statusCode).toBe(404);
    expect(errorOf(response)).toEqual({
      httpStatus: 404,
      code: 'NOT_FOUND',
      message: MEAL_ERRORS.GUEST_LINK_INVALID,
    });
  });
});

describe('guest.join anonymous (§8.9)', () => {
  it('requires a 1–12 character nickname', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);
    const link = addMealLink(rig.h, meal.mealId, { createdBy: meal.hostId });

    const missing = await call(rig, null, 'guest.join', { token: link.token });
    expect(missing.statusCode).toBe(400);
    expect(errorOf(missing).code).toBe('BAD_REQUEST');
    expect(errorOf(missing).message).toBe(MEAL_ERRORS.GUEST_NICKNAME);

    for (const nickname of ['', '   ', '一二三四五六七八九十一二三']) {
      const response = await call(rig, null, 'guest.join', { token: link.token, nickname });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('BAD_REQUEST');
    }
  });

  it('joins as a guest, sets bm_gst and writes the guest row and member', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);
    const link = addMealLink(rig.h, meal.mealId, { createdBy: meal.hostId });

    const response = await call(rig, null, 'guest.join', {
      token: link.token,
      nickname: '小明',
    });
    const joined = data<GuestJoinOutput>(response);
    expect(joined).toEqual({ mealId: meal.mealId, as: 'guest' });

    const cookie = cookieFrom(response, 'bm_gst');
    expect(cookie.startsWith('bm_gst=')).toBe(true);
    const guestToken = cookie.slice('bm_gst='.length).split(';')[0] ?? '';

    const guest = rig.h.sqlite
      .prepare('SELECT id, nickname, token_hash FROM meal_guests WHERE meal_id = ?')
      .get(meal.mealId) as { id: string; nickname: string; token_hash: string } | undefined;
    expect(guest).toBeDefined();
    expect(guest?.nickname).toBe('小明');
    expect(guest?.token_hash).toBe(sha256Hex(guestToken));
    expect(guestToken).not.toBe(link.token);
    expect(guest?.token_hash).not.toBe(sha256Hex(link.token));

    const member = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .get(meal.mealId, `g:${guest?.id ?? ''}`) as { status: string } | undefined;
    expect(member?.status).toBe('joined');
  });

  it('refuses a full meal (capacity counts guests)', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig, { capacity: 2 });
    addGuest(rig.h, meal.mealId);
    const link = addMealLink(rig.h, meal.mealId, { createdBy: meal.hostId });

    const response = await call(rig, null, 'guest.join', {
      token: link.token,
      nickname: '小明',
    });
    expect(response.statusCode).toBe(409);
    expect(errorOf(response)).toEqual({
      httpStatus: 409,
      code: 'CONFLICT',
      message: MEAL_ERRORS.MEAL_FULL,
    });
  });
});

describe('guest.join signed in (§8.9)', () => {
  it('joins as a user member and is idempotent', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig);
    const link = addMealLink(rig.h, meal.mealId, { createdBy: meal.hostId });
    const userId = addUser(rig.h, { displayName: '加入者' });
    const cookie = await signIn(rig, userId);

    const first = data<GuestJoinOutput>(
      await call(rig, cookie, 'guest.join', { token: link.token }),
    );
    expect(first).toEqual({ mealId: meal.mealId, as: 'user' });

    const second = data<GuestJoinOutput>(
      await call(rig, cookie, 'guest.join', { token: link.token }),
    );
    expect(second).toEqual({ mealId: meal.mealId, as: 'user' });

    const rows = rig.h.sqlite
      .prepare('SELECT status FROM meal_members WHERE meal_id = ? AND member_key = ?')
      .all(meal.mealId, `u:${userId}`) as Array<{ status: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('joined');
  });

  it('answers GUEST_LINK_INVALID when either side blocks a joined member', async () => {
    const rig = makeMealRig();
    for (const direction of ['user blocks host', 'host blocks user'] as const) {
      const meal = await makeMeal(rig);
      const link = addMealLink(rig.h, meal.mealId, { createdBy: meal.hostId });
      const userId = addUser(rig.h);
      const cookie = await signIn(rig, userId);
      if (direction === 'user blocks host') {
        addBlock(rig.h, userId, meal.hostId);
      } else {
        addBlock(rig.h, meal.hostId, userId);
      }

      const response = await call(rig, cookie, 'guest.join', { token: link.token });
      expect(response.statusCode).toBe(404);
      expect(errorOf(response)).toEqual({
        httpStatus: 404,
        code: 'NOT_FOUND',
        message: MEAL_ERRORS.GUEST_LINK_INVALID,
      });
    }
  });
});

describe('guest scoping (§8.9)', () => {
  it('reaches only its own meal and that meal’s chat', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 6);

    const hostA = addUser(rig.h, { displayName: 'A 主揪' });
    const memberA = addUser(rig.h, { displayName: 'A 成員' });
    const mealA = addMealRow(rig.h, { hostUserId: hostA, meetAt: NOW + 60 * 60_000 });
    addMealMemberRow(rig.h, mealA, { userId: hostA, role: 'host' });
    addMealMemberRow(rig.h, mealA, { userId: memberA });
    seedMealCandidates(rig.h, mealA, places);
    const guest = addGuest(rig.h, mealA, { nickname: '訪客小明' });
    const chatA = addMealChat(rig.h, mealA, [`u:${hostA}`, `u:${memberA}`, guest.memberKey]);

    const hostB = addUser(rig.h, { displayName: 'B 主揪' });
    const mealB = addMealRow(rig.h, { hostUserId: hostB, meetAt: NOW + 60 * 60_000 });
    addMealMemberRow(rig.h, mealB, { userId: hostB, role: 'host' });
    const chatB = addMealChat(rig.h, mealB, [`u:${hostB}`]);

    const dmUserA = addUser(rig.h);
    const dmUserB = addUser(rig.h);
    addFriend(rig.h, dmUserA, dmUserB);
    const dmId = nextId();
    rig.h.sqlite
      .prepare(
        "INSERT INTO conversations (id, kind, meal_id, dm_key, last_message_at, created_at) VALUES (?, 'dm', NULL, ?, ?, ?)",
      )
      .run(dmId, `${[dmUserA, dmUserB].sort().join('|')}`, NOW, NOW);
    for (const userId of [dmUserA, dmUserB]) {
      rig.h.sqlite
        .prepare(
          'INSERT INTO conversation_members (conversation_id, member_key, last_read_message_id, muted, joined_at, left_at, created_at) VALUES (?, ?, NULL, 0, ?, NULL, ?)',
        )
        .run(dmId, `u:${userId}`, NOW, NOW);
    }

    const viewA = data<MealView>(await call(rig, guest.cookie, 'meals.get', { id: mealA }));
    expect(viewA.id).toBe(mealA);
    const deckA = data<MealDeckOutput>(await call(rig, guest.cookie, 'meals.deck', { id: mealA }));
    expect(deckA.cards.length).toBeGreaterThan(0);
    expect(
      (
        await call(rig, guest.cookie, 'meals.swipe', {
          id: mealA,
          placeId: places[0],
          liked: true,
        })
      ).statusCode,
    ).toBe(200);

    for (const id of [mealB]) {
      for (const path of ['meals.get', 'meals.deck'] as const) {
        const response = await call(rig, guest.cookie, path, { id });
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).message).toBe(MEAL_ERRORS.MEAL_NOT_FOUND);
      }
      const swipe = await call(rig, guest.cookie, 'meals.swipe', {
        id,
        placeId: places[0],
        liked: true,
      });
      expect(swipe.statusCode).toBe(404);
      expect(errorOf(swipe).message).toBe(MEAL_ERRORS.MEAL_NOT_FOUND);
    }

    const list = data<{ items: Array<{ id: string }> }>(
      await queryRaw(rig, guest.cookie, 'conversations.list', {}),
    );
    expect(list.items.map((item) => item.id)).toEqual([chatA]);

    for (const conversationId of [dmId, chatB]) {
      const messages = await queryRaw(rig, guest.cookie, 'conversations.messages', {
        conversationId,
      });
      expect(messages.statusCode).toBe(404);
      expect(errorOf(messages).code).toBe('NOT_FOUND');
      const send = await mutateRaw(rig, guest.cookie, 'conversations.send', {
        conversationId,
        body: '偷看',
        clientId: nextId(),
      });
      expect(send.statusCode).toBe(404);
      expect(errorOf(send).code).toBe('NOT_FOUND');
    }

    const spy = spyEvents();
    const sent = await mutateRaw(rig, guest.cookie, 'conversations.send', {
      conversationId: chatA,
      body: '我到了',
      clientId: nextId(),
    });
    expect(sent.statusCode).toBe(200);
    expect(eventsOfType(spy, hostA, 'message')).toHaveLength(1);
    expect(eventsOfType(spy, memberA, 'message')).toHaveLength(1);
    expect(eventsOfType(spy, `g:${guest.guestId}`, 'message')).toHaveLength(1);

    const snapshot = await queryRaw(rig, guest.cookie, 'presence.snapshot', {
      bbox: {
        west: GATE.lng - 0.02,
        south: GATE.lat - 0.02,
        east: GATE.lng + 0.02,
        north: GATE.lat + 0.02,
      },
    });
    expect(snapshot.statusCode).toBe(401);
    expect(errorOf(snapshot).code).toBe('UNAUTHORIZED');

    const mine = await queryRaw(rig, guest.cookie, 'meals.listMine', {});
    expect(mine.statusCode).toBe(401);
    expect(errorOf(mine).code).toBe('UNAUTHORIZED');
  });

  it('opens an event stream for a live guest cookie and rejects an expired one', async () => {
    const rig = makeMealRig();
    const meal = await makeMeal(rig, { meetAt: NOW + 60 * 60_000 });
    const guest = addGuest(rig.h, meal.mealId);

    await rig.app.listen({ host: '127.0.0.1', port: 0 });
    const address = rig.app.server.address();
    if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
    const url = `http://127.0.0.1:${address.port}/api/trpc/events.stream?input=%7B%7D`;

    const live = await readFirstEvent(url, guest.cookie);
    expect(live.status).toBe(200);
    expect(live.text).toContain('ready');

    rig.clock.set(meal.meetAt + GUEST_LINK_TTL_AFTER_MEET_MS);
    const expired = await readFirstEvent(url, guest.cookie);
    expect(expired.status).toBe(401);
  });
});

/** Reads one live SSE response until the `ready` marker (hard 8 s bound). */
async function readFirstEvent(
  url: string,
  cookie: string,
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const response = await fetch(url, {
    headers: { accept: 'text/event-stream', cookie },
    signal: controller.signal,
  });
  let text = '';
  if (response.status === 200 && response.body !== null) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const deadline = Date.now() + 5_000;
    while (!text.includes('ready') && Date.now() < deadline) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes = chunk.value as Uint8Array | undefined;
      if (bytes !== undefined) text += decoder.decode(bytes, { stream: true });
    }
    controller.abort();
  }
  clearTimeout(timer);
  return { status: response.status, text };
}

describe('meal chat refs (§8.9)', () => {
  it('identifies a stranger member by their meal ref, never u:<id>', async () => {
    const rig = makeMealRig();
    const hostId = addUser(rig.h, { displayName: '主揪' });
    const strangerId = addUser(rig.h, { displayName: '陌生人' });
    const mealId = addMealRow(rig.h, { hostUserId: hostId, meetAt: NOW + 60 * 60_000 });
    addMealMemberRow(rig.h, mealId, { userId: hostId, role: 'host' });
    addMealMemberRow(rig.h, mealId, { userId: strangerId });
    addMealChat(rig.h, mealId, [`u:${hostId}`, `u:${strangerId}`]);

    const hostCookie = await signIn(rig, hostId);
    const strangerCookie = await signIn(rig, strangerId);
    const chat = rig.h.sqlite
      .prepare('SELECT id FROM conversations WHERE meal_id = ?')
      .get(mealId) as { id: string };

    const sent = await mutateRaw(rig, strangerCookie, 'conversations.send', {
      conversationId: chat.id,
      body: '安安',
      clientId: nextId(),
    });
    expect(sent.statusCode).toBe(200);
    expect(data<{ senderKey: string }>(sent).senderKey).toBe(mealRefOf(mealId, `u:${strangerId}`));

    const page = data<{ items: Array<{ body: string; senderKey: string | null }> }>(
      await queryRaw(rig, hostCookie, 'conversations.messages', {
        conversationId: chat.id,
      }),
    );
    const message = page.items.find((item) => item.body === '安安');
    expect(message?.senderKey).toBe(mealRefOf(mealId, `u:${strangerId}`));
    expect(message?.senderKey).not.toBe(`u:${strangerId}`);
  });
});
