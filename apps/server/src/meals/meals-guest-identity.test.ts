/**
 * WP4.2 guest identity (§8.9): every anonymous join mints its own guest token,
 * the shared link token is never a guest credential, an already-joined guest
 * joining again is idempotent, the guest cookie lives only as long as the link,
 * and friend intents respect 示範資料.
 */
import {
  GUEST_LINK_TTL_AFTER_MEET_MS,
  HOUR_MS,
  type GuestJoinOutput,
  type MealCreateInviteLinkOutput,
  type MealJoinableOutput,
  type MealView,
} from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addFriend,
  addUser,
  call,
  closeMealRigs,
  cookieFrom,
  createMeal,
  data,
  errorOf,
  makeMealRig,
  mutateRaw,
  nextId,
  queryRaw,
  setIntent,
  signIn,
  spyPublishes,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenOf(cookie: string): string {
  return cookie.slice(cookie.indexOf('=') + 1);
}

function maxAgeOf(cookieName: string, response: LightMyRequestResponse): number {
  const raw = response.headers['set-cookie'];
  const cookies =
    raw === undefined ? [] : (Array.isArray(raw) ? raw : [raw]).map((cookie) => String(cookie));
  const found = cookies.find((cookie) => cookie.startsWith(`${cookieName}=`));
  if (found === undefined) throw new Error(`response set no ${cookieName} cookie`);
  const match = /Max-Age=(\d+)/.exec(found);
  if (match === null) throw new Error(`no Max-Age on ${found}`);
  return Number(match[1]);
}

interface LinkSetup {
  hostId: string;
  hostCookie: string;
  mealId: string;
  link: MealCreateInviteLinkOutput;
}

async function makeLinkedMeal(rig: MealRig): Promise<LinkSetup> {
  const hostId = addUser(rig.h, { displayName: '主揪阿明' });
  const hostCookie = await signIn(rig, hostId);
  const meal = await createMeal(rig, hostCookie, { meetAt: NOW + 2 * HOUR_MS });
  const link = data<MealCreateInviteLinkOutput>(
    await call(rig, hostCookie, 'meals.createInviteLink', { id: meal.id }),
  );
  return { hostId, hostCookie, mealId: meal.id, link };
}

function guestRows(rig: MealRig, mealId: string): Array<{ id: string; tokenHash: string }> {
  return rig.h.sqlite
    .prepare('SELECT id, token_hash AS tokenHash FROM meal_guests WHERE meal_id = ? ORDER BY rowid')
    .all(mealId) as Array<{ id: string; tokenHash: string }>;
}

describe('guest identity per join (§8.9)', () => {
  it('mints a distinct guest and cookie for each anonymous join through one link', async () => {
    const rig = makeMealRig();
    const { mealId, link } = await makeLinkedMeal(rig);

    const first = await call(rig, null, 'guest.join', { token: link.token, nickname: '甲' });
    const second = await call(rig, null, 'guest.join', { token: link.token, nickname: '乙' });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(data<GuestJoinOutput>(first).mealId).toBe(mealId);
    expect(data<GuestJoinOutput>(second).mealId).toBe(mealId);

    const cookieA = cookieFrom(first, 'bm_gst');
    const cookieB = cookieFrom(second, 'bm_gst');
    expect(tokenOf(cookieA)).not.toBe(tokenOf(cookieB));
    expect(tokenOf(cookieA)).not.toBe(link.token);
    expect(tokenOf(cookieB)).not.toBe(link.token);

    const rows = guestRows(rig, mealId);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.id).not.toBe(rows[1]?.id);
    const linkHash = sha256Hex(link.token);
    expect(rows.map((row) => row.tokenHash)).not.toContain(linkHash);

    const joinedGuests = rig.h.sqlite
      .prepare(
        `SELECT member_key AS memberKey FROM meal_members
          WHERE meal_id = ? AND status = 'joined' AND member_key LIKE 'g:%'
          ORDER BY member_key`,
      )
      .all(mealId) as Array<{ memberKey: string }>;
    expect(joinedGuests.map((row) => row.memberKey).sort()).toEqual(
      [rows[0]?.id, rows[1]?.id].map((id) => `g:${id ?? ''}`).sort(),
    );
  });

  it('gives each guest its own ref and its own `mine` in the meal chat', async () => {
    const rig = makeMealRig();
    const { mealId, link } = await makeLinkedMeal(rig);
    const first = await call(rig, null, 'guest.join', { token: link.token, nickname: '甲' });
    const second = await call(rig, null, 'guest.join', { token: link.token, nickname: '乙' });
    const cookieA = cookieFrom(first, 'bm_gst');
    const cookieB = cookieFrom(second, 'bm_gst');

    const viewA = data<MealView>(await call(rig, cookieA, 'meals.get', { id: mealId }));
    const viewB = data<MealView>(await call(rig, cookieB, 'meals.get', { id: mealId }));
    expect(viewA.me.ref).not.toBe(viewB.me.ref);
    expect(viewA.me.isGuest).toBe(true);
    expect(viewB.me.isGuest).toBe(true);

    const body = '甲說我到了';
    const sent = await mutateRaw(rig, cookieA, 'conversations.send', {
      conversationId: viewA.conversationId,
      body,
      clientId: nextId(),
    });
    expect(sent.statusCode).toBe(200);

    const messagesA = data<{ items: Array<{ body: string; mine: boolean }> }>(
      await queryRaw(rig, cookieA, 'conversations.messages', {
        conversationId: viewA.conversationId,
      }),
    );
    const messagesB = data<{ items: Array<{ body: string; mine: boolean }> }>(
      await queryRaw(rig, cookieB, 'conversations.messages', {
        conversationId: viewB.conversationId,
      }),
    );
    expect(messagesA.items.find((item) => item.body === body)?.mine).toBe(true);
    expect(messagesB.items.find((item) => item.body === body)?.mine).toBe(false);
  });

  it('does not accept the link token itself as a guest cookie', async () => {
    const rig = makeMealRig();
    const { mealId, link } = await makeLinkedMeal(rig);

    const response = await queryRaw(rig, `bm_gst=${link.token}`, 'meals.get', { id: mealId });
    expect(response.statusCode).toBe(401);
    expect(errorOf(response).code).toBe('UNAUTHORIZED');
  });

  it('is idempotent for a guest already joined to this meal', async () => {
    const rig = makeMealRig();
    const { mealId, hostId, link } = await makeLinkedMeal(rig);
    const first = await call(rig, null, 'guest.join', { token: link.token, nickname: '甲' });
    const cookieA = cookieFrom(first, 'bm_gst');
    const before = guestRows(rig, mealId);

    const spy = spyPublishes();
    const again = await call(rig, cookieA, 'guest.join', { token: link.token, nickname: '甲' });
    expect(again.statusCode).toBe(200);
    expect(data<GuestJoinOutput>(again)).toEqual({ mealId, as: 'guest' });
    expect(guestRows(rig, mealId)).toEqual(before);
    expect(spy.entries.some((entry) => entry.event.type === 'meal.changed')).toBe(false);
    expect(spy.countFor(hostId)).toBe(0);
    spy.restore();
  });

  it('creates a new guest identity for a guest who left and joins again', async () => {
    const rig = makeMealRig();
    const { mealId, link } = await makeLinkedMeal(rig);
    const first = await call(rig, null, 'guest.join', { token: link.token, nickname: '甲' });
    const cookieA = cookieFrom(first, 'bm_gst');
    const before = guestRows(rig, mealId);

    const left = await mutateRaw(rig, cookieA, 'meals.leave', { id: mealId });
    expect(left.statusCode).toBe(200);

    const rejoin = await call(rig, cookieA, 'guest.join', { token: link.token, nickname: '甲' });
    expect(rejoin.statusCode).toBe(200);
    const cookieAgain = cookieFrom(rejoin, 'bm_gst');
    expect(tokenOf(cookieAgain)).not.toBe(tokenOf(cookieA));

    const after = guestRows(rig, mealId);
    expect(after).toHaveLength(before.length + 1);
    expect(after.some((row) => row.id === before[0]?.id)).toBe(true);
    expect(after.at(-1)?.id).not.toBe(before[0]?.id);
  });

  it('sets the cookie Max-Age to the link’s remaining life', async () => {
    const rig = makeMealRig();
    const { link } = await makeLinkedMeal(rig);

    const response = await call(rig, null, 'guest.join', { token: link.token, nickname: '甲' });
    expect(data<GuestJoinOutput>(response).as).toBe('guest');
    const meetAt = NOW + 2 * HOUR_MS;
    expect(maxAgeOf('bm_gst', response)).toBe(
      Math.ceil((meetAt + GUEST_LINK_TTL_AFTER_MEET_MS - NOW) / 1000),
    );
  });
});

describe('meals.joinable friendIntents and 示範資料 (§8.7)', () => {
  it('hides a mock friend’s intent once the viewer turns 示範資料 off', async () => {
    const rig = makeMealRig();
    const viewerId = addUser(rig.h);
    const friendId = addUser(rig.h, { displayName: '示範好友', isMock: true });
    addFriend(rig.h, viewerId, friendId);
    setIntent(rig.h, friendId, { untilAt: NOW + 2 * HOUR_MS });
    const viewerCookie = await signIn(rig, viewerId);

    const on = data<MealJoinableOutput>(
      await call(rig, viewerCookie, 'meals.joinable', { lat: GATE.lat, lng: GATE.lng }),
    );
    expect(on.friendIntents.map((intent) => intent.userId)).toContain(friendId);

    const toggle = await call(rig, viewerCookie, 'me.setMockVisible', { on: false });
    expect(toggle.statusCode).toBe(200);

    const off = data<MealJoinableOutput>(
      await call(rig, viewerCookie, 'meals.joinable', { lat: GATE.lat, lng: GATE.lng }),
    );
    expect(off.friendIntents.map((intent) => intent.userId)).not.toContain(friendId);
  });
});
