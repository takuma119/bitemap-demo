/**
 * WP5.3 acceptance tests: 成局, arrivals from visits, idempotency, guests,
 * concurrency races, privacy key form, and presence.update integration
 * (`rules.md` §11.2, §8.9, §9).
 */
import {
  CHENGJU_BITES,
  CHENGJU_WINDOW_AFTER_MS,
  CHENGJU_WINDOW_BEFORE_MS,
  CHENGJU_XP,
  destination,
  taipeiDay,
  type MealClaimArrivalOutput,
  type MealView,
} from '@bitemap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DbHandle } from '../db';
import { insertRow } from '../db/test-fixtures';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import { evaluateChengju, recordVisitArrival, type ChengjuDeps } from './chengju';
import {
  GATE,
  NOW,
  addFriend,
  addMealMemberRow,
  addPlaceNear,
  addUser,
  call,
  closeMealRigs,
  createMeal,
  data,
  fixFor,
  getMeal,
  inviteAndAccept,
  joinAsGuest,
  makeMealRig,
  nextId,
  signIn,
  spyPublishes,
  type MealRig,
  type PublisherSpy,
} from './meals-rig.fixture';

afterEach(async () => {
  vi.restoreAllMocks();
  await closeMealRigs();
});

interface VisitFixtureOptions {
  userId: string;
  placeId: string;
  arrivedAt: number;
  status?: 'dwelling' | 'counted' | 'voided' | 'skipped';
  method?: 'auto' | 'manual' | null;
  spoofed?: boolean;
  mealId?: string | null;
}

function addVisitRow(h: DbHandle, opts: VisitFixtureOptions): string {
  const id = nextId();
  const status = opts.status ?? 'dwelling';
  insertRow(h.sqlite, 'visits', {
    id,
    user_id: opts.userId,
    place_id: opts.placeId,
    visit_day: taipeiDay(opts.arrivedAt),
    arrived_at: opts.arrivedAt,
    pressed_at: null,
    counted_at: status === 'counted' ? opts.arrivedAt + 180_000 : null,
    status,
    method: status === 'counted' ? (opts.method ?? 'auto') : (opts.method ?? null),
    meal_id: opts.mealId ?? null,
    comment: null,
    comment_at: null,
    comment_hidden: 0,
    spoofed: opts.spoofed === true ? 1 : 0,
    is_mock: 0,
    created_at: opts.arrivedAt,
  });
  return id;
}

function makeDeps(rig: MealRig): ChengjuDeps {
  return { h: rig.h, hub: new EventHub({ clock: rig.clock }) };
}

function mealStateOf(h: DbHandle, mealId: string): string {
  const row = h.sqlite.prepare('SELECT state FROM meals WHERE id = ?').get(mealId) as
    { state: string } | undefined;
  if (row === undefined) throw new Error(`missing meal ${mealId}`);
  return row.state;
}

function visitMealIdOf(h: DbHandle, visitId: string): string | null {
  const row = h.sqlite.prepare('SELECT meal_id AS mealId FROM visits WHERE id = ?').get(visitId) as
    { mealId: string | null } | undefined;
  if (row === undefined) throw new Error(`missing visit ${visitId}`);
  return row.mealId;
}

function balancesOf(h: DbHandle, userId: string): { bites: number; xp: number } {
  const row = h.sqlite
    .prepare('SELECT bites_balance AS bites, total_xp AS xp FROM profiles WHERE user_id = ?')
    .get(userId) as { bites: number; xp: number } | undefined;
  if (row === undefined) throw new Error(`missing profile ${userId}`);
  return row;
}

function chengjuLedgerRows(
  h: DbHandle,
  userId: string,
  mealId: string,
): Array<{ currency: string; delta: number }> {
  return h.sqlite
    .prepare(
      `SELECT currency, delta FROM ledger
        WHERE user_id = ? AND reason = 'chengju' AND ref_type = 'meal' AND ref_id = ?
        ORDER BY currency`,
    )
    .all(userId, mealId) as Array<{ currency: string; delta: number }>;
}

function claim(rig: MealRig, cookie: string, id: string): Promise<MealClaimArrivalOutput> {
  return call(rig, cookie, 'meals.claimArrival', { id }).then((response) =>
    data<MealClaimArrivalOutput>(response),
  );
}

function publishedOfType<T extends ServerEvent['type']>(
  spy: PublisherSpy,
  type: T,
): Array<{ userId: string; event: Extract<ServerEvent, { type: T }> }> {
  return spy.entries.filter(
    (entry): entry is { userId: string; event: Extract<ServerEvent, { type: T }> } =>
      entry.event.type === type,
  );
}

/** Oracle: member identifiers with an arrival as `meals.get` presents them to a viewer. */
function expectedArrivedKeysFromView(view: MealView): string[] {
  return view.members
    .filter((member) => member.arrivedAt !== null)
    .map((member) => (member.userId !== null ? `u:${member.userId}` : member.ref))
    .sort();
}

describe('WP5.3 fixture helpers smoke', () => {
  it('inserts a default visit row cleanly against schema CHECKs', () => {
    const rig = makeMealRig();
    const userId = addUser(rig.h, { displayName: '測試者' });
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const visitId = addVisitRow(rig.h, { userId, placeId, arrivedAt: NOW });
    expect(visitMealIdOf(rig.h, visitId)).toBeNull();
  });
});

describe('WP5.3 成局 (rules.md §11.2)', () => {
  it('1. enforces window edges for visit arrivals: meet_at - 30 min to meet_at + 90 min inclusive', async () => {
    const cases: Array<{ label: string; offsetMs: number; shouldCount: boolean }> = [
      { label: 'meet - 30m - 1ms', offsetMs: -CHENGJU_WINDOW_BEFORE_MS - 1, shouldCount: false },
      { label: 'meet - 30m', offsetMs: -CHENGJU_WINDOW_BEFORE_MS, shouldCount: true },
      { label: 'meet + 90m', offsetMs: CHENGJU_WINDOW_AFTER_MS, shouldCount: true },
      { label: 'meet + 90m + 1ms', offsetMs: CHENGJU_WINDOW_AFTER_MS + 1, shouldCount: false },
    ];

    for (const c of cases) {
      const rig = makeMealRig();
      const deps = makeDeps(rig);
      const userA = addUser(rig.h, { displayName: '甲' });
      const userB = addUser(rig.h, { displayName: '乙' });
      addFriend(rig.h, userA, userB);
      const cookieA = await signIn(rig, userA);
      const cookieB = await signIn(rig, userB);
      const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
      const meetAt = NOW + 60 * 60_000; // on 5-min grid
      const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
      await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

      const arrivedAt = meetAt + c.offsetMs;
      const visitId = addVisitRow(rig.h, { userId: userA, placeId, arrivedAt });
      const results = recordVisitArrival(deps, {
        userId: userA,
        visitId,
        placeId,
        arrivedAt,
        now: arrivedAt,
      });

      const match = results.find((r) => r.mealId === created.id);
      if (c.shouldCount) {
        expect(match?.arrivedMemberKeys, c.label).toContain(`u:${userA}`);
        expect(visitMealIdOf(rig.h, visitId), c.label).toBe(created.id);
      } else {
        expect(match?.arrivedMemberKeys ?? [], c.label).not.toContain(`u:${userA}`);
        expect(visitMealIdOf(rig.h, visitId), c.label).toBeNull();
      }
      await closeMealRigs();
    }
  });

  it('2. threshold: 1 arrival stays decided; 2nd fires 成局, notifies all joined members, credits +40/+40', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    const userC = addUser(rig.h, { displayName: '丙' });
    addFriend(rig.h, userA, userB);
    addFriend(rig.h, userA, userC);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const cookieC = await signIn(rig, userC);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'curry' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);
    await inviteAndAccept(rig, cookieA, { userId: userC, cookie: cookieC }, created.id);

    const beforeA = balancesOf(rig.h, userA);
    const beforeB = balancesOf(rig.h, userB);
    const beforeC = balancesOf(rig.h, userC);

    // 1st arrival: A
    const spy1 = spyPublishes();
    const visitA = addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt });
    const res1 = recordVisitArrival(deps, {
      userId: userA,
      visitId: visitA,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });
    expect(res1).toHaveLength(1);
    expect(res1[0]).toEqual({
      mealId: created.id,
      fired: false,
      arrivedMemberKeys: [`u:${userA}`],
      creditedUserIds: [],
    });
    expect(mealStateOf(rig.h, created.id)).toBe('decided');
    expect(publishedOfType(spy1, 'meal.chengju')).toHaveLength(0);
    expect(publishedOfType(spy1, 'rewards')).toHaveLength(0);
    expect(chengjuLedgerRows(rig.h, userA, created.id)).toHaveLength(0);
    spy1.restore();

    // 2nd arrival: B
    const spy2 = spyPublishes();
    const visitB = addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt + 60_000 });
    const res2 = recordVisitArrival(deps, {
      userId: userB,
      visitId: visitB,
      placeId,
      arrivedAt: meetAt + 60_000,
      now: meetAt + 60_000,
    });
    expect(res2).toHaveLength(1);
    expect(res2[0]).toEqual({
      mealId: created.id,
      fired: true,
      arrivedMemberKeys: [`u:${userA}`, `u:${userB}`].sort(),
      creditedUserIds: [userA, userB].sort(),
    });
    expect(mealStateOf(rig.h, created.id)).toBe('done');

    const chengjuEvents = publishedOfType(spy2, 'meal.chengju');
    expect(chengjuEvents.map((e) => e.userId).sort()).toEqual([userA, userB, userC].sort());

    const rewardEvents = publishedOfType(spy2, 'rewards');
    expect(rewardEvents.map((e) => e.userId).sort()).toEqual([userA, userB].sort());
    for (const re of rewardEvents) {
      expect(re.event).toMatchObject({
        type: 'rewards',
        bites: CHENGJU_BITES,
        xp: CHENGJU_XP,
        items: [],
      });
    }
    spy2.restore();

    expect(chengjuLedgerRows(rig.h, userA, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    expect(chengjuLedgerRows(rig.h, userB, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    expect(chengjuLedgerRows(rig.h, userC, created.id)).toHaveLength(0);

    expect(balancesOf(rig.h, userA)).toEqual({
      bites: beforeA.bites + CHENGJU_BITES,
      xp: beforeA.xp + CHENGJU_XP,
    });
    expect(balancesOf(rig.h, userB)).toEqual({
      bites: beforeB.bites + CHENGJU_BITES,
      xp: beforeB.xp + CHENGJU_XP,
    });
    expect(balancesOf(rig.h, userC)).toEqual(beforeC);
  });

  it('3. late arrival in W after done credits once and emits updated event; outside W does nothing', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    const userC = addUser(rig.h, { displayName: '丙' });
    const userD = addUser(rig.h, { displayName: '丁' });
    addFriend(rig.h, userA, userB);
    addFriend(rig.h, userA, userC);
    addFriend(rig.h, userA, userD);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const cookieC = await signIn(rig, userC);
    const cookieD = await signIn(rig, userD);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'bento' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);
    await inviteAndAccept(rig, cookieA, { userId: userC, cookie: cookieC }, created.id);
    await inviteAndAccept(rig, cookieA, { userId: userD, cookie: cookieD }, created.id);

    const visitA = addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt });
    const visitB = addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt });
    recordVisitArrival(deps, {
      userId: userA,
      visitId: visitA,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });
    recordVisitArrival(deps, {
      userId: userB,
      visitId: visitB,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });
    expect(mealStateOf(rig.h, created.id)).toBe('done');

    // Late arrival C inside W (at exact upper edge)
    const spyLate = spyPublishes();
    const lateAt = meetAt + CHENGJU_WINDOW_AFTER_MS;
    const visitC = addVisitRow(rig.h, { userId: userC, placeId, arrivedAt: lateAt });
    const resC = recordVisitArrival(deps, {
      userId: userC,
      visitId: visitC,
      placeId,
      arrivedAt: lateAt,
      now: lateAt,
    });
    expect(resC).toHaveLength(1);
    expect(resC[0]).toEqual({
      mealId: created.id,
      fired: false,
      arrivedMemberKeys: [`u:${userA}`, `u:${userB}`, `u:${userC}`].sort(),
      creditedUserIds: [userC],
    });
    const lateEvents = publishedOfType(spyLate, 'meal.chengju');
    expect(lateEvents.map((e) => e.userId).sort()).toEqual([userA, userB, userC, userD].sort());
    for (const ev of lateEvents) {
      expect(ev.event.arrivedMemberKeys).toHaveLength(3);
    }
    expect(chengjuLedgerRows(rig.h, userC, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    spyLate.restore();

    // Arrival D outside W (meet + 90m + 1ms) → nothing
    const spyOut = spyPublishes();
    const outAt = meetAt + CHENGJU_WINDOW_AFTER_MS + 1;
    const visitD = addVisitRow(rig.h, { userId: userD, placeId, arrivedAt: outAt });
    const resD = recordVisitArrival(deps, {
      userId: userD,
      visitId: visitD,
      placeId,
      arrivedAt: outAt,
      now: outAt,
    });
    expect(resD).toHaveLength(0);
    expect(publishedOfType(spyOut, 'meal.chengju')).toHaveLength(0);
    expect(publishedOfType(spyOut, 'rewards')).toHaveLength(0);
    expect(chengjuLedgerRows(rig.h, userD, created.id)).toHaveLength(0);
    spyOut.restore();
  });

  it('4. idempotency: evaluate twice, visit then claim, two visits by same user', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    addFriend(rig.h, userA, userB);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'noodles' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

    const visitA = addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt });
    const visitB = addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt });
    recordVisitArrival(deps, {
      userId: userA,
      visitId: visitA,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });
    recordVisitArrival(deps, {
      userId: userB,
      visitId: visitB,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });

    // Evaluate twice
    const spy = spyPublishes();
    const again = evaluateChengju(deps, created.id, meetAt + 10_000);
    expect(again).toEqual({
      mealId: created.id,
      fired: false,
      arrivedMemberKeys: [`u:${userA}`, `u:${userB}`].sort(),
      creditedUserIds: [],
    });
    expect(publishedOfType(spy, 'meal.chengju')).toHaveLength(0);
    expect(publishedOfType(spy, 'rewards')).toHaveLength(0);

    // Same user manual claim after visit arrival
    rig.clock.set(meetAt + 20_000);
    await fixFor(rig, cookieA, GATE);
    const claimed = await claim(rig, cookieA, created.id);
    expect(claimed).toEqual({ accepted: true, arrivedAt: meetAt });
    expect(publishedOfType(spy, 'meal.chengju')).toHaveLength(0);
    expect(publishedOfType(spy, 'rewards')).toHaveLength(0);

    // Second visit by same user in W
    const visitA2 = addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt + 30_000 });
    const resA2 = recordVisitArrival(deps, {
      userId: userA,
      visitId: visitA2,
      placeId,
      arrivedAt: meetAt + 30_000,
      now: meetAt + 30_000,
    });
    for (const r of resA2) {
      expect(r.fired).toBe(false);
      expect(r.creditedUserIds).toEqual([]);
    }
    expect(publishedOfType(spy, 'meal.chengju')).toHaveLength(0);
    expect(publishedOfType(spy, 'rewards')).toHaveLength(0);
    spy.restore();

    expect(chengjuLedgerRows(rig.h, userA, created.id)).toHaveLength(2);
    expect(chengjuLedgerRows(rig.h, userB, created.id)).toHaveLength(2);
  });

  it('5. guest manual claim + user visit fires 成局; user credited +40, guest gets no ledger row', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const host = addUser(rig.h, { displayName: '主揪' });
    const hostCookie = await signIn(rig, host);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'dessert' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, hostCookie, { meetAt, mode: 'fixed', placeId });
    const guest = await joinAsGuest(rig, hostCookie, created.id, '訪客甲');

    rig.clock.set(meetAt);
    expect(await claim(rig, guest.cookie, created.id)).toEqual({
      accepted: true,
      arrivedAt: meetAt,
    });
    expect(mealStateOf(rig.h, created.id)).toBe('decided');

    const spy = spyPublishes();
    const visitHost = addVisitRow(rig.h, { userId: host, placeId, arrivedAt: meetAt + 5_000 });
    const results = recordVisitArrival(deps, {
      userId: host,
      visitId: visitHost,
      placeId,
      arrivedAt: meetAt + 5_000,
      now: meetAt + 5_000,
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      mealId: created.id,
      fired: true,
      arrivedMemberKeys: [`g:${guest.guestId}`, `u:${host}`].sort(),
      creditedUserIds: [host],
    });
    expect(mealStateOf(rig.h, created.id)).toBe('done');

    const chengjuEvents = publishedOfType(spy, 'meal.chengju');
    expect(chengjuEvents.map((e) => e.userId).sort()).toEqual([host, `g:${guest.guestId}`].sort());
    spy.restore();

    expect(chengjuLedgerRows(rig.h, host, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    const totalLedgerRows = rig.h.sqlite
      .prepare(`SELECT COUNT(*) AS n FROM ledger WHERE reason = 'chengju' AND ref_id = ?`)
      .get(created.id) as { n: number };
    expect(totalLedgerRows.n).toBe(2); // only host's bites + xp
  });

  it('6. race: concurrent meals.claimArrival via Promise.all fires 成局 once with one ledger row per user', async () => {
    const rig = makeMealRig();
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    addFriend(rig.h, userA, userB);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

    rig.clock.set(meetAt);
    await fixFor(rig, cookieA, destination(GATE, 90, 20));
    await fixFor(rig, cookieB, destination(GATE, 270, 20));

    const spy = spyPublishes();
    const [resA, resB] = await Promise.all([
      claim(rig, cookieA, created.id),
      claim(rig, cookieB, created.id),
    ]);
    expect(resA.accepted).toBe(true);
    expect(resB.accepted).toBe(true);
    expect(mealStateOf(rig.h, created.id)).toBe('done');

    const chengjuEvents = publishedOfType(spy, 'meal.chengju');
    const perRecipient = new Map<string, number>();
    for (const ev of chengjuEvents) {
      perRecipient.set(ev.userId, (perRecipient.get(ev.userId) ?? 0) + 1);
    }
    expect(perRecipient.get(userA)).toBe(1);
    expect(perRecipient.get(userB)).toBe(1);
    spy.restore();

    expect(chengjuLedgerRows(rig.h, userA, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    expect(chengjuLedgerRows(rig.h, userB, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
  });

  it('7. non-counting: left, requested, non-member, wrong place 30 m away, voided visit do not count', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const host = addUser(rig.h, { displayName: '主揪' });
    const leftUser = addUser(rig.h, { displayName: '已離開' });
    const reqUser = addUser(rig.h, { displayName: '申請中' });
    const outsider = addUser(rig.h, { displayName: '路人' });
    const wrongPlaceUser = addUser(rig.h, { displayName: '走錯店' });
    const voidedUser = addUser(rig.h, { displayName: '作廢' });

    const hostCookie = await signIn(rig, host);
    const placeP = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const placeP2 = addPlaceNear(rig.h, GATE, { dxM: 30, dyM: 0, category: 'curry' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, hostCookie, { meetAt, mode: 'fixed', placeId: placeP });

    addMealMemberRow(rig.h, created.id, { userId: leftUser, status: 'left' });
    addMealMemberRow(rig.h, created.id, { userId: reqUser, status: 'requested' });
    addMealMemberRow(rig.h, created.id, { userId: wrongPlaceUser, status: 'joined' });
    addMealMemberRow(rig.h, created.id, { userId: voidedUser, status: 'joined' });

    // Host arrives legitimately
    addVisitRow(rig.h, { userId: host, placeId: placeP, arrivedAt: meetAt });
    // Non-counting visits
    addVisitRow(rig.h, { userId: leftUser, placeId: placeP, arrivedAt: meetAt });
    addVisitRow(rig.h, { userId: reqUser, placeId: placeP, arrivedAt: meetAt });
    addVisitRow(rig.h, { userId: outsider, placeId: placeP, arrivedAt: meetAt });
    addVisitRow(rig.h, { userId: wrongPlaceUser, placeId: placeP2, arrivedAt: meetAt });
    addVisitRow(rig.h, {
      userId: voidedUser,
      placeId: placeP,
      arrivedAt: meetAt,
      status: 'voided',
    });

    const result = evaluateChengju(deps, created.id, meetAt);
    expect(result).toEqual({
      mealId: created.id,
      fired: false,
      arrivedMemberKeys: [`u:${host}`],
      creditedUserIds: [],
    });
    expect(mealStateOf(rig.h, created.id)).toBe('decided');
  });

  it('8. spoofed dwelling visit counts toward 成局', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    addFriend(rig.h, userA, userB);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

    addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt, spoofed: false });
    addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt, spoofed: true });

    const result = evaluateChengju(deps, created.id, meetAt);
    expect(result).toEqual({
      mealId: created.id,
      fired: true,
      arrivedMemberKeys: [`u:${userA}`, `u:${userB}`].sort(),
      creditedUserIds: [userA, userB].sort(),
    });
    expect(mealStateOf(rig.h, created.id)).toBe('done');
  });

  it('9. visit scan finds pre-existing dwelling visit created before the meal was decided', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '先到的人' });
    const userB = addUser(rig.h, { displayName: '後到的人' });
    addFriend(rig.h, userA, userB);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'coffee' });
    const meetAt = NOW + 15 * 60_000;
    const preArrivedAt = meetAt - 10 * 60_000; // inside W

    // Visit exists BEFORE meal is created
    addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: preArrivedAt, status: 'dwelling' });

    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

    const visitB = addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt });
    const results = recordVisitArrival(deps, {
      userId: userB,
      visitId: visitB,
      placeId,
      arrivedAt: meetAt,
      now: meetAt,
    });
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      mealId: created.id,
      fired: true,
      arrivedMemberKeys: [`u:${userA}`, `u:${userB}`].sort(),
      creditedUserIds: [userA, userB].sort(),
    });

    const rowA = rig.h.sqlite
      .prepare(
        `SELECT arrived_at AS arrivedAt, arrival_method AS method FROM meal_members
          WHERE meal_id = ? AND member_key = ?`,
      )
      .get(created.id, `u:${userA}`) as { arrivedAt: number | null; method: string | null };
    expect(rowA).toEqual({ arrivedAt: preArrivedAt, method: 'gps' });
  });

  it('10. event key form: non-friend recipient sees opaque meal ref, matching meals.get oracle', async () => {
    const rig = makeMealRig();
    const deps = makeDeps(rig);
    const userA = addUser(rig.h, { displayName: '陌生甲' });
    const userB = addUser(rig.h, { displayName: '陌生乙' });
    // Intentionally NOT friends
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const meetAt = NOW + 60 * 60_000;
    const created = await createMeal(rig, cookieA, {
      meetAt,
      mode: 'fixed',
      placeId,
      openToNearby: true,
    });
    addMealMemberRow(rig.h, created.id, { userId: userB, status: 'joined' });

    addVisitRow(rig.h, { userId: userA, placeId, arrivedAt: meetAt });
    addVisitRow(rig.h, { userId: userB, placeId, arrivedAt: meetAt });

    const spy = spyPublishes();
    const result = evaluateChengju(deps, created.id, meetAt);
    expect(result.fired).toBe(true);

    const chengjuEvents = publishedOfType(spy, 'meal.chengju');
    const eventForA = chengjuEvents.find((e) => e.userId === userA);
    const eventForB = chengjuEvents.find((e) => e.userId === userB);
    expect(eventForA).toBeDefined();
    expect(eventForB).toBeDefined();
    spy.restore();

    // B must never receive A's raw user id
    expect(eventForB?.event.arrivedMemberKeys).not.toContain(`u:${userA}`);
    expect(eventForB?.event.arrivedMemberKeys).not.toContain(userA);

    // Oracle: meals.get view for each recipient
    const viewA = await getMeal(rig, cookieA, created.id);
    const viewB = await getMeal(rig, cookieB, created.id);
    expect([...(eventForA?.event.arrivedMemberKeys ?? [])].sort()).toEqual(
      expectedArrivedKeysFromView(viewA),
    );
    expect([...(eventForB?.event.arrivedMemberKeys ?? [])].sort()).toEqual(
      expectedArrivedKeysFromView(viewB),
    );
  });

  it('11. integration: two users send presence.update fixes at P → visits enter → meal done and both credited', async () => {
    const rig = makeMealRig();
    const userA = addUser(rig.h, { displayName: '甲' });
    const userB = addUser(rig.h, { displayName: '乙' });
    addFriend(rig.h, userA, userB);
    const cookieA = await signIn(rig, userA);
    const cookieB = await signIn(rig, userB);
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 0, category: 'ramen' });
    const meetAt = NOW + 15 * 60_000;
    const created = await createMeal(rig, cookieA, { meetAt, mode: 'fixed', placeId });
    await inviteAndAccept(rig, cookieA, { userId: userB, cookie: cookieB }, created.id);

    // Stationary fixes at GATE spanning 30 s (0 s, 15 s, 30 s) trigger visit entry
    rig.clock.set(meetAt);
    await fixFor(rig, cookieA, GATE);
    await fixFor(rig, cookieB, GATE);

    rig.clock.advance(15_000);
    await fixFor(rig, cookieA, destination(GATE, 90, 5));
    await fixFor(rig, cookieB, destination(GATE, 270, 5));

    rig.clock.advance(15_000);
    await fixFor(rig, cookieA, destination(GATE, 180, 5));
    await fixFor(rig, cookieB, destination(GATE, 0, 5));

    expect(mealStateOf(rig.h, created.id)).toBe('done');
    expect(chengjuLedgerRows(rig.h, userA, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
    expect(chengjuLedgerRows(rig.h, userB, created.id)).toEqual([
      { currency: 'bites', delta: CHENGJU_BITES },
      { currency: 'xp', delta: CHENGJU_XP },
    ]);
  });
});
