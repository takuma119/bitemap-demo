/**
 * `meals.markTaught` and `meals.deck.taught` (WP4.4): a user flips the flag
 * once and every later deck read sees it; a guest always reads false and the
 * call is a silent no-op.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  addUser,
  call,
  closeMealRigs,
  createMeal,
  getDeck,
  joinAsGuest,
  makeMealRig,
  readData,
  signIn,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

describe('meals.markTaught / deck.taught (§8)', () => {
  it('flips a user profile flag once and keeps reporting it', async () => {
    const rig = makeMealRig();
    const userId = addUser(rig.h);
    const cookie = await signIn(rig, userId);
    const meal = await createMeal(rig, cookie, { capacity: 3 });

    expect((await getDeck(rig, cookie, meal.id)).taught).toBe(false);

    const response = await call(rig, cookie, 'meals.markTaught', {});
    expect(readData<{ ok: true }>(response)).toEqual({ ok: true });
    expect((await getDeck(rig, cookie, meal.id)).taught).toBe(true);

    // A second call is still fine and the flag stays set.
    expect(readData<{ ok: true }>(await call(rig, cookie, 'meals.markTaught', {}))).toEqual({
      ok: true,
    });
    expect((await getDeck(rig, cookie, meal.id)).taught).toBe(true);

    const row = rig.h.sqlite
      .prepare('SELECT deck_taught AS taught FROM profiles WHERE user_id = ?')
      .get(userId) as { taught: number };
    expect(row.taught).toBe(1);
  });

  it('always reports false for a guest and does not write anything', async () => {
    const rig = makeMealRig();
    const hostId = addUser(rig.h);
    const hostCookie = await signIn(rig, hostId);
    const meal = await createMeal(rig, hostCookie, { capacity: 4 });
    const guest = await joinAsGuest(rig, hostCookie, meal.id, 'Kiki');

    expect((await getDeck(rig, guest.cookie, meal.id)).taught).toBe(false);
    expect(readData<{ ok: true }>(await call(rig, guest.cookie, 'meals.markTaught', {}))).toEqual({
      ok: true,
    });
    expect((await getDeck(rig, guest.cookie, meal.id)).taught).toBe(false);

    const guestRow = rig.h.sqlite
      .prepare('SELECT nickname FROM meal_guests WHERE id = ?')
      .get(guest.guestId) as { nickname: string };
    expect(guestRow.nickname).toBe('Kiki');
  });
});
