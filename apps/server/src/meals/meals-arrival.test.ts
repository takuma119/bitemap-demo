/**
 * §8.9/§11.2 arrival acceptance tests: the 150 m rule (with a geodesic
 * offset), the 30-minute-before to 90-minute-after window, guest arrivals,
 * idempotent repeats and ETAs.
 */
import { destination, haversineM, type MealClaimArrivalOutput } from '@bitemap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  GATE,
  NOW,
  addPlaceNear,
  addUser,
  call,
  closeMealRigs,
  createMeal,
  data,
  fixFor,
  getMeal,
  joinAsGuest,
  makeMealRig,
  signIn,
  spyPublishes,
  type MealRig,
} from './meals-rig.fixture';

afterEach(async () => {
  vi.restoreAllMocks();
  await closeMealRigs();
});

function pointAt(distanceM: number): { lat: number; lng: number } {
  return destination(GATE, 90, distanceM);
}

async function decidedMealAtGate(rig: MealRig): Promise<{
  host: string;
  cookie: string;
  mealId: string;
  meetAt: number;
}> {
  const host = addUser(rig.h, { displayName: '主揪' });
  const cookie = await signIn(rig, host);
  const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'dessert' });
  const meetAt = NOW + 15 * 60_000;
  const created = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
  return { host, cookie, mealId: created.id, meetAt };
}

function claim(rig: MealRig, cookie: string, id: string): Promise<MealClaimArrivalOutput> {
  return call(rig, cookie, 'meals.claimArrival', { id }).then((response) =>
    data<MealClaimArrivalOutput>(response),
  );
}

describe('meals.claimArrival', () => {
  it('answers not_decided while the meal is still choosing', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, {});
    expect(await claim(rig, cookie, created.id)).toEqual({
      accepted: false,
      reason: 'not_decided',
    });
  });

  it('answers no_fix when the user has no presence fix', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    rig.clock.set(meal.meetAt);
    expect(await claim(rig, meal.cookie, meal.mealId)).toEqual({
      accepted: false,
      reason: 'no_fix',
    });
  });

  it('rejects 151 m and accepts 149 m from the place', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    rig.clock.set(meal.meetAt);

    const far = pointAt(151);
    expect(haversineM(GATE, far)).toBeGreaterThan(150);
    await fixFor(rig, meal.cookie, far);
    expect(await claim(rig, meal.cookie, meal.mealId)).toEqual({
      accepted: false,
      reason: 'too_far',
    });

    rig.clock.advance(5_000);
    const near = pointAt(149);
    expect(haversineM(GATE, near)).toBeLessThan(150);
    await fixFor(rig, meal.cookie, near);
    const accepted = await claim(rig, meal.cookie, meal.mealId);
    expect(accepted).toEqual({ accepted: true, arrivedAt: rig.clock.now() });
  });

  it('accepts at 150 m minus 0.5 m', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    rig.clock.set(meal.meetAt);
    const near = pointAt(149.5);
    expect(haversineM(GATE, near)).toBeLessThan(150);
    await fixFor(rig, meal.cookie, near);
    expect(await claim(rig, meal.cookie, meal.mealId)).toEqual({
      accepted: true,
      arrivedAt: rig.clock.now(),
    });
  });

  it('enforces the window edges: meet_at - 30 min to meet_at + 90 min', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    const guest = await joinAsGuest(rig, meal.cookie, meal.mealId, '訪客丙');

    rig.clock.set(meal.meetAt - 30 * 60_000 - 1);
    expect(await claim(rig, guest.cookie, meal.mealId)).toEqual({
      accepted: false,
      reason: 'window',
    });

    rig.clock.set(meal.meetAt - 30 * 60_000);
    const first = await claim(rig, guest.cookie, meal.mealId);
    expect(first).toEqual({ accepted: true, arrivedAt: meal.meetAt - 30 * 60_000 });

    rig.clock.set(meal.meetAt + 90 * 60_000);
    expect(await claim(rig, guest.cookie, meal.mealId)).toEqual(first);

    rig.clock.set(meal.meetAt + 90 * 60_000 + 1);
    expect(await claim(rig, guest.cookie, meal.mealId)).toEqual({
      accepted: false,
      reason: 'window',
    });
  });

  it('accepts a guest with no fix even 5 km away', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    const guest = await joinAsGuest(rig, meal.cookie, meal.mealId, '訪客丁');
    rig.clock.set(meal.meetAt);
    expect(await claim(rig, guest.cookie, meal.mealId)).toEqual({
      accepted: true,
      arrivedAt: meal.meetAt,
    });
    const far = destination(GATE, 0, 5_000);
    expect(haversineM(GATE, far)).toBeGreaterThan(4_900);
  });

  it('stores arrived_at and manual, adds the arrival line, and repeats quietly', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);
    rig.clock.set(meal.meetAt);
    await fixFor(rig, meal.cookie, pointAt(10));
    const first = await claim(rig, meal.cookie, meal.mealId);
    expect(first).toEqual({ accepted: true, arrivedAt: meal.meetAt });

    const row = rig.h.sqlite
      .prepare(
        `SELECT arrived_at AS arrivedAt, arrival_method AS method FROM meal_members
          WHERE meal_id = ? AND member_key = ?`,
      )
      .get(meal.mealId, `u:${meal.host}`) as
      { arrivedAt: number | null; method: string | null } | undefined;
    expect(row).toEqual({ arrivedAt: meal.meetAt, method: 'manual' });

    const view = await getMeal(rig, meal.cookie, meal.mealId);
    const message = rig.h.sqlite
      .prepare(
        `SELECT body, kind FROM messages
          WHERE conversation_id = ? AND kind = 'system'
          ORDER BY rowid DESC LIMIT 1`,
      )
      .get(view.conversationId) as { body: string; kind: string } | undefined;
    expect(message?.body).toBe('主揪 到了');

    const spy = spyPublishes();
    expect(await claim(rig, meal.cookie, meal.mealId)).toEqual(first);
    expect(spy.entries).toHaveLength(0);
    spy.restore();
  });

  it('stores an ETA and clears it with null', async () => {
    const rig = makeMealRig();
    const meal = await decidedMealAtGate(rig);

    data<{ ok: true }>(
      await call(rig, meal.cookie, 'meals.setEta', { id: meal.mealId, minutes: 12 }),
    );
    let view = await getMeal(rig, meal.cookie, meal.mealId);
    let me = view.members.find((member) => member.me);
    expect(me).toMatchObject({ etaMin: 12, etaAt: NOW });

    const saved = rig.h.sqlite
      .prepare(
        `SELECT eta_min AS etaMin, eta_at AS etaAt FROM meal_members
          WHERE meal_id = ? AND member_key = ?`,
      )
      .get(meal.mealId, `u:${meal.host}`) as
      { etaMin: number | null; etaAt: number | null } | undefined;
    expect(saved).toEqual({ etaMin: 12, etaAt: NOW });

    data<{ ok: true }>(
      await call(rig, meal.cookie, 'meals.setEta', { id: meal.mealId, minutes: null }),
    );
    view = await getMeal(rig, meal.cookie, meal.mealId);
    me = view.members.find((member) => member.me);
    expect(me).toMatchObject({ etaMin: null, etaAt: null });
  });
});
