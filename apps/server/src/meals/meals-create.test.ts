/**
 * §8.9 create-call acceptance tests: meet-time validation, fixed vs swipe,
 * the auto title, the meeting point, eligibility options, the meal
 * conversation and jobs, `update`, and `listMine`.
 */
import {
  HOUR_MS,
  MEAL_ERRORS,
  MEAL_EXPIRE_AFTER_MEET_MS,
  MEAL_LIST_AFTER_MEET_MS,
  autoMealTitle,
  meetAtValid,
  taipeiTimeAt,
  type MealListMineOutput,
} from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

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
  errorOf,
  getDeck,
  getMeal,
  makeMealRig,
  seedDeckPlaces,
  setGender,
  setSchoolVerified,
  signIn,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

function expectMealError(
  response: LightMyRequestResponse,
  code: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN',
  httpStatus: number,
  message: string,
): void {
  expect(response.statusCode).toBe(httpStatus);
  expect(errorOf(response)).toEqual({ code, message, httpStatus });
}

function listMine(
  rig: ReturnType<typeof makeMealRig>,
  cookie: string,
): Promise<MealListMineOutput> {
  return call(rig, cookie, 'meals.listMine', {}).then((response) =>
    data<MealListMineOutput>(response),
  );
}

describe('meals.create', () => {
  it('stores selected candidates and accepts a new candidate during voting', async () => {
    const rig = makeMealRig();
    const places = seedDeckPlaces(rig.h, GATE, 4);
    const cookie = await signIn(rig, addUser(rig.h));
    const created = data<{ id: string }>(
      await call(rig, cookie, 'meals.create', {
        meetAt: NOW + HOUR_MS,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        mode: 'swipe',
        candidatePlaceIds: places.slice(0, 2),
        foodKeys: [],
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
      }),
    );
    await expect(
      getDeck(rig, cookie, created.id).then((deck) => deck.cards.map((card) => card.placeId)),
    ).resolves.toEqual(places.slice(0, 2));
    const stranger = await signIn(rig, addUser(rig.h));
    expect(
      (await call(rig, stranger, 'meals.addCandidate', { id: created.id, placeId: places[2] }))
        .statusCode,
    ).toBe(404);
    for (const placeId of places.slice(0, 2)) {
      expect(
        (await call(rig, cookie, 'meals.swipe', { id: created.id, placeId, liked: true }))
          .statusCode,
      ).toBe(200);
    }
    expect((await getMeal(rig, cookie, created.id)).members[0]?.done).toBe(true);
    expect(
      (await call(rig, cookie, 'meals.addCandidate', { id: created.id, placeId: places[2] }))
        .statusCode,
    ).toBe(200);
    const deck = await getDeck(rig, cookie, created.id);
    expect(deck.cards.map((card) => card.placeId)).toEqual(places.slice(0, 3));
    expect((await getMeal(rig, cookie, created.id)).members[0]?.done).toBe(false);
    expect(
      (await call(rig, cookie, 'meals.swipe', { id: created.id, placeId: places[2], liked: true }))
        .statusCode,
    ).toBe(200);
    const view = await getMeal(rig, cookie, created.id);
    expect(view.tally?.find((item) => item.placeId === places[2])?.likes).toBe(1);
  });
  it('accepts exactly the times meetAtValid allows', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const tomorrowLate = taipeiTimeAt('2026-12-08', 23 * 60 + 55);
    const dayAfterLate = taipeiTimeAt('2026-12-09', 23 * 60 + 55);

    const cases: Array<{ meetAt: number; ok: boolean }> = [
      { meetAt: NOW + 15 * 60_000, ok: true },
      { meetAt: NOW - 5 * 60_000, ok: false },
      { meetAt: NOW + 16 * 60_000, ok: false },
      { meetAt: tomorrowLate, ok: true },
      { meetAt: dayAfterLate, ok: false },
    ];

    for (const { meetAt, ok } of cases) {
      expect(meetAtValid(meetAt, NOW)).toBe(ok);
      const response = await call(rig, cookie, 'meals.create', {
        meetAt,
        meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
        mode: 'swipe',
        foodKeys: [],
        inviteUserIds: [],
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
      });
      if (ok) {
        expect(response.statusCode).toBe(200);
      } else {
        expectMealError(response, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_MEET_AT);
      }
    }
  });

  it('creates swipe meals as choosing on round 1 and fixed meals as decided', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const meetAt = NOW + 2 * HOUR_MS;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });

    const swipe = await createMeal(rig, cookie, { meetAt });
    const swipeView = await getMeal(rig, cookie, swipe.id);
    expect(swipeView.state).toBe('choosing');
    expect(swipeView.mode).toBe('swipe');
    expect(swipeView.deck.round).toBe(1);
    expect(swipeView.decision).toBeNull();

    const fixed = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
    const fixedView = await getMeal(rig, cookie, fixed.id);
    expect(fixedView.state).toBe('decided');
    expect(fixedView.mode).toBe('fixed');
    expect(fixedView.decision).toMatchObject({
      kind: 'fixed',
      placeId,
      decidedAt: NOW,
    });
    expect(fixedView.place?.id).toBe(placeId);
  });

  it('requires a place for fixed meals and forbids one for swipe meals', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const meetAt = NOW + 2 * HOUR_MS;
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });

    const swipeWithPlace = await call(rig, cookie, 'meals.create', {
      meetAt,
      meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
      mode: 'swipe',
      placeId,
      foodKeys: [],
      inviteUserIds: [],
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
    });
    expectMealError(swipeWithPlace, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_PLACE_REQUIRED);

    const fixedWithoutPlace = await call(rig, cookie, 'meals.create', {
      meetAt,
      meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
      mode: 'fixed',
      foodKeys: [],
      inviteUserIds: [],
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
    });
    expectMealError(fixedWithoutPlace, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_PLACE_REQUIRED);
  });

  it('titles the meal from the slot and the number of invitees', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const first = addUser(rig.h);
    const second = addUser(rig.h);
    addFriend(rig.h, host, first);
    addFriend(rig.h, host, second);
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 2 * HOUR_MS;

    const created = await createMeal(rig, cookie, { meetAt, inviteUserIds: [first, second] });
    expect(new Set(created.invited)).toEqual(new Set([first, second]));
    const view = await getMeal(rig, cookie, created.id);
    expect(view.title).toBe(autoMealTitle(meetAt, 1 + created.invited.length));
  });

  it('copies the chosen town spot into the meeting point', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const spot = rig.h.sqlite
      .prepare('SELECT id, name, lat, lng FROM town_spots WHERE name = ?')
      .get('校門口') as { id: string; name: string; lat: number; lng: number } | undefined;
    expect(spot).toBeDefined();
    if (spot === undefined) throw new Error('base seed has no 校門口 spot');

    const created = await createMeal(rig, cookie, { meet: { spotId: spot.id } });
    const view = await getMeal(rig, cookie, created.id);
    expect(view.meet).toMatchObject({
      spotId: spot.id,
      label: spot.name,
      lat: spot.lat,
      lng: spot.lng,
    });
  });

  it('requires a woman host for women-only and a verified school for same-school-only', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);

    setGender(rig.h, host, 'male');
    const notWoman = await call(rig, cookie, 'meals.create', {
      meetAt: NOW + 2 * HOUR_MS,
      meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
      mode: 'swipe',
      foodKeys: [],
      inviteUserIds: [],
      openToNearby: false,
      approvalRequired: false,
      womenOnly: true,
      sameSchoolOnly: false,
    });
    expectMealError(notWoman, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_OPTION_NOT_ALLOWED);

    setGender(rig.h, host, 'female');
    await createMeal(rig, cookie, { womenOnly: true });

    const school = rig.h.sqlite.prepare('SELECT id FROM schools LIMIT 1').get() as
      { id: string } | undefined;
    expect(school).toBeDefined();
    if (school === undefined) throw new Error('base seed has no school');

    const notVerified = await call(rig, cookie, 'meals.create', {
      meetAt: NOW + 2 * HOUR_MS,
      meet: { lat: GATE.lat, lng: GATE.lng, label: '校門口' },
      mode: 'swipe',
      foodKeys: [],
      inviteUserIds: [],
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: true,
    });
    expectMealError(notVerified, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_OPTION_NOT_ALLOWED);

    setSchoolVerified(rig.h, host, school.id);
    await createMeal(rig, cookie, { sameSchoolOnly: true });
  });

  it('creates the meal conversation with the host and schedules its jobs', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 2 * HOUR_MS;

    const created = await createMeal(rig, cookie, { meetAt });

    const conversation = rig.h.sqlite
      .prepare('SELECT id, kind, meal_id FROM conversations WHERE meal_id = ?')
      .get(created.id) as { id: string; kind: string; meal_id: string } | undefined;
    expect(conversation).toMatchObject({ kind: 'meal', meal_id: created.id });
    if (conversation === undefined) throw new Error('meal has no conversation');

    const members = rig.h.sqlite
      .prepare(
        'SELECT member_key, left_at FROM conversation_members WHERE conversation_id = ? ORDER BY member_key',
      )
      .all(conversation.id) as Array<{ member_key: string; left_at: number | null }>;
    expect(members).toEqual([{ member_key: `u:${host}`, left_at: null }]);

    const jobs = rig.h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key FROM jobs WHERE dedupe_key = ? ORDER BY kind')
      .all(created.id) as Array<{ kind: string; run_at: number; dedupe_key: string }>;
    expect(jobs).toEqual([
      { kind: 'meal.deadline', run_at: meetAt, dedupe_key: created.id },
      { kind: 'meal.invites_expire', run_at: meetAt, dedupe_key: created.id },
      {
        kind: 'meal.window_close',
        run_at: meetAt + MEAL_EXPIRE_AFTER_MEET_MS,
        dedupe_key: created.id,
      },
    ]);
  });

  it('does not schedule a deadline job for a fixed meal', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const created = await createMeal(rig, cookie, { mode: 'fixed', placeId });

    const kinds = (
      rig.h.sqlite
        .prepare('SELECT kind FROM jobs WHERE dedupe_key = ? ORDER BY kind')
        .all(created.id) as Array<{ kind: string }>
    ).map((row) => row.kind);
    expect(kinds).toEqual(['meal.invites_expire', 'meal.window_close']);
  });

  it('lets the host rename any time but locks the filters after the first deck', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    seedDeckPlaces(rig.h, GATE, 7);
    const created = await createMeal(rig, cookie);

    const renamed = await call(rig, cookie, 'meals.update', {
      id: created.id,
      title: '換個名字',
    });
    expect(renamed.statusCode).toBe(200);
    expect((await getMeal(rig, cookie, created.id)).title).toBe('換個名字');

    const beforeDeck = await call(rig, cookie, 'meals.update', {
      id: created.id,
      foodKeys: ['ramen'],
      budgetMax: 200,
    });
    expect(beforeDeck.statusCode).toBe(200);

    await getDeck(rig, cookie, created.id);

    const locked = await call(rig, cookie, 'meals.update', {
      id: created.id,
      foodKeys: ['dessert'],
    });
    expectMealError(locked, 'CONFLICT', 409, MEAL_ERRORS.MEAL_FILTERS_LOCKED);
  });

  it('lists my meals by last activity', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const meetAt = NOW + 2 * HOUR_MS;

    const first = await createMeal(rig, cookie, { meetAt });
    rig.clock.advance(60_000);
    const second = await createMeal(rig, cookie, { meetAt });

    const list = await listMine(rig, cookie);
    expect(list.items.map((item) => item.id)).toEqual([second.id, first.id]);
  });

  it('drops meals once they are 12 h past their meeting time', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const meetA = NOW + 15 * 60_000;
    const meetB = NOW + 20 * 60_000;

    const a = await createMeal(rig, cookie, { meetAt: meetA });
    const b = await createMeal(rig, cookie, { meetAt: meetB });

    rig.clock.set(meetA + MEAL_LIST_AFTER_MEET_MS);
    const atCutoff = await listMine(rig, cookie);
    expect(atCutoff.items.map((item) => item.id)).not.toContain(a.id);
    expect(atCutoff.items.map((item) => item.id)).toContain(b.id);

    rig.clock.set(meetA + MEAL_LIST_AFTER_MEET_MS - 1);
    const justInside = await listMine(rig, cookie);
    expect(justInside.items.map((item) => item.id)).toContain(a.id);
  });

  it('hides mock meals when 示範資料 is off', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie);
    rig.h.sqlite.prepare('UPDATE meals SET is_mock = 1 WHERE id = ?').run(created.id);

    rig.h.sqlite.prepare('UPDATE profiles SET mock_visible = 0 WHERE user_id = ?').run(host);
    const hidden = await listMine(rig, cookie);
    expect(hidden.items.map((item) => item.id)).not.toContain(created.id);

    rig.h.sqlite.prepare('UPDATE profiles SET mock_visible = 1 WHERE user_id = ?').run(host);
    const shown = await listMine(rig, cookie);
    expect(shown.items.map((item) => item.id)).toContain(created.id);
  });

  it('reports myArrivedAt for the caller', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie);

    const before = await listMine(rig, cookie);
    expect(before.items.find((item) => item.id === created.id)?.myArrivedAt).toBeNull();

    const arrivedAt = NOW + 1_000;
    rig.h.sqlite
      .prepare('UPDATE meal_members SET arrived_at = ? WHERE meal_id = ? AND user_id = ?')
      .run(arrivedAt, created.id, host);

    const after = await listMine(rig, cookie);
    expect(after.items.find((item) => item.id === created.id)?.myArrivedAt).toBe(arrivedAt);
  });
});
