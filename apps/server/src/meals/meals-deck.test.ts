/**
 * §8.3–8.4 deck acceptance tests: the deck equals `buildDeck` over the same
 * `DeckPlace` inputs, stored scores are `deckScore`, the round is frozen, the
 * why line precedence, friend signals, `fewMatches` and redeal exclusion.
 */
import {
  DAY_MS,
  DECK_SIZE,
  HOUR_MS,
  buildDeck,
  deckScore,
  haversineM,
  taipeiDay,
  walkMinutes,
  type DeckPlace,
  type MealDeckOutput,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  GATE,
  NOW,
  addFriend,
  addPlaceNear,
  addUser,
  closeMealRigs,
  createMeal,
  getDeck,
  getMeal,
  inviteAndAccept,
  makeMealRig,
  nextId,
  signIn,
  swipeEveryCard,
  type MealRig,
} from './meals-rig.fixture';

afterEach(closeMealRigs);

type HoursChoice = 'always' | 'closed' | 'unknown';

interface PlaceSpec {
  dyM: number;
  score: number;
  rating: number | null;
  hours?: HoursChoice;
  priceMin?: number | null;
  priceMax?: number | null;
}

interface PlaceRow {
  id: string;
  lat: number;
  lng: number;
  price_min: number | null;
  price_max: number | null;
  rating: number | null;
  status: string;
}

function addDessertPlace(rig: MealRig, spec: PlaceSpec): string {
  return addPlaceNear(rig.h, GATE, {
    dxM: 0,
    dyM: spec.dyM,
    category: 'dessert',
    hours: spec.hours ?? 'always',
    rating: spec.rating,
    priceMin: spec.priceMin === undefined ? 100 : spec.priceMin,
    priceMax: spec.priceMax === undefined ? 180 : spec.priceMax,
  });
}

function readPlace(rig: MealRig, id: string): PlaceRow {
  const row = rig.h.sqlite
    .prepare('SELECT id, lat, lng, price_min, price_max, rating, status FROM places WHERE id = ?')
    .get(id) as PlaceRow | undefined;
  if (row === undefined) throw new Error(`place not found: ${id}`);
  return row;
}

function setPlaceScore(rig: MealRig, placeId: string, score: number): void {
  rig.h.sqlite
    .prepare(
      `INSERT INTO place_stats
         (place_id, visitors_180d, returners_180d, revisit_rate, score, stamps_7d, solo_share, updated_at, created_at)
       VALUES (?, 10, 5, 0.5, ?, 0, 0.5, ?, ?)
       ON CONFLICT(place_id) DO UPDATE SET score = excluded.score, updated_at = excluded.updated_at`,
    )
    .run(placeId, score, NOW, NOW);
}

interface VisitOptions {
  countedAt: number;
  userId: string;
  placeId: string;
  comment?: string | null;
  hidden?: boolean;
}

function insertCountedVisit(rig: MealRig, opts: VisitOptions): void {
  rig.h.sqlite
    .prepare(
      `INSERT INTO visits
         (id, user_id, place_id, visit_day, arrived_at, pressed_at, counted_at, status, method,
          meal_id, comment, comment_at, comment_hidden, spoofed, is_mock, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 'counted', 'auto', NULL, ?, ?, ?, 0, 0, ?)`,
    )
    .run(
      nextId(),
      opts.userId,
      opts.placeId,
      taipeiDay(opts.countedAt),
      opts.countedAt - 6 * 60_000,
      opts.countedAt,
      opts.comment ?? null,
      opts.comment === undefined || opts.comment === null ? null : opts.countedAt,
      opts.hidden === true ? 1 : 0,
      opts.countedAt,
    );
}

function addTasteTag(rig: MealRig, userId: string, tag: string): void {
  rig.h.sqlite
    .prepare(
      'INSERT INTO profile_taste_tags (user_id, tag_key, position, created_at) VALUES (?, ?, 0, ?)',
    )
    .run(userId, tag, NOW);
}

function joinedUserIds(rig: MealRig, mealId: string): string[] {
  return (
    rig.h.sqlite
      .prepare(
        `SELECT user_id FROM meal_members
          WHERE meal_id = ? AND status = 'joined' AND user_id IS NOT NULL
          ORDER BY member_key`,
      )
      .all(mealId) as Array<{ user_id: string }>
  ).map((row) => row.user_id);
}

function tasteShareOf(rig: MealRig, mealId: string, cuisine: string): number {
  const users = joinedUserIds(rig, mealId);
  if (users.length === 0) return 0;
  const tagged = users.filter(
    (userId) =>
      rig.h.sqlite
        .prepare('SELECT 1 FROM profile_taste_tags WHERE user_id = ? AND tag_key = ?')
        .get(userId, cuisine) !== undefined,
  ).length;
  return tagged / users.length;
}

function hasFamiliarVisit(rig: MealRig, mealId: string, placeId: string, now: number): boolean {
  for (const userId of joinedUserIds(rig, mealId)) {
    const row = rig.h.sqlite
      .prepare(
        `SELECT 1 FROM visits
          WHERE user_id = ? AND place_id = ? AND status = 'counted' AND counted_at >= ?`,
      )
      .get(userId, placeId, now - 60 * DAY_MS);
    if (row !== undefined) return true;
  }
  return false;
}

function oraclePlace(
  rig: MealRig,
  mealId: string,
  id: string,
  spec: PlaceSpec,
  now: number,
  tasteShare: number,
): DeckPlace {
  const row = readPlace(rig, id);
  const walkM = haversineM(GATE, { lat: row.lat, lng: row.lng });
  return {
    id,
    cuisine: 'dessert',
    active: row.status === 'active',
    walkM,
    walkMin: walkMinutes(walkM),
    openAtMeet: spec.hours === 'unknown' ? null : (spec.hours ?? 'always') === 'always',
    priceMin: row.price_min,
    revisitScore: spec.score,
    rating: row.rating,
    familiar: hasFamiliarVisit(rig, mealId, id, now),
    tasteShare,
  };
}

function cardIds(deck: MealDeckOutput): string[] {
  return deck.cards.map((card) => card.placeId);
}

describe('meals.deck', () => {
  it('deals exactly the buildDeck cards and stores their deckScore', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const meetAt = NOW + 2 * HOUR_MS;
    const created = await createMeal(rig, hostCookie, { meetAt, foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    addTasteTag(rig, host, 'dessert');

    const specs: PlaceSpec[] = [
      { dyM: 60, score: 0.9, rating: 4.8 },
      { dyM: 120, score: 0.25, rating: 3.2, hours: 'closed' },
      { dyM: 180, score: 0.55, rating: null, hours: 'unknown' },
      { dyM: 240, score: 0.4, rating: 4.1, priceMax: null },
      { dyM: 300, score: 0.7, rating: 4.5, priceMin: null },
      { dyM: 360, score: 0.1, rating: 3.8 },
      { dyM: 420, score: 0.65, rating: 4.4, hours: 'closed' },
      { dyM: 480, score: 0.33, rating: 4.0, hours: 'unknown' },
    ];
    const ids = specs.map((spec) => addDessertPlace(rig, spec));
    for (const [index, id] of ids.entries()) {
      setPlaceScore(rig, id, specs[index]?.score ?? 0);
    }
    // The host has a counted visit at the second place; the friend has none.
    insertCountedVisit(rig, { userId: host, placeId: ids[1] ?? '', countedAt: NOW - 3 * DAY_MS });

    const tasteShare = tasteShareOf(rig, created.id, 'dessert');
    const places = ids.map((id, index) =>
      oraclePlace(rig, created.id, id, specs[index] ?? specs[0]!, NOW, tasteShare),
    );
    const oracle = buildDeck({
      places,
      foodFilters: ['dessert'],
      budgetMax: null,
      excludePlaceIds: [],
    });
    expect(oracle.cards).toHaveLength(DECK_SIZE);

    const deck = await getDeck(rig, hostCookie, created.id);
    expect(deck.cards.map((card) => [card.placeId, card.position])).toEqual(
      oracle.cards.map((card) => [card.placeId, card.position]),
    );

    const stored = rig.h.sqlite
      .prepare(
        'SELECT place_id, position, score FROM meal_candidates WHERE meal_id = ? AND deck_round = 1',
      )
      .all(created.id) as Array<{ place_id: string; position: number; score: number }>;
    expect(stored).toHaveLength(oracle.cards.length);
    for (const card of oracle.cards) {
      const row = stored.find((candidate) => candidate.place_id === card.placeId);
      const place = places.find((entry) => entry.id === card.placeId);
      if (place === undefined) throw new Error(`oracle place missing: ${card.placeId}`);
      expect(row?.position).toBe(card.position);
      expect(row?.score).toBeCloseTo(deckScore(place), 12);
    }
  });

  it('freezes the round once the first deck call generated it', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });
    const ids = seedEight(rig);

    const first = await getDeck(rig, cookie, created.id);
    const storedBefore = candidateScores(rig, created.id, 1);
    for (const [index, id] of ids.entries()) setPlaceScore(rig, id, 1 - index * 0.01);
    for (const id of ids) {
      rig.h.sqlite.prepare('UPDATE places SET rating = 1.0 WHERE id = ?').run(id);
    }

    const second = await getDeck(rig, cookie, created.id);
    expect(cardIds(second)).toEqual(cardIds(first));
    expect(candidateScores(rig, created.id, 1)).toEqual(storedBefore);
  });

  it('generates one candidate set from concurrent first calls', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const hostCookie = await signIn(rig, host);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    seedEight(rig);

    const members: Array<{ userId: string; cookie: string }> = [];
    for (let index = 0; index < 3; index += 1) {
      const userId = addUser(rig.h);
      addFriend(rig.h, host, userId);
      const cookie = await signIn(rig, userId);
      await inviteAndAccept(rig, hostCookie, { userId, cookie }, created.id);
      members.push({ userId, cookie });
    }

    const cookies = [hostCookie, ...members.map((member) => member.cookie)];
    const decks = await Promise.all(cookies.map((cookie) => getDeck(rig, cookie, created.id)));
    const expected = cardIds(decks[0]!);
    for (const deck of decks.slice(1)) expect(cardIds(deck)).toEqual(expected);

    const count = rig.h.sqlite
      .prepare('SELECT COUNT(*) AS n FROM meal_candidates WHERE meal_id = ? AND deck_round = 1')
      .get(created.id) as { n: number };
    expect(count.n).toBe(DECK_SIZE);
  });

  it('uses the latest visible comment, else price, else walk for the why line', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });

    const withComment = addDessertPlace(rig, { dyM: 60, score: 0.5, rating: 4.2 });
    const withPrice = addDessertPlace(rig, {
      dyM: 120,
      score: 0.5,
      rating: 4.2,
      priceMin: 100,
      priceMax: 180,
    });
    const withWalk = addDessertPlace(rig, {
      dyM: 180,
      score: 0.5,
      rating: 4.2,
      priceMin: 80,
      priceMax: null,
    });

    insertCountedVisit(rig, {
      userId: host,
      placeId: withComment,
      countedAt: NOW - 2 * DAY_MS,
      comment: '這家好吃',
    });
    insertCountedVisit(rig, {
      userId: host,
      placeId: withComment,
      countedAt: NOW - DAY_MS,
      comment: '被隱藏的心得',
      hidden: true,
    });

    const deck = await getDeck(rig, cookie, created.id);
    const commentCard = deck.cards.find((card) => card.placeId === withComment);
    const priceCard = deck.cards.find((card) => card.placeId === withPrice);
    const walkCard = deck.cards.find((card) => card.placeId === withWalk);
    expect(commentCard?.why).toBe('這家好吃');
    expect(priceCard?.why).toBe('180 內吃飽');
    expect(walkCard?.why).toBe(`步行 ${walkCard?.walkMin ?? -1} 分`);

    const row = readPlace(rig, withWalk);
    const expectedWalk = walkMinutes(haversineM(GATE, { lat: row.lat, lng: row.lng }));
    expect(walkCard?.walkMin).toBe(expectedWalk);
  });

  it("flags a friend's counted visit within seven days and nothing else", async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h, { displayName: '阿美' });
    const stranger = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const cookie = await signIn(rig, host);
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });

    const fresh = addDessertPlace(rig, { dyM: 60, score: 0.5, rating: 4.2 });
    const strangerPlace = addDessertPlace(rig, { dyM: 120, score: 0.5, rating: 4.2 });
    const stale = addDessertPlace(rig, { dyM: 180, score: 0.5, rating: 4.2 });

    insertCountedVisit(rig, {
      userId: friend,
      placeId: fresh,
      countedAt: NOW - 7 * DAY_MS + 1,
    });
    insertCountedVisit(rig, {
      userId: stranger,
      placeId: strangerPlace,
      countedAt: NOW - DAY_MS,
    });
    insertCountedVisit(rig, {
      userId: friend,
      placeId: stale,
      countedAt: NOW - 7 * DAY_MS - 1,
    });

    const deck = await getDeck(rig, cookie, created.id);
    expect(deck.cards.find((card) => card.placeId === fresh)?.friendSignal).toEqual({
      kind: 'visited',
      name: '阿美',
    });
    expect(deck.cards.find((card) => card.placeId === strangerPlace)?.friendSignal).toBeNull();
    expect(deck.cards.find((card) => card.placeId === stale)?.friendSignal).toBeNull();
  });

  it('flags fewMatches when fewer than three cards are dealt', async () => {
    const rig = makeMealRig();
    const cookie = await signIn(rig, addUser(rig.h));
    const created = await createMeal(rig, cookie, { foodKeys: ['dessert'] });
    addDessertPlace(rig, { dyM: 60, score: 0.5, rating: 4.2 });
    addDessertPlace(rig, { dyM: 120, score: 0.4, rating: 4.2 });

    const deck = await getDeck(rig, cookie, created.id);
    expect(deck.cards).toHaveLength(2);
    expect(deck.fewMatches).toBe(true);
  });

  it('never reuses a round-1 place in round 2 after a redeal', async () => {
    const rig = makeMealRig();
    const host = addUser(rig.h);
    const friend = addUser(rig.h);
    addFriend(rig.h, host, friend);
    const hostCookie = await signIn(rig, host);
    const friendCookie = await signIn(rig, friend);
    const created = await createMeal(rig, hostCookie, { foodKeys: ['dessert'] });
    await inviteAndAccept(rig, hostCookie, { userId: friend, cookie: friendCookie }, created.id);
    seedDessert(rig, 14);

    const roundOne = await getDeck(rig, hostCookie, created.id);
    expect(roundOne.round).toBe(1);
    await swipeEveryCard(rig, hostCookie, created.id, () => false);
    await swipeEveryCard(rig, friendCookie, created.id, () => false);

    const afterRedeal = await getMeal(rig, hostCookie, created.id);
    expect(afterRedeal.state).toBe('choosing');
    expect(afterRedeal.deck.round).toBe(2);
    expect(afterRedeal.decision).toBeNull();

    const roundTwo = await getDeck(rig, hostCookie, created.id);
    expect(roundTwo.round).toBe(2);
    const roundOneIds = new Set(cardIds(roundOne));
    for (const placeId of cardIds(roundTwo)) {
      expect(roundOneIds.has(placeId)).toBe(false);
    }
  });
});

function seedEight(rig: MealRig): string[] {
  const ids: string[] = [];
  for (let index = 0; index < 8; index += 1) {
    const id = addDessertPlace(rig, {
      dyM: 60 + index * 60,
      score: 0.1 + index * 0.05,
      rating: 3.5 + index * 0.1,
    });
    setPlaceScore(rig, id, 0.1 + index * 0.05);
    ids.push(id);
  }
  return ids;
}

function seedDessert(rig: MealRig, n: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < n; index += 1) {
    const id = addDessertPlace(rig, {
      dyM: 40 + index * 40,
      score: 1 - index * 0.01,
      rating: 4.5,
    });
    setPlaceScore(rig, id, 1 - index * 0.01);
    ids.push(id);
  }
  return ids;
}

function candidateScores(rig: MealRig, mealId: string, round: number): unknown {
  return rig.h.sqlite
    .prepare(
      'SELECT place_id, position, score FROM meal_candidates WHERE meal_id = ? AND deck_round = ? ORDER BY position',
    )
    .all(mealId, round);
}
