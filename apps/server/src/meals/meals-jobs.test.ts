/**
 * §8.9 job acceptance tests under the fake clock: the deadline, window close,
 * invite expiry, cancelled-meal no-ops, reboot recovery and duplicate rows.
 */
import {
  MEAL_EXPIRE_AFTER_MEET_MS,
  decide,
  type DecideCandidate,
  type DecideInput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { nodeHmacSha256 } from './hmac';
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
  getMeal,
  inviteAndAccept,
  makeMealRig,
  nextId,
  rebootMealRig,
  signIn,
  spyPublishes,
  type MealRig,
} from './meals-rig.fixture';

afterEach(async () => {
  vi.restoreAllMocks();
  await closeMealRigs();
});

const SECRET = deriveAppKeys(DEV_APP_SECRET).roulette.toString('hex');

function seedDessert(rig: MealRig, n: number): void {
  for (let index = 0; index < n; index += 1) {
    addPlaceNear(rig.h, GATE, {
      dxM: 0,
      dyM: 40 + index * 40,
      category: 'dessert',
    });
  }
}

function mealRow(rig: MealRig, mealId: string): { state: string; version: number } {
  const row = rig.h.sqlite.prepare('SELECT state, version FROM meals WHERE id = ?').get(mealId) as
    { state: string; version: number } | undefined;
  if (row === undefined) throw new Error(`meal not found: ${mealId}`);
  return row;
}

function storedCandidates(rig: MealRig, mealId: string, round: number): DecideCandidate[] {
  return rig.h.sqlite
    .prepare(
      `SELECT place_id AS placeId, position, score FROM meal_candidates
        WHERE meal_id = ? AND deck_round = ? ORDER BY position`,
    )
    .all(mealId, round) as DecideCandidate[];
}

function oracleForDeadline(rig: MealRig, mealId: string, decidedAt: number): DecideInput {
  const members = (
    rig.h.sqlite
      .prepare(
        `SELECT member_key AS key, swipe_done_at AS done FROM meal_members
          WHERE meal_id = ? AND status = 'joined' ORDER BY member_key`,
      )
      .all(mealId) as Array<{ key: string; done: number | null }>
  ).map((row) => ({ key: row.key, finished: row.done !== null }));
  return {
    members,
    candidates: storedCandidates(rig, mealId, 1),
    swipes: [],
    trigger: 'deadline',
    mealId,
    decidedAt,
    round: 1,
    secret: SECRET,
  };
}

function duplicatePendingJob(rig: MealRig, kind: string, mealId: string, dedupeKey: string): void {
  rig.h.sqlite
    .prepare(
      `INSERT INTO jobs (id, kind, run_at, payload, dedupe_key, status, attempts, last_error, created_at)
       SELECT ?, kind, run_at, payload, ?, 'pending', 0, NULL, created_at
         FROM jobs WHERE kind = ? AND dedupe_key = ? AND status = 'pending' LIMIT 1`,
    )
    .run(nextId(), dedupeKey, kind, mealId);
}

function mealDecidedEvents(
  spy: ReturnType<typeof spyPublishes>,
  userId: string,
  mealId: string,
): number {
  return eventsOfType(spy, userId, 'meal.decided').filter((event) => event.mealId === mealId)
    .length;
}

describe('meal jobs', () => {
  it('decides at meet_at, not a millisecond earlier, with the deadline trigger', async () => {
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

    rig.clock.set(meetAt - 1);
    expect(await rig.app.jobs.runDue()).toBe(0);
    expect((await getMeal(rig, hostCookie, created.id)).state).toBe('choosing');

    rig.clock.set(meetAt);
    const spy = spyPublishes();
    await rig.app.jobs.runDue();

    const view = await getMeal(rig, hostCookie, created.id);
    expect(view.state).toBe('decided');
    expect(view.decision?.decidedAt).toBe(meetAt);

    const expected = decide(oracleForDeadline(rig, created.id, meetAt), nodeHmacSha256);
    if (expected.kind === 'redeal') throw new Error('expected a final decision');
    const row = rig.h.sqlite
      .prepare('SELECT decision_kind AS kind, place_id AS placeId FROM meals WHERE id = ?')
      .get(created.id) as { kind: string; placeId: string } | undefined;
    expect(row).toEqual({ kind: expected.kind, placeId: expected.placeId });
    expect(expected.kind).toBe('fallback');

    expect(mealDecidedEvents(spy, host, created.id)).toBe(1);
    expect(mealDecidedEvents(spy, friend, created.id)).toBe(1);
    spy.restore();
  });

  it('expires a fixed meal at meet_at + 90 min, and only then', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });

    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS - 1);
    await rig.app.jobs.runDue();
    expect((await getMeal(rig, cookie, created.id)).state).toBe('decided');

    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    await rig.app.jobs.runDue();
    expect((await getMeal(rig, cookie, created.id)).state).toBe('expired');
  });

  it('expires a swipe-decided meal the same way', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const cookie = await signIn(rig, addUser(rig.h));
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, cookie, { meetAt, foodKeys: ['dessert'] });

    data<{ decision: unknown }>(await call(rig, cookie, 'meals.decideNow', { id: created.id }));
    expect((await getMeal(rig, cookie, created.id)).state).toBe('decided');

    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS - 1);
    await rig.app.jobs.runDue();
    expect((await getMeal(rig, cookie, created.id)).state).toBe('decided');

    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    await rig.app.jobs.runDue();
    expect((await getMeal(rig, cookie, created.id)).state).toBe('expired');
  });

  it('expires pending invites at meet_at, leaving accepted and declined untouched', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const accepting = addUser(rig.h);
    const declining = addUser(rig.h);
    const pending = addUser(rig.h);
    for (const friend of [accepting, declining, pending]) addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const acceptingCookie = await signIn(rig, accepting);
    const decliningCookie = await signIn(rig, declining);
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, hostCookie, {
      meetAt,
      inviteUserIds: [accepting, declining, pending],
    });

    const invites = data<{ items: Array<{ inviteId: string; mealId: string }> }>(
      await call(rig, acceptingCookie, 'meals.invitesForMe', {}),
    );
    const acceptingInvite = invites.items.find((item) => item.mealId === created.id);
    if (acceptingInvite === undefined) throw new Error('no invite for the accepting friend');
    await call(rig, acceptingCookie, 'meals.respondInvite', {
      inviteId: acceptingInvite.inviteId,
      action: 'accept',
    });
    const decliningInvites = data<{ items: Array<{ inviteId: string; mealId: string }> }>(
      await call(rig, decliningCookie, 'meals.invitesForMe', {}),
    );
    const decliningInvite = decliningInvites.items.find((item) => item.mealId === created.id);
    if (decliningInvite === undefined) throw new Error('no invite for the declining friend');
    await call(rig, decliningCookie, 'meals.respondInvite', {
      inviteId: decliningInvite.inviteId,
      action: 'decline',
    });

    rig.clock.set(meetAt);
    const spy = spyPublishes();
    await rig.app.jobs.runDue();

    const statuses = new Map(
      (
        rig.h.sqlite
          .prepare('SELECT to_user_id AS userId, status FROM meal_invites WHERE meal_id = ?')
          .all(created.id) as Array<{ userId: string; status: string }>
      ).map((row) => [row.userId, row.status]),
    );
    expect(statuses.get(accepting)).toBe('accepted');
    expect(statuses.get(declining)).toBe('declined');
    expect(statuses.get(pending)).toBe('expired');
    expect(eventsOfType(spy, pending, 'invite')).toHaveLength(1);
    spy.restore();
  });

  it('runs the jobs of a cancelled meal as no-ops', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, hostCookie, {
      meetAt,
      inviteUserIds: [friend],
    });
    await call(rig, hostCookie, 'meals.cancel', { id: created.id });
    const before = mealRow(rig, created.id);

    const spy = spyPublishes();
    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS + 1);
    await rig.app.jobs.runDue();

    expect(mealRow(rig, created.id)).toEqual(before);
    const mealEvents = spy.entries.filter(
      (entry) => entry.event.type.startsWith('meal.') || entry.event.type === 'invite',
    );
    expect(mealEvents).toHaveLength(0);
    spy.restore();
  });

  it('boots missing jobs after a reboot, without duplicates, and runs each transition once', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const meetAt = NOW + 15 * 60_000;
    const restored = await createMeal(rig, cookie, { meetAt, foodKeys: ['dessert'] });
    const kept = await createMeal(rig, cookie, { meetAt, foodKeys: ['dessert'] });
    rig.h.sqlite.prepare('DELETE FROM jobs WHERE dedupe_key = ?').run(restored.id);

    const next = await rebootMealRig(rig);
    await next.app.jobs.boot();

    const pendingFor = (): Array<{ kind: string; n: number }> =>
      next.h.sqlite
        .prepare(
          `SELECT kind, COUNT(*) AS n FROM jobs
            WHERE dedupe_key = ? AND status = 'pending' GROUP BY kind ORDER BY kind`,
        )
        .all(restored.id) as Array<{ kind: string; n: number }>;
    expect(pendingFor()).toEqual([
      { kind: 'meal.deadline', n: 1 },
      { kind: 'meal.invites_expire', n: 1 },
      { kind: 'meal.window_close', n: 1 },
    ]);

    await next.app.jobs.boot();
    expect(pendingFor()).toEqual([
      { kind: 'meal.deadline', n: 1 },
      { kind: 'meal.invites_expire', n: 1 },
      { kind: 'meal.window_close', n: 1 },
    ]);

    next.clock.set(meetAt);
    const spy = spyPublishes();
    await next.app.jobs.runDue();
    expect((await getMeal(next, cookie, restored.id)).state).toBe('decided');
    expect((await getMeal(next, cookie, kept.id)).state).toBe('decided');
    expect(mealDecidedEvents(spy, host, restored.id)).toBe(1);
    expect(mealDecidedEvents(spy, host, kept.id)).toBe(1);

    next.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    await next.app.jobs.runDue();
    expect((await getMeal(next, cookie, restored.id)).state).toBe('expired');
    expect((await getMeal(next, cookie, kept.id)).state).toBe('expired');
    expect(eventsOfType(spy, host, 'meal.decided')).toHaveLength(2);
    spy.restore();
  });

  it('runs the deadline handler once even with a duplicate pending row', async () => {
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
    duplicatePendingJob(rig, 'meal.deadline', created.id, `duplicate:${created.id}`);

    rig.clock.set(meetAt);
    const spy = spyPublishes();
    await rig.app.jobs.runDue();

    expect((await getMeal(rig, hostCookie, created.id)).state).toBe('decided');
    expect(mealDecidedEvents(spy, host, created.id)).toBe(1);
    expect(mealDecidedEvents(spy, friend, created.id)).toBe(1);
    spy.restore();
  });

  it('runs the window-close handler once even with a duplicate pending row', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, cookie, { meetAt, mode: 'fixed', placeId });
    duplicatePendingJob(rig, 'meal.window_close', created.id, `duplicate:${created.id}`);

    rig.clock.set(meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
    const spy = spyPublishes();
    await rig.app.jobs.runDue();

    expect((await getMeal(rig, cookie, created.id)).state).toBe('expired');
    expect(eventsOfType(spy, host, 'meal.changed')).toHaveLength(1);
    spy.restore();
  });

  it('runs the invite-expiry handler once even with a duplicate pending row', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, hostCookie, {
      meetAt,
      mode: 'fixed',
      placeId,
      inviteUserIds: [friend],
    });
    duplicatePendingJob(rig, 'meal.invites_expire', created.id, `duplicate:${created.id}`);

    rig.clock.set(meetAt);
    const spy = spyPublishes();
    await rig.app.jobs.runDue();

    expect(eventsOfType(spy, friend, 'invite')).toHaveLength(1);
    expect(eventsOfType(spy, host, 'meal.changed')).toHaveLength(1);
    spy.restore();
  });
});
