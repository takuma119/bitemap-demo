/**
 * §8.9 event acceptance tests: exactly one `meal.changed` per transition
 * recipient, the per-row extra events, the version carried, guest hub keys,
 * and the transitions that must publish nothing.
 */
import { MEAL_EXPIRE_AFTER_MEET_MS, type MealDecideNowOutput } from '@bitemap/shared';
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import {
  GATE,
  NOW,
  addFriend,
  addPlaceNear,
  addUser,
  call,
  closeMealRigs,
  createMeal,
  data,
  eventsOfType,
  fixFor,
  getDeck,
  getMeal,
  inviteAndAccept,
  joinAsGuest,
  makeMealRig,
  signIn,
  spyPublishes,
  type MealRig,
} from './meals-rig.fixture';

const KEYS = deriveAppKeys(DEV_APP_SECRET);

let spy: ReturnType<typeof spyPublishes> | null = null;

afterEach(async () => {
  spy?.restore();
  spy = null;
  await closeMealRigs();
});

function startSpy(): ReturnType<typeof spyPublishes> {
  spy = spyPublishes();
  return spy;
}

function refFor(mealId: string, memberKey: string): string {
  return createHmac('sha256', KEYS.mealRef)
    .update(`${mealId}|${memberKey}`)
    .digest('base64url')
    .slice(0, 16);
}

function versionOf(rig: MealRig, mealId: string): number {
  const row = rig.h.sqlite.prepare('SELECT version FROM meals WHERE id = ?').get(mealId) as
    { version: number } | undefined;
  if (row === undefined) throw new Error(`meal not found: ${mealId}`);
  return row.version;
}

function changedFor(
  activeSpy: ReturnType<typeof spyPublishes>,
  key: string,
  mealId: string,
): Array<{ type: 'meal.changed'; mealId: string; version: number }> {
  return eventsOfType(activeSpy, key, 'meal.changed').filter((event) => event.mealId === mealId);
}

function messagesFor(
  activeSpy: ReturnType<typeof spyPublishes>,
  key: string,
  conversationId: string,
): Array<{ type: 'message'; conversationId: string; message: { body: string; kind: string } }> {
  return eventsOfType(activeSpy, key, 'message').filter(
    (event) => event.conversationId === conversationId,
  );
}

function seedDessert(rig: MealRig, n: number): void {
  for (let index = 0; index < n; index += 1) {
    addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 40 + index * 40, category: 'dessert' });
  }
}

describe('meal events', () => {
  it('create: one meal.changed to the host and one invite per invitee', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const first = addUser(rig.h);
    const second = addUser(rig.h);
    const outsider = addUser(rig.h);
    addFriend(rig.h, host, first);
    addFriend(rig.h, host, second);
    const cookie = await signIn(rig, host);

    const activeSpy = startSpy();
    const created = await createMeal(rig, cookie, { inviteUserIds: [first, second] });
    const version = versionOf(rig, created.id);

    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    for (const invitee of [first, second]) {
      expect(eventsOfType(activeSpy, invitee, 'invite')).toHaveLength(1);
    }
    expect(eventsOfType(activeSpy, host, 'invite')).toHaveLength(0);
    expect(activeSpy.countFor(outsider)).toBe(0);
  });

  it('invite: one meal.changed to each member and one invite per new invitee', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie, {});

    const activeSpy = startSpy();
    await call(rig, cookie, 'meals.invite', { id: created.id, userIds: [friend] });
    const version = versionOf(rig, created.id);

    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(eventsOfType(activeSpy, friend, 'invite')).toHaveLength(1);
    expect(changedFor(activeSpy, friend, created.id)).toHaveLength(0);
  });

  it('accept invite: meal.changed for every member and a system join line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, {});
    await call(rig, hostCookie, 'meals.invite', { id: created.id, userIds: [friend] });
    const invites = data<{ items: Array<{ inviteId: string; mealId: string }> }>(
      await call(rig, friendCookie, 'meals.invitesForMe', {}),
    );
    const invite = invites.items.find((item) => item.mealId === created.id);
    if (invite === undefined) throw new Error('no pending invite');
    const view = await getMeal(rig, hostCookie, created.id);

    const activeSpy = startSpy();
    await call(rig, friendCookie, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'accept',
    });
    const version = versionOf(rig, created.id);

    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      const messages = messagesFor(activeSpy, userId, view.conversationId);
      expect(messages).toHaveLength(1);
      expect(messages[0]?.message).toMatchObject({ kind: 'system', body: '阿美 加入了' });
    }
  });

  it('join: meal.changed for every member and a system join line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const joiner = addUser(rig.h, { displayName: '小華' });
    addFriend(rig.h, host, joiner);
    const hostCookie = await signIn(rig, host);
    const joinerCookie = await signIn(rig, joiner);
    const created = await createMeal(rig, hostCookie, {
      openToNearby: true,
      approvalRequired: false,
    });
    const view = await getMeal(rig, hostCookie, created.id);

    const activeSpy = startSpy();
    const response = await call(rig, joinerCookie, 'meals.requestJoin', { id: created.id });
    expect(data<{ status: string }>(response).status).toBe('joined');
    const version = versionOf(rig, created.id);

    for (const userId of [host, joiner]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      expect(messagesFor(activeSpy, userId, view.conversationId)[0]?.message.body).toBe(
        '小華 加入了',
      );
    }
  });

  it('guest join: meal.changed and messages address the guest by g:<guestId>', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h, { displayName: '主揪' });
    const hostCookie = await signIn(rig, host);
    const created = await createMeal(rig, hostCookie, {});
    const view = await getMeal(rig, hostCookie, created.id);

    const activeSpy = startSpy();
    const guest = await joinAsGuest(rig, hostCookie, created.id, '訪客乙');
    const version = versionOf(rig, created.id);
    const guestKey = `g:${guest.guestId}`;

    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(changedFor(activeSpy, guestKey, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(messagesFor(activeSpy, host, view.conversationId)).toHaveLength(1);
    expect(messagesFor(activeSpy, guestKey, view.conversationId)).toHaveLength(1);
    expect(activeSpy.countFor(guest.guestId)).toBe(0);
  });

  it('approve join: meal.changed for host and requester plus a system join line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const requester = addUser(rig.h, { displayName: '阿明' });
    addFriend(rig.h, host, requester);
    const hostCookie = await signIn(rig, host);
    const requesterCookie = await signIn(rig, requester);
    const created = await createMeal(rig, hostCookie, {
      openToNearby: true,
      approvalRequired: true,
    });
    const view = await getMeal(rig, hostCookie, created.id);
    data<{ status: string }>(
      await call(rig, requesterCookie, 'meals.requestJoin', { id: created.id }),
    );

    const activeSpy = startSpy();
    const response = await call(rig, hostCookie, 'meals.approveJoin', {
      id: created.id,
      ref: refFor(created.id, `u:${requester}`),
      approve: true,
    });
    expect(response.statusCode).toBe(200);
    const version = versionOf(rig, created.id);

    for (const userId of [host, requester]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      expect(messagesFor(activeSpy, userId, view.conversationId)[0]?.message.body).toBe(
        '阿明 加入了',
      );
    }
  });

  it('leave: meal.changed for the remaining member and the leaver plus a system line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, {});
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    const view = await getMeal(rig, hostCookie, created.id);

    const activeSpy = startSpy();
    await call(rig, friendCookie, 'meals.leave', { id: created.id });
    const version = versionOf(rig, created.id);

    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
    }
    expect(messagesFor(activeSpy, host, view.conversationId)[0]?.message.body).toBe('阿美 離開了');
  });

  it('arrival accepted: meal.changed for every member plus a system arrival line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h, { displayName: '主揪' });
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const created = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
    const view = await getMeal(rig, cookie, created.id);
    rig.clock.set(meetAt);
    await fixFor(rig, cookie, GATE);

    const activeSpy = startSpy();
    const response = await call(rig, cookie, 'meals.claimArrival', { id: created.id });
    expect(data<{ accepted: boolean }>(response).accepted).toBe(true);
    const version = versionOf(rig, created.id);

    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(messagesFor(activeSpy, host, view.conversationId)[0]?.message.body).toBe('主揪 到了');
  });

  it('requestJoin with approval: one meal.changed to the host only', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const requester = addUser(rig.h);
    addFriend(rig.h, host, requester);
    const hostCookie = await signIn(rig, host);
    const requesterCookie = await signIn(rig, requester);
    const created = await createMeal(rig, hostCookie, {
      openToNearby: true,
      approvalRequired: true,
    });

    const activeSpy = startSpy();
    const response = await call(rig, requesterCookie, 'meals.requestJoin', { id: created.id });
    expect(data<{ status: string }>(response).status).toBe('requested');
    const version = versionOf(rig, created.id);

    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(activeSpy.countFor(requester)).toBe(0);
  });

  it('decline request: one meal.changed to the host and the requester', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const requester = addUser(rig.h);
    addFriend(rig.h, host, requester);
    const hostCookie = await signIn(rig, host);
    const requesterCookie = await signIn(rig, requester);
    const created = await createMeal(rig, hostCookie, {
      openToNearby: true,
      approvalRequired: true,
    });
    data<{ status: string }>(
      await call(rig, requesterCookie, 'meals.requestJoin', { id: created.id }),
    );

    const activeSpy = startSpy();
    const response = await call(rig, hostCookie, 'meals.approveJoin', {
      id: created.id,
      ref: refFor(created.id, `u:${requester}`),
      approve: false,
    });
    expect(data<{ status: string }>(response).status).toBe('declined');
    const version = versionOf(rig, created.id);

    for (const userId of [host, requester]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
    }
    expect(eventsOfType(activeSpy, requester, 'message')).toHaveLength(0);
  });

  it('decision: one meal.decided per member plus one changed and one system line', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    const deck = await getDeck(rig, hostCookie, created.id);
    const winner = deck.cards[0];
    if (winner === undefined) throw new Error('deck is empty');

    const swipe = (cookie: string, placeId: string) =>
      call(rig, cookie, 'meals.swipe', {
        id: created.id,
        placeId,
        liked: placeId === winner.placeId,
      });
    for (const card of deck.cards) await swipe(hostCookie, card.placeId);
    const lastCard = deck.cards[deck.cards.length - 1];
    if (lastCard === undefined) throw new Error('deck is empty');
    for (const card of deck.cards.slice(0, -1)) await swipe(friendCookie, card.placeId);

    const activeSpy = startSpy();
    const finalSwipe = await swipe(friendCookie, lastCard.placeId);
    expect(finalSwipe.statusCode).toBe(200);
    const version = versionOf(rig, created.id);
    const view = await getMeal(rig, hostCookie, created.id);
    expect(view.state).toBe('decided');
    expect(view.decision?.placeId).toBe(winner.placeId);

    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      const decided = eventsOfType(activeSpy, userId, 'meal.decided');
      expect(decided).toHaveLength(1);
      expect(decided[0]).toMatchObject({
        type: 'meal.decided',
        mealId: created.id,
        kind: 'unanimous',
        placeId: winner.placeId,
      });
      const messages = messagesFor(activeSpy, userId, view.conversationId);
      expect(messages).toHaveLength(1);
      expect(messages[0]?.message.body).toBe(`就吃 ${view.place?.name ?? ''}！`);
    }
  });

  it('cancel: one invite per pending invitee and one changed per member', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const member = addUser(rig.h);
    const pending = addUser(rig.h);
    for (const friend of [member, pending]) addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const memberCookie = await signIn(rig, member);
    const created = await createMeal(rig, hostCookie, { inviteUserIds: [member, pending] });
    await inviteAndAccept(rig, hostCookie, { userId: member, cookie: memberCookie }, created.id);

    const activeSpy = startSpy();
    await call(rig, hostCookie, 'meals.cancel', { id: created.id });
    const version = versionOf(rig, created.id);
    expect(eventsOfType(activeSpy, pending, 'invite')).toHaveLength(1);
    for (const userId of [host, member]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
    }
    expect(changedFor(activeSpy, pending, created.id)).toHaveLength(0);
  });

  it('invites expire: one invite per invitee and meal.changed only when one expired', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const pending = addUser(rig.h);
    addFriend(rig.h, host, pending);
    const hostCookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const created = await createMeal(rig, hostCookie, {
      meetAt,
      mode: 'fixed',
      placeId,
      inviteUserIds: [pending],
    });

    rig.clock.set(meetAt);
    const activeSpy = startSpy();
    await rig.app.jobs.runDue();
    const version = versionOf(rig, created.id);
    expect(eventsOfType(activeSpy, pending, 'invite')).toHaveLength(1);
    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    activeSpy.restore();
    spy = null;

    const quietRig = makeMealRig();
    const quietHost = addUser(quietRig.h);
    const quietCookie = await signIn(quietRig, quietHost);
    const quietPlaceId = addPlaceNear(quietRig.h, GATE, {
      dxM: 0,
      dyM: 90,
      category: 'dessert',
    });
    const quiet = await createMeal(quietRig, quietCookie, {
      meetAt,
      mode: 'fixed',
      placeId: quietPlaceId,
    });
    quietRig.clock.set(meetAt);
    const quietSpy = startSpy();
    await quietRig.app.jobs.runDue();
    expect(quietSpy.entries.filter((entry) => entry.event.type.startsWith('meal.'))).toHaveLength(
      0,
    );
    expect(versionOf(quietRig, quiet.id)).toBe(1);
  });

  it('swipe publishes only meal.changed for every member', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    const deck = await getDeck(rig, hostCookie, created.id);
    const card = deck.cards[0];
    if (card === undefined) throw new Error('deck is empty');

    const activeSpy = startSpy();
    await call(rig, hostCookie, 'meals.swipe', {
      id: created.id,
      placeId: card.placeId,
      liked: true,
    });
    const version = versionOf(rig, created.id);
    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      expect(eventsOfType(activeSpy, userId, 'meal.decided')).toHaveLength(0);
      expect(eventsOfType(activeSpy, userId, 'message')).toHaveLength(0);
    }
  });

  it('redeal publishes only meal.changed for every member', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 14);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    await getDeck(rig, hostCookie, created.id);

    const activeSpy = startSpy();
    await call(rig, hostCookie, 'meals.redeal', { id: created.id });
    const version = versionOf(rig, created.id);
    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      expect(eventsOfType(activeSpy, userId, 'meal.decided')).toHaveLength(0);
      expect(eventsOfType(activeSpy, userId, 'message')).toHaveLength(0);
    }
  });

  it('update and setEta publish only meal.changed for every member', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, {});
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);

    let activeSpy = startSpy();
    await call(rig, hostCookie, 'meals.update', { id: created.id, title: '新名字' });
    let version = versionOf(rig, created.id);
    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
    }
    activeSpy.restore();
    spy = null;

    activeSpy = startSpy();
    await call(rig, hostCookie, 'meals.setEta', { id: created.id, minutes: 12 });
    version = versionOf(rig, created.id);
    for (const userId of [host, friend]) {
      expect(changedFor(activeSpy, userId, created.id)).toEqual([
        { type: 'meal.changed', mealId: created.id, version },
      ]);
      expect(eventsOfType(activeSpy, userId, 'message')).toHaveLength(0);
    }
  });

  it('decline invite and window close publish only meal.changed', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, hostCookie, { meetAt, inviteUserIds: [friend] });
    const invites = data<{ items: Array<{ inviteId: string; mealId: string }> }>(
      await call(rig, friendCookie, 'meals.invitesForMe', {}),
    );
    const invite = invites.items.find((item) => item.mealId === created.id);
    if (invite === undefined) throw new Error('no pending invite');

    let activeSpy = startSpy();
    await call(rig, friendCookie, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'decline',
    });
    let version = versionOf(rig, created.id);
    expect(changedFor(activeSpy, host, created.id)).toEqual([
      { type: 'meal.changed', mealId: created.id, version },
    ]);
    expect(activeSpy.entries.filter((entry) => entry.event.type === 'invite')).toHaveLength(0);
    expect(activeSpy.entries.filter((entry) => entry.event.type === 'message')).toHaveLength(0);
    activeSpy.restore();
    spy = null;

    // A decided meal with no pending invites: the expiry job has nothing to do.
    const quietRig = makeMealRig();
    const quietHost = addUser(quietRig.h);
    const quietCookie = await signIn(quietRig, quietHost);
    const quietPlaceId = addPlaceNear(quietRig.h, GATE, {
      dxM: 0,
      dyM: 90,
      category: 'dessert',
    });
    const quiet = await createMeal(quietRig, quietCookie, {
      meetAt,
      mode: 'fixed',
      placeId: quietPlaceId,
    });
    quietRig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    activeSpy = startSpy();
    await quietRig.app.jobs.runDue();
    version = versionOf(quietRig, quiet.id);
    expect(changedFor(activeSpy, quietHost, quiet.id)).toEqual([
      { type: 'meal.changed', mealId: quiet.id, version },
    ]);
    expect(eventsOfType(activeSpy, quietHost, 'meal.decided')).toHaveLength(0);
    expect(eventsOfType(activeSpy, quietHost, 'message')).toHaveLength(0);
  });

  it('publishes nothing for a repeat decideNow or a repeat claimArrival', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const created = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
    data<MealDecideNowOutput>(await call(rig, cookie, 'meals.decideNow', { id: created.id }));
    rig.clock.set(meetAt);
    await fixFor(rig, cookie, GATE);
    await call(rig, cookie, 'meals.claimArrival', { id: created.id });

    const activeSpy = startSpy();
    await call(rig, cookie, 'meals.decideNow', { id: created.id });
    await call(rig, cookie, 'meals.claimArrival', { id: created.id });
    expect(activeSpy.entries).toHaveLength(0);
  });

  it('publishes nothing for an idempotent requestJoin or a rejected call', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const requester = addUser(rig.h);
    addFriend(rig.h, host, requester);
    const hostCookie = await signIn(rig, host);
    const requesterCookie = await signIn(rig, requester);
    const created = await createMeal(rig, hostCookie, {
      openToNearby: true,
      approvalRequired: true,
    });
    data<{ status: string }>(
      await call(rig, requesterCookie, 'meals.requestJoin', { id: created.id }),
    );
    const versionBefore = versionOf(rig, created.id);

    const activeSpy = startSpy();
    data<{ status: string }>(
      await call(rig, requesterCookie, 'meals.requestJoin', { id: created.id }),
    );
    const rejected = await call(rig, requesterCookie, 'meals.update', {
      id: created.id,
      title: '偷改',
    });
    expect(rejected.statusCode).toBe(404);
    expect(activeSpy.entries).toHaveLength(0);
    expect(versionOf(rig, created.id)).toBe(versionBefore);
  });

  it('publishes nothing for a no-op job', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, cookie, { meetAt });
    await call(rig, cookie, 'meals.cancel', { id: created.id });
    const before = versionOf(rig, created.id);

    const activeSpy = startSpy();
    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    await rig.app.jobs.runDue();
    expect(activeSpy.entries.filter((entry) => entry.event.type.startsWith('meal.'))).toHaveLength(
      0,
    );
    expect(versionOf(rig, created.id)).toBe(before);
  });

  it('a lost deadline race publishes one set of events', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, hostCookie, { meetAt, foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    rig.clock.set(meetAt);

    const activeSpy = startSpy();
    await Promise.all([
      rig.app.jobs.runDue(),
      call(rig, hostCookie, 'meals.decideNow', { id: created.id }),
    ]);

    for (const userId of [host, friend]) {
      expect(eventsOfType(activeSpy, userId, 'meal.decided')).toHaveLength(1);
      expect(eventsOfType(activeSpy, userId, 'meal.changed')).toHaveLength(1);
      expect(eventsOfType(activeSpy, userId, 'message')).toHaveLength(1);
    }
  });
});
