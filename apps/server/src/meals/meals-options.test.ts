import { HOUR_MS } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addUser,
  call,
  closeMealRigs,
  data,
  getMeal,
  makeMealRig,
  seedDeckPlaces,
  signIn,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

describe('independent meal options and voting', () => {
  it('retains votes while adding options and decides from votes without swiping', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 8);
    const cookie = await signIn(rig, addUser(rig.h));
    const created = data<{ id: string }>(
      await call(rig, cookie, 'meals.create', {
        meetAt: NOW + HOUR_MS,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        mode: 'swipe',
        candidatePlaceIds: places.slice(0, 7),
        foodKeys: [],
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
      }),
    );
    expect((await getMeal(rig, cookie, created.id)).options).toHaveLength(7);
    expect(
      (await call(rig, cookie, 'meals.vote', { id: created.id, placeId: places[6], liked: true }))
        .statusCode,
    ).toBe(200);
    expect(
      (await call(rig, cookie, 'meals.vote', { id: created.id, placeId: places[6], liked: true }))
        .statusCode,
    ).toBe(200);
    expect(
      (await call(rig, cookie, 'meals.addOption', { id: created.id, placeId: places[7] }))
        .statusCode,
    ).toBe(200);
    const view = await getMeal(rig, cookie, created.id);
    expect(view.options).toHaveLength(8);
    expect(view.options.find((option) => option.placeId === places[6])).toMatchObject({
      votes: 1,
      myVote: true,
    });
    expect(view.deck.doneCount).toBe(0);
    expect((await call(rig, cookie, 'meals.decideNow', { id: created.id })).statusCode).toBe(200);
    expect((await getMeal(rig, cookie, created.id)).place?.id).toBe(places[6]);
  });

  it('supports changing and withdrawing a vote', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 2);
    const cookie = await signIn(rig, addUser(rig.h));
    const created = data<{ id: string }>(
      await call(rig, cookie, 'meals.create', {
        meetAt: NOW + HOUR_MS,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        mode: 'swipe',
        candidatePlaceIds: places,
        foodKeys: [],
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
      }),
    );
    for (const liked of [true, false, true]) {
      expect(
        (await call(rig, cookie, 'meals.vote', { id: created.id, placeId: places[0], liked }))
          .statusCode,
      ).toBe(200);
    }
    const option = (await getMeal(rig, cookie, created.id)).options[0];
    expect(option).toMatchObject({ votes: 1, myVote: true });
  });
});
