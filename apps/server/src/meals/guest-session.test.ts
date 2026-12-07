/**
 * WP4.3 `guest.session` (§8.9): a public query that returns the guest cookie's
 * own meal and nickname, and nothing for anonymous or signed-in callers.
 */
import { HOUR_MS, type GuestSessionOutput, type MealCreateInviteLinkOutput } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  NOW,
  addUser,
  call,
  closeMealRigs,
  cookieFrom,
  createMeal,
  data,
  makeMealRig,
  queryRaw,
  signIn,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

interface LinkSetup {
  mealId: string;
  token: string;
}

/** A host-created meal with a fresh invite link. */
async function makeLinkedMeal(rig: MealRig): Promise<LinkSetup> {
  const hostId = addUser(rig.h, { displayName: '主揪阿明' });
  const hostCookie = await signIn(rig, hostId);
  const meal = await createMeal(rig, hostCookie, { meetAt: NOW + 2 * HOUR_MS });
  const link = data<MealCreateInviteLinkOutput>(
    await call(rig, hostCookie, 'meals.createInviteLink', { id: meal.id }),
  );
  return { mealId: meal.id, token: link.token };
}

function sessionOf(rig: MealRig, cookie: string): Promise<GuestSessionOutput> {
  return queryRaw(rig, cookie, 'guest.session').then((response) =>
    data<GuestSessionOutput>(response),
  );
}

describe('guest.session (§8.9)', () => {
  it('is null for an anonymous visitor with no guest cookie', async () => {
    const rig = makeMealRig();
    expect(await sessionOf(rig, '')).toBeNull();
  });

  it('returns the meal id and nickname after joining through a link', async () => {
    const rig = makeMealRig();
    const { mealId, token } = await makeLinkedMeal(rig);

    const joined = await call(rig, null, 'guest.join', { token, nickname: 'Kiki' });
    const cookie = cookieFrom(joined, 'bm_gst');

    expect(await sessionOf(rig, cookie)).toEqual({ mealId, nickname: 'Kiki' });
  });

  it('gives each anonymous client joining the same link its own session', async () => {
    const rig = makeMealRig();
    const { mealId, token } = await makeLinkedMeal(rig);

    const first = await call(rig, null, 'guest.join', { token, nickname: 'Kiki' });
    const second = await call(rig, null, 'guest.join', { token, nickname: 'Nana' });
    const firstCookie = cookieFrom(first, 'bm_gst');
    const secondCookie = cookieFrom(second, 'bm_gst');

    expect(await sessionOf(rig, firstCookie)).toEqual({ mealId, nickname: 'Kiki' });
    expect(await sessionOf(rig, secondCookie)).toEqual({ mealId, nickname: 'Nana' });
  });

  it('is null for a signed-in user', async () => {
    const rig = makeMealRig();
    const userId = addUser(rig.h, { displayName: '已登入的人' });
    const cookie = await signIn(rig, userId);

    expect(await sessionOf(rig, cookie)).toBeNull();
  });
});
