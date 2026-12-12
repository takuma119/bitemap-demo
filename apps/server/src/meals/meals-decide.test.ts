/**
 * §8.5/§8.9 decision acceptance tests: every finishing pattern equals the
 * pure `decide` oracle over the stored candidates, redeals, the host's
 * decideNow, the race triggers and the empty-pool cancellation.
 */
import {
  MEAL_ERRORS,
  SPIN_START_DELAY_MS,
  decide,
  type DecideCandidate,
  type DecideInput,
  type DecideSwipe,
  type Decision,
  type MealDecideNowOutput,
  type MealSwipeOutput,
} from '@bitemap/shared';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEV_APP_SECRET, deriveAppKeys } from '../secrets';
import { isDemoScenario, pinDemoRouletteWinner } from './decisions';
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
  errorOf,
  eventsOfType,
  getDeck,
  getMeal,
  inviteAndAccept,
  joinAsGuest,
  makeMealRig,
  signIn,
  spyPublishes,
  swipeEveryCard,
  type MealRig,
} from './meals-rig.fixture';

afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env.DEMO_SCENARIO;
  await closeMealRigs();
});

const SECRET = deriveAppKeys(DEV_APP_SECRET).roulette.toString('hex');

type FinishPattern = 'unanimous' | 'most' | 'tie2' | 'tie3' | 'all_no';

interface Crew {
  host: string;
  hostCookie: string;
  members: Array<{ cookie: string }>;
  mealId: string;
}

function expectMealError(
  response: LightMyRequestResponse,
  code: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN',
  httpStatus: number,
  message: string,
): void {
  expect(response.statusCode).toBe(httpStatus);
  expect(errorOf(response)).toEqual({ code, message, httpStatus });
}

function seedDessert(rig: MealRig, n: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < n; index += 1) {
    ids.push(
      addPlaceNear(rig.h, GATE, {
        dxM: 0,
        dyM: 40 + index * 40,
        category: 'dessert',
      }),
    );
  }
  return ids;
}

async function makeCrew(
  rig: MealRig,
  opts: { memberCount: number; guest: boolean },
): Promise<Crew> {
  const host = addUser(rig.h);
  const hostCookie = await signIn(rig, host);
  const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
  const members: Array<{ cookie: string }> = [];
  const userTargets = opts.memberCount - 1 - (opts.guest ? 1 : 0);
  for (let index = 0; index < userTargets; index += 1) {
    const userId = addUser(rig.h);
    addFriend(rig.h, host, userId);
    const cookie = await signIn(rig, userId);
    await inviteAndAccept(rig, hostCookie, { userId, cookie }, created.id);
    members.push({ cookie });
  }
  if (opts.guest) {
    const guest = await joinAsGuest(rig, hostCookie, created.id, '訪客甲');
    members.push({ cookie: guest.cookie });
  }
  return { host, hostCookie, members, mealId: created.id };
}

function likesFor(
  pattern: FinishPattern,
  memberIndex: number,
  memberCount: number,
  cards: string[],
): Set<string> {
  const card = (index: number): string => cards[index] ?? '';
  switch (pattern) {
    case 'unanimous':
      return new Set([card(0)]);
    case 'most':
      return memberIndex < memberCount - 1 ? new Set([card(0)]) : new Set([card(1)]);
    case 'tie2':
      return new Set([card(memberIndex % 2)]);
    case 'tie3':
      return new Set([card(memberIndex % 3)]);
    case 'all_no':
      return new Set();
  }
}

/** Plays `rounds` full swipe rounds; the last round finishes the meal. */
async function play(
  rig: MealRig,
  crew: Crew,
  pattern: FinishPattern,
  rounds: number,
): Promise<void> {
  const cookies = [crew.hostCookie, ...crew.members.map((member) => member.cookie)];
  const start = (await getMeal(rig, crew.hostCookie, crew.mealId)).deck.round;
  for (let round = 1; round <= rounds; round += 1) {
    const deck = await getDeck(rig, crew.hostCookie, crew.mealId);
    expect(deck.round).toBe(start + round - 1);
    const cards = deck.cards.map((entry) => entry.placeId);
    for (const [index, cookie] of cookies.entries()) {
      const liked = likesFor(pattern, index, cookies.length, cards);
      await swipeEveryCard(rig, cookie, crew.mealId, (placeId) => liked.has(placeId));
    }
    if (round < rounds) {
      const view = await getMeal(rig, crew.hostCookie, crew.mealId);
      expect(view.deck.round).toBe(start + round);
      expect(view.decision).toBeNull();
    }
  }
}

function storedCandidates(rig: MealRig, mealId: string, round: number): DecideCandidate[] {
  return rig.h.sqlite
    .prepare(
      `SELECT place_id AS placeId, position, score FROM meal_candidates
        WHERE meal_id = ? AND deck_round = ? ORDER BY position`,
    )
    .all(mealId, round) as DecideCandidate[];
}

function storedMembers(rig: MealRig, mealId: string): Array<{ key: string; finished: boolean }> {
  const rows = rig.h.sqlite
    .prepare(
      `SELECT member_key AS key, swipe_done_at AS done FROM meal_members
        WHERE meal_id = ? AND status = 'joined' ORDER BY member_key`,
    )
    .all(mealId) as Array<{ key: string; done: number | null }>;
  return rows.map((row) => ({ key: row.key, finished: row.done !== null }));
}

function storedSwipes(rig: MealRig, mealId: string, round: number): DecideSwipe[] {
  const rows = rig.h.sqlite
    .prepare(
      `SELECT member_key AS memberKey, place_id AS placeId, liked FROM meal_swipes
        WHERE meal_id = ? AND deck_round = ? ORDER BY member_key, place_id`,
    )
    .all(mealId, round) as Array<{ memberKey: string; placeId: string; liked: number }>;
  return rows.map((row) => ({ ...row, liked: row.liked === 1 }));
}

function oracleFor(
  rig: MealRig,
  mealId: string,
  trigger: DecideInput['trigger'],
  round: number,
  decidedAt: number,
): Decision {
  return decide(
    {
      members: storedMembers(rig, mealId),
      candidates: storedCandidates(rig, mealId, round),
      swipes: storedSwipes(rig, mealId, round),
      trigger,
      mealId,
      decidedAt,
      round,
      secret: SECRET,
    },
    nodeHmacSha256,
  );
}

function mealVersion(rig: MealRig, mealId: string): number {
  const row = rig.h.sqlite.prepare('SELECT version FROM meals WHERE id = ?').get(mealId) as
    { version: number } | undefined;
  if (row === undefined) throw new Error(`meal not found: ${mealId}`);
  return row.version;
}

async function expectStoredDecision(
  rig: MealRig,
  mealId: string,
  cookie: string,
  expected: Exclude<Decision, { kind: 'redeal' }>,
  decidedAt: number,
): Promise<void> {
  const row = rig.h.sqlite
    .prepare(
      `SELECT state, decision_kind AS kind, place_id AS placeId, decided_at AS decidedAt,
              spin_start_at AS spinStartAt, version FROM meals WHERE id = ?`,
    )
    .get(mealId) as
    | {
        state: string;
        kind: string | null;
        placeId: string | null;
        decidedAt: number | null;
        spinStartAt: number | null;
        version: number;
      }
    | undefined;
  if (row === undefined) throw new Error(`meal not found: ${mealId}`);
  expect(row.state).toBe('decided');
  expect(row.kind).toBe(expected.kind);
  expect(row.placeId).toBe(expected.placeId);
  expect(row.decidedAt).toBe(decidedAt);
  expect(row.version).toBeGreaterThan(0);

  if (expected.kind === 'roulette') {
    expect(row.spinStartAt).toBe(decidedAt + SPIN_START_DELAY_MS);
    const tied = (
      rig.h.sqlite
        .prepare(
          'SELECT place_id AS placeId FROM meal_roulette WHERE meal_id = ? ORDER BY position',
        )
        .all(mealId) as Array<{ placeId: string }>
    ).map((entry) => entry.placeId);
    expect(tied).toEqual(expected.tied);
    const view = await getMeal(rig, cookie, mealId);
    expect(view.decision?.roulette).toEqual({
      tied: expected.tied,
      winnerId: expected.placeId,
    });
  } else {
    expect(row.spinStartAt).toBeNull();
  }
}

describe('meals decision', () => {
  it('matches decide for unanimous, most, both ties and all-no at the cap', async () => {
    const cases: Array<{
      pattern: FinishPattern;
      memberCount: number;
      guest: boolean;
      rounds: number;
    }> = [
      { pattern: 'unanimous', memberCount: 2, guest: true, rounds: 1 },
      { pattern: 'most', memberCount: 3, guest: false, rounds: 1 },
      { pattern: 'tie2', memberCount: 4, guest: true, rounds: 1 },
      { pattern: 'tie3', memberCount: 3, guest: false, rounds: 1 },
      { pattern: 'all_no', memberCount: 2, guest: false, rounds: 3 },
    ];

    for (const testCase of cases) {
      const rig = makeMealRig();
      seedDessert(rig, 20);
      const crew = await makeCrew(rig, testCase);
      await play(rig, crew, testCase.pattern, testCase.rounds);

      const expected = oracleFor(
        rig,
        crew.mealId,
        'all_finished',
        testCase.rounds,
        rig.clock.now(),
      );
      if (expected.kind === 'redeal') throw new Error('expected a final decision');
      await expectStoredDecision(rig, crew.mealId, crew.hostCookie, expected, rig.clock.now());
    }
  });

  it('never auto-decides a solo meal but lets the host decide now', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });

    const deck = await getDeck(rig, cookie, created.id);
    const favourite = deck.cards[0]?.placeId;
    if (favourite === undefined) throw new Error('solo deck is empty');
    await swipeEveryCard(rig, cookie, created.id, (placeId) => placeId === favourite);

    const waiting = await getMeal(rig, cookie, created.id);
    expect(waiting.state).toBe('choosing');
    expect(waiting.decision).toBeNull();

    const decidedAt = rig.clock.now();
    const result = data<MealDecideNowOutput>(
      await call(rig, cookie, 'meals.decideNow', { id: created.id }),
    );
    const expected = oracleFor(rig, created.id, 'host_now', 1, decidedAt);
    if (expected.kind === 'redeal') throw new Error('expected a final decision');
    expect(result.decision).toMatchObject({
      kind: expected.kind,
      placeId: expected.placeId,
      decidedAt,
    });
    await expectStoredDecision(rig, created.id, cookie, expected, decidedAt);
  });

  it('redeals on all-no rounds 1 and 2 and falls back on round 3', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 20);
    const crew = await makeCrew(rig, { memberCount: 2, guest: false });

    const roundOne = new Set(
      (await getDeck(rig, crew.hostCookie, crew.mealId)).cards.map((c) => c.placeId),
    );
    await play(rig, crew, 'all_no', 1);
    const afterFirst = await getMeal(rig, crew.hostCookie, crew.mealId);
    expect(afterFirst.deck.round).toBe(2);
    expect(afterFirst.decision).toBeNull();
    const done = rig.h.sqlite
      .prepare(
        `SELECT swipe_done_at AS done FROM meal_members
          WHERE meal_id = ? AND status = 'joined'`,
      )
      .all(crew.mealId) as Array<{ done: number | null }>;
    expect(done.every((row) => row.done === null)).toBe(true);

    const roundTwo = new Set(
      (await getDeck(rig, crew.hostCookie, crew.mealId)).cards.map((c) => c.placeId),
    );
    for (const placeId of roundTwo) expect(roundOne.has(placeId)).toBe(false);

    await play(rig, crew, 'all_no', 1);
    const afterSecond = await getMeal(rig, crew.hostCookie, crew.mealId);
    expect(afterSecond.deck.round).toBe(3);

    const roundThree = new Set(
      (await getDeck(rig, crew.hostCookie, crew.mealId)).cards.map((c) => c.placeId),
    );
    for (const placeId of roundThree) {
      expect(roundOne.has(placeId) || roundTwo.has(placeId)).toBe(false);
    }

    await play(rig, crew, 'all_no', 1);
    const expected = oracleFor(rig, crew.mealId, 'all_finished', 3, rig.clock.now());
    expect(expected.kind).toBe('fallback');
    if (expected.kind === 'redeal') throw new Error('expected a final decision');
    await expectStoredDecision(rig, crew.mealId, crew.hostCookie, expected, rig.clock.now());
  });

  it('rejects host redeal before a deck and at the round cap', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 20);
    const crew = await makeCrew(rig, { memberCount: 2, guest: false });

    const beforeDeck = await call(rig, crew.hostCookie, 'meals.redeal', { id: crew.mealId });
    expectMealError(beforeDeck, 'CONFLICT', 409, MEAL_ERRORS.MEAL_STATE);

    await play(rig, crew, 'all_no', 1);
    await play(rig, crew, 'all_no', 1);
    await getDeck(rig, crew.hostCookie, crew.mealId);

    const atCap = await call(rig, crew.hostCookie, 'meals.redeal', { id: crew.mealId });
    expectMealError(atCap, 'CONFLICT', 409, MEAL_ERRORS.MEAL_REDEAL_CAP);
  });

  it('decides exactly once when the last swipe and decideNow race', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 10);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);

    let swipeWon = 0;
    let decideNowWon = 0;
    for (let iteration = 0; iteration < 20; iteration += 1) {
      const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
      await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
      const deck = await getDeck(rig, hostCookie, created.id);
      const cards = deck.cards.map((card) => card.placeId);
      const lastCard = cards[cards.length - 1];
      if (lastCard === undefined) throw new Error('deck is empty');
      await swipeEveryCard(rig, hostCookie, created.id, (placeId) => placeId === cards[0]);
      for (const placeId of cards.slice(0, -1)) {
        data<MealSwipeOutput>(
          await call(rig, friendCookie, 'meals.swipe', {
            id: created.id,
            placeId,
            liked: false,
          }),
        );
      }

      const before = mealVersion(rig, created.id);
      const spy = spyPublishes();
      const [lastSwipe, decideNow] = await Promise.all([
        call(rig, friendCookie, 'meals.swipe', {
          id: created.id,
          placeId: lastCard,
          liked: true,
        }),
        call(rig, hostCookie, 'meals.decideNow', { id: created.id }),
      ]);
      expect(decideNow.statusCode).toBe(200);
      expect(mealVersion(rig, created.id)).toBe(before + 1);

      const decidedAt = rig.clock.now();
      let trigger: DecideInput['trigger'];
      if (lastSwipe.statusCode === 200) {
        swipeWon += 1;
        trigger = 'all_finished';
      } else {
        decideNowWon += 1;
        expectMealError(lastSwipe, 'CONFLICT', 409, MEAL_ERRORS.MEAL_STATE);
        const storedLastCard = rig.h.sqlite
          .prepare(
            `SELECT 1 FROM meal_swipes
              WHERE meal_id = ? AND deck_round = ? AND member_key = ? AND place_id = ?`,
          )
          .get(created.id, 1, `u:${friend}`, lastCard);
        expect(storedLastCard).toBeUndefined();
        trigger = 'host_now';
      }
      const oracle = oracleFor(rig, created.id, trigger, 1, decidedAt);
      if (oracle.kind === 'redeal') throw new Error('expected a final decision');
      await expectStoredDecision(rig, created.id, hostCookie, oracle, decidedAt);
      expect(eventsOfType(spy, host, 'meal.decided')).toHaveLength(1);
      expect(eventsOfType(spy, friend, 'meal.decided')).toHaveLength(1);
      spy.restore();
    }
    // Which side wins is scheduler-dependent; the counters are diagnostic only.
    void swipeWon;
    void decideNowWon;
  });

  it('decides exactly once when the deadline job and decideNow race', async () => {
    const rig = makeMealRig();
    seedDessert(rig, 8);
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);

    for (let iteration = 0; iteration < 8; iteration += 1) {
      rig.clock.set(NOW);
      const meetAt = NOW + 15 * 60_000;
      const created = await createMeal(rig, hostCookie, { meetAt, foodKeys: ['dessert'] });
      await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
      rig.clock.set(meetAt);

      const spy = spyPublishes();
      const [, decideNow] = await Promise.all([
        rig.app.jobs.runDue(),
        call(rig, hostCookie, 'meals.decideNow', { id: created.id }),
      ]);
      expect(decideNow.statusCode).toBe(200);
      const view = await getMeal(rig, hostCookie, created.id);
      expect(view.state).toBe('decided');
      expect(eventsOfType(spy, host, 'meal.decided')).toHaveLength(1);
      expect(eventsOfType(spy, friend, 'meal.decided')).toHaveLength(1);
      spy.restore();
    }
  });

  it('returns the stored decision and publishes nothing on a repeat decideNow', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const placeId = addPlaceNear(rig.h, GATE, { dxM: 0, dyM: 90, category: 'dessert' });
    const created = await createMeal(rig, cookie, { mode: 'fixed', placeId });

    const first = data<MealDecideNowOutput>(
      await call(rig, cookie, 'meals.decideNow', { id: created.id }),
    );
    const spy = spyPublishes();
    const second = data<MealDecideNowOutput>(
      await call(rig, cookie, 'meals.decideNow', { id: created.id }),
    );
    expect(second.decision).toEqual(first.decision);
    const mealEvents = spy.entries.filter(
      (entry) => entry.event.type.startsWith('meal.') || entry.event.type === 'message',
    );
    expect(mealEvents).toHaveLength(0);
    spy.restore();
  });

  it('rejects non-candidates and swipes after the decision, and re-swipes update the like', async () => {
    const rig = makeMealRig();
    const ids = seedDessert(rig, 9);
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });

    const deck = await getDeck(rig, cookie, created.id);
    const card = deck.cards[0];
    if (card === undefined) throw new Error('deck is empty');
    const cardSet = new Set(deck.cards.map((entry) => entry.placeId));
    const outsider = ids.find((id) => !cardSet.has(id));
    if (outsider === undefined) throw new Error('every seeded place made the deck');

    const notCandidate = await call(rig, cookie, 'meals.swipe', {
      id: created.id,
      placeId: outsider,
      liked: true,
    });
    expectMealError(notCandidate, 'BAD_REQUEST', 400, MEAL_ERRORS.MEAL_NOT_CANDIDATE);

    data<MealSwipeOutput>(
      await call(rig, cookie, 'meals.swipe', {
        id: created.id,
        placeId: card.placeId,
        liked: true,
      }),
    );
    data<MealSwipeOutput>(
      await call(rig, cookie, 'meals.swipe', {
        id: created.id,
        placeId: card.placeId,
        liked: false,
      }),
    );
    const reSwiped = await getDeck(rig, cookie, created.id);
    expect(reSwiped.mySwipes.find((entry) => entry.placeId === card.placeId)?.liked).toBe(false);

    data<MealDecideNowOutput>(await call(rig, cookie, 'meals.decideNow', { id: created.id }));
    const afterDecision = await call(rig, cookie, 'meals.swipe', {
      id: created.id,
      placeId: card.placeId,
      liked: true,
    });
    expectMealError(afterDecision, 'CONFLICT', 409, MEAL_ERRORS.MEAL_STATE);
  });

  it('cancels with a system line when no place matches even after widening', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, {
      meet: { lat: 24, lng: 121, label: '很遠的地方' },
      foodKeys: ['dessert'],
    });

    await call(rig, cookie, 'meals.decideNow', { id: created.id });

    const view = await getMeal(rig, cookie, created.id);
    expect(view.state).toBe('cancelled');
    const bodies = (
      rig.h.sqlite
        .prepare(
          `SELECT m.body FROM messages m
            JOIN conversations c ON c.id = m.conversation_id
           WHERE c.meal_id = ? AND m.kind = 'system'`,
        )
        .all(created.id) as Array<{ body: string }>
    ).map((row) => row.body);
    expect(bodies).toContain('附近找不到符合的店，飯局取消了');
  });
});

describe('B3 demo roulette pin', () => {
  const NAMES = new Map([
    ['id-ramen', '拉麵職人'],
    ['id-curry', '巷口咖哩'],
    ['id-bento', '阿嬤便當'],
  ]);
  const nameOf = (placeId: string): string | null => NAMES.get(placeId) ?? null;
  // The HMAC winner is the curry place; only the pin may move it to ramen.
  const rawRoulette: Decision = {
    kind: 'roulette',
    placeId: 'id-curry',
    tied: ['id-curry', 'id-ramen', 'id-bento'],
    winnerIndex: 0,
  };

  it('reads DEMO_SCENARIO from the environment unless overridden', () => {
    delete process.env.DEMO_SCENARIO;
    expect(isDemoScenario()).toBe(false);
    expect(isDemoScenario(true)).toBe(true);
    process.env.DEMO_SCENARIO = 'on';
    expect(isDemoScenario()).toBe(true);
    expect(isDemoScenario(false)).toBe(false);
    process.env.DEMO_SCENARIO = 'off';
    expect(isDemoScenario()).toBe(false);
  });

  it('pins 拉麵職人 on the lunch meal in demo mode, keeping the tied set', () => {
    const pinned = pinDemoRouletteWinner(rawRoulette, '午餐四人組', nameOf, true);
    expect(pinned).toEqual({
      kind: 'roulette',
      placeId: 'id-ramen',
      tied: ['id-curry', 'id-ramen', 'id-bento'],
      winnerIndex: 1,
    });
  });

  it('leaves the HMAC winner alone when demo is off or the title differs', () => {
    expect(pinDemoRouletteWinner(rawRoulette, '午餐四人組', nameOf, false)).toBe(rawRoulette);
    expect(pinDemoRouletteWinner(rawRoulette, '宵夜團', nameOf, true)).toBe(rawRoulette);
    expect(pinDemoRouletteWinner(rawRoulette, '晚餐四人組', nameOf, true)).toBe(rawRoulette);
  });

  it('leaves non-roulette decisions and ties without 拉麵職人 alone', () => {
    const most: Decision = { kind: 'most', placeId: 'id-ramen' };
    expect(pinDemoRouletteWinner(most, '午餐四人組', nameOf, true)).toBe(most);
    const noRamen: Decision = {
      kind: 'roulette',
      placeId: 'id-curry',
      tied: ['id-curry', 'id-bento'],
      winnerIndex: 0,
    };
    expect(pinDemoRouletteWinner(noRamen, '午餐四人組', nameOf, true)).toBe(noRamen);
  });

  async function playDemoTie(opts: {
    rig: MealRig;
    demo: boolean;
    title: string;
  }): Promise<{ crew: Crew; ramenId: string; otherId: string }> {
    const { rig, title } = opts;
    if (opts.demo) process.env.DEMO_SCENARIO = 'on';
    else delete process.env.DEMO_SCENARIO;
    const ids = seedDessert(rig, 6);
    const ramenId = ids[0] ?? '';
    rig.h.sqlite.prepare('UPDATE places SET name = ? WHERE id = ?').run('拉麵職人', ramenId);
    const crew = await makeCrew(rig, { memberCount: 4, guest: false });
    rig.h.sqlite.prepare('UPDATE meals SET title = ? WHERE id = ?').run(title, crew.mealId);
    const deck = await getDeck(rig, crew.hostCookie, crew.mealId);
    const cards = deck.cards.map((entry) => entry.placeId);
    expect(cards).toContain(ramenId);
    const otherId = cards.find((placeId) => placeId !== ramenId) ?? '';
    const cookies = [crew.hostCookie, ...crew.members.map((member) => member.cookie)];
    for (const [index, cookie] of cookies.entries()) {
      const likedId = index % 2 === 0 ? ramenId : otherId;
      await swipeEveryCard(rig, cookie, crew.mealId, (placeId) => placeId === likedId);
    }
    return { crew, ramenId, otherId };
  }

  it('stores 拉麵職人 as the winner on a demo tie in 午餐四人組, spin timing intact', async () => {
    const rig = makeMealRig();
    const spy = spyPublishes();
    try {
      const { crew, ramenId } = await playDemoTie({ rig, demo: true, title: '午餐四人組' });
      const decidedAt = rig.clock.now();
      const oracle = oracleFor(rig, crew.mealId, 'all_finished', 1, decidedAt);
      if (oracle.kind === 'redeal') throw new Error('expected a final decision');
      expect(oracle.kind).toBe('roulette');
      await expectStoredDecision(
        rig,
        crew.mealId,
        crew.hostCookie,
        { ...oracle, placeId: ramenId },
        decidedAt,
      );
      const decided = eventsOfType(spy, crew.host, 'meal.decided');
      expect(decided).toHaveLength(1);
      expect(decided[0]?.placeId).toBe(ramenId);
      expect(decided[0]?.roulette?.winnerId).toBe(ramenId);
      expect(decided[0]?.roulette?.placeIds).toContain(ramenId);
      expect(decided[0]?.roulette?.spinStartAt).toBe(decidedAt + SPIN_START_DELAY_MS);
    } finally {
      spy.restore();
    }
  });

  it('keeps the standard HMAC winner when demo is off', async () => {
    const rig = makeMealRig();
    const { crew } = await playDemoTie({ rig, demo: false, title: '午餐四人組' });
    const decidedAt = rig.clock.now();
    const oracle = oracleFor(rig, crew.mealId, 'all_finished', 1, decidedAt);
    if (oracle.kind === 'redeal') throw new Error('expected a final decision');
    expect(oracle.kind).toBe('roulette');
    await expectStoredDecision(rig, crew.mealId, crew.hostCookie, oracle, decidedAt);
  });

  it('keeps the standard HMAC winner on a demo tie under another title', async () => {
    const rig = makeMealRig();
    const { crew } = await playDemoTie({ rig, demo: true, title: '宵夜團' });
    const decidedAt = rig.clock.now();
    const oracle = oracleFor(rig, crew.mealId, 'all_finished', 1, decidedAt);
    if (oracle.kind === 'redeal') throw new Error('expected a final decision');
    expect(oracle.kind).toBe('roulette');
    await expectStoredDecision(rig, crew.mealId, crew.hostCookie, oracle, decidedAt);
  });
});
