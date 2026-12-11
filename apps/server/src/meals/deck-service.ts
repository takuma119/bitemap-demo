/**
 * Deck generation and the `meals.deck` read (§8.3–§8.4, §8.9).
 *
 * The first call of a round reads the pool, runs the pure `buildDeck` and
 * inserts the six candidates in ONE synchronous better-sqlite3 transaction,
 * so concurrent first calls observe a single frozen set. Reads later reuse it.
 */
import {
  DAY_MS,
  DECK_MIN_PLACES,
  DECK_VISIT_WINDOW_DAYS,
  DECK_WIDEN_RADIUS_M,
  buildDeck,
  closesAt,
  haversineM,
  openState,
  walkMinutes,
  type CuisineKey,
  type DeckCard,
  type DeckPlace,
  type FoodKey,
  type HoursInterval,
  type MealDeckCard,
  type MealDeckOutput,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { Context } from '../trpc/context';
import { joinedUserIds, mealCaller, type MealRow } from './access';

export interface StoredCandidate {
  placeId: string;
  position: number;
  score: number;
  why: string | null;
}

interface PlaceRow {
  id: string;
  name: string;
  category: CuisineKey;
  lat: number;
  lng: number;
  address: string | null;
  priceMin: number | null;
  priceMax: number | null;
  rating: number | null;
  ratingCount: number | null;
  status: string;
}

/** This round's stored candidates, ordered by position. */
export function readCandidates(h: DbHandle, mealId: string, round: number): StoredCandidate[] {
  return h.sqlite
    .prepare(
      `SELECT place_id AS placeId, position, score, why
         FROM meal_candidates
        WHERE meal_id = ? AND deck_round = ?
        ORDER BY position`,
    )
    .all(mealId, round) as StoredCandidate[];
}

export function deckOpened(h: DbHandle, mealId: string, round: number): boolean {
  const row = h.sqlite
    .prepare('SELECT 1 AS hit FROM meal_candidates WHERE meal_id = ? AND deck_round = ? LIMIT 1')
    .get(mealId, round) as { hit: number } | undefined;
  return row !== undefined;
}

export function filtersLocked(h: DbHandle, mealId: string): boolean {
  return deckOpened(h, mealId, 1);
}

function placeRows(h: DbHandle, meal: MealRow): PlaceRow[] {
  const dLat = 0.02;
  const dLng = 0.03;
  return h.sqlite
    .prepare(
      `SELECT id, name, category, lat, lng, address,
              price_min AS priceMin, price_max AS priceMax,
              rating, rating_count AS ratingCount, status
         FROM places
        WHERE status = 'active'
          AND lat BETWEEN ? AND ?
          AND lng BETWEEN ? AND ?`,
    )
    .all(
      meal.meetLat - dLat,
      meal.meetLat + dLat,
      meal.meetLng - dLng,
      meal.meetLng + dLng,
    ) as PlaceRow[];
}

function hoursByPlace(h: DbHandle, ids: readonly string[]): Map<string, HoursInterval[]> {
  const byPlace = new Map<string, HoursInterval[]>();
  if (ids.length === 0) return byPlace;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT place_id AS placeId, weekday, open_min AS openMin, close_min AS closeMin
         FROM place_hours WHERE place_id IN (${placeholders})`,
    )
    .all(...ids) as Array<HoursInterval & { placeId: string }>;
  for (const row of rows) {
    const list = byPlace.get(row.placeId) ?? [];
    list.push({ weekday: row.weekday, openMin: row.openMin, closeMin: row.closeMin });
    byPlace.set(row.placeId, list);
  }
  return byPlace;
}

function revisitScores(h: DbHandle, ids: readonly string[]): Map<string, number> {
  const byPlace = new Map<string, number>();
  if (ids.length === 0) return byPlace;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT place_id AS placeId, score FROM place_stats WHERE place_id IN (${placeholders})`,
    )
    .all(...ids) as Array<{ placeId: string; score: number }>;
  for (const row of rows) byPlace.set(row.placeId, row.score);
  return byPlace;
}

function cuisineTagShare(
  h: DbHandle,
  mealId: string,
  cuisines: readonly CuisineKey[],
): Map<CuisineKey, number> {
  const users = joinedUserIds(h, mealId);
  const shares = new Map<CuisineKey, number>();
  if (users.length === 0) {
    for (const cuisine of cuisines) shares.set(cuisine, 0);
    return shares;
  }
  const placeholders = users.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT tag_key AS tagKey, COUNT(*) AS n
         FROM profile_taste_tags
        WHERE user_id IN (${placeholders})
        GROUP BY tag_key`,
    )
    .all(...users) as Array<{ tagKey: string; n: number }>;
  const counts = new Map(rows.map((row) => [row.tagKey, row.n]));
  for (const cuisine of cuisines) shares.set(cuisine, (counts.get(cuisine) ?? 0) / users.length);
  return shares;
}

function familiarPlaces(
  h: DbHandle,
  mealId: string,
  placeIds: readonly string[],
  now: number,
): Set<string> {
  const familiar = new Set<string>();
  const users = joinedUserIds(h, mealId);
  if (users.length === 0 || placeIds.length === 0) return familiar;
  const userPlaceholders = users.map(() => '?').join(', ');
  const placePlaceholders = placeIds.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT DISTINCT place_id AS placeId FROM visits
        WHERE user_id IN (${userPlaceholders})
          AND place_id IN (${placePlaceholders})
          AND status = 'counted'
          AND counted_at >= ?`,
    )
    .all(...users, ...placeIds, now - DECK_VISIT_WINDOW_DAYS * DAY_MS) as Array<{
    placeId: string;
  }>;
  for (const row of rows) familiar.add(row.placeId);
  return familiar;
}

function foodFiltersOf(h: DbHandle, mealId: string): FoodKey[] {
  return h.sqlite
    .prepare(
      'SELECT food_key AS foodKey FROM meal_food_filters WHERE meal_id = ? ORDER BY food_key',
    )
    .all(mealId)
    .map((row) => (row as { foodKey: FoodKey }).foodKey);
}

function earlierPlaceIds(h: DbHandle, mealId: string, round: number): string[] {
  return h.sqlite
    .prepare(
      'SELECT DISTINCT place_id AS placeId FROM meal_candidates WHERE meal_id = ? AND deck_round < ?',
    )
    .all(mealId, round)
    .map((row) => (row as { placeId: string }).placeId);
}

/** The §8.3 `DeckPlace` inputs for a meal's meet point, at `now`. */
export function deckPlacesFor(h: DbHandle, meal: MealRow, now: number): DeckPlace[] {
  const rows = placeRows(h, meal);
  const placeIds = rows.map((row) => row.id);
  const hours = hoursByPlace(h, placeIds);
  const revisits = revisitScores(h, placeIds);
  const cuisines = [...new Set(rows.map((row) => row.category))];
  const tasteShares = cuisineTagShare(h, meal.id, cuisines);
  const familiar = familiarPlaces(h, meal.id, placeIds, now);
  const places: DeckPlace[] = [];
  for (const row of rows) {
    const walkM = haversineM(
      { lat: meal.meetLat, lng: meal.meetLng },
      { lat: row.lat, lng: row.lng },
    );
    const weekly = hours.get(row.id) ?? null;
    places.push({
      id: row.id,
      cuisine: row.category,
      active: row.status === 'active',
      walkM,
      walkMin: walkMinutes(walkM),
      openAtMeet: openState(weekly, meal.meetAt)?.open ?? null,
      priceMin: row.priceMin,
      revisitScore: revisits.get(row.id) ?? 0,
      rating: row.rating,
      familiar: familiar.has(row.id),
      tasteShare: tasteShares.get(row.category) ?? 0,
    });
  }
  return places;
}

/** Inserts this round's candidates when absent; never awaits inside the transaction. */
export function ensureDeck(h: DbHandle, clockNow: () => number, meal: MealRow): void {
  if (deckOpened(h, meal.id, meal.deckRound)) return;
  const now = clockNow();
  h.sqlite.transaction(() => {
    if (deckOpened(h, meal.id, meal.deckRound)) return;
    const rows = placeRows(h, meal);
    const placeIds = rows.map((row) => row.id);
    const hours = hoursByPlace(h, placeIds);
    const allPlaces = deckPlacesFor(h, meal, now);
    const places = allPlaces.filter((place) => place.walkM <= DECK_WIDEN_RADIUS_M);
    const deck = buildDeck({
      places,
      foodFilters: foodFiltersOf(h, meal.id),
      budgetMax: meal.budgetMax,
      excludePlaceIds: earlierPlaceIds(h, meal.id, meal.deckRound),
    });
    if (deck.cards.length === 0) return;
    const whyByPlace = whyLines(
      h,
      deck.cards,
      rows,
      meal.meetAt,
      new Map(places.map((place) => [place.id, place.walkMin])),
      hours,
    );
    const insert = h.sqlite.prepare(
      `INSERT INTO meal_candidates (meal_id, deck_round, position, place_id, why, score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    const insertOption = h.sqlite.prepare(
      `INSERT INTO meal_options (meal_id, place_id, position, score, added_by_member_key, created_at)
       VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM meal_options WHERE meal_id = ?), ?, ?, ?)
       ON CONFLICT(meal_id, place_id) DO NOTHING`,
    );
    for (const card of deck.cards) {
      insert.run(
        meal.id,
        meal.deckRound,
        card.position,
        card.placeId,
        whyByPlace.get(card.placeId) ?? null,
        card.score,
        now,
      );
      insertOption.run(meal.id, card.placeId, meal.id, card.score, `u:${meal.hostUserId}`, now);
    }
  })();
}

/** The §8.4 why line per candidate place. */
function whyLines(
  h: DbHandle,
  cards: readonly DeckCard[],
  rows: readonly PlaceRow[],
  meetAt: number,
  walkMinutesById: ReadonlyMap<string, number>,
  hours: ReadonlyMap<string, HoursInterval[]>,
): Map<string, string> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const why = new Map<string, string>();
  for (const card of cards) {
    const row = byId.get(card.placeId);
    if (row === undefined) continue;
    const comment = h.sqlite
      .prepare(
        `SELECT comment FROM visits
          WHERE place_id = ? AND status = 'counted' AND comment IS NOT NULL AND comment_hidden = 0
          ORDER BY COALESCE(comment_at, counted_at) DESC LIMIT 1`,
      )
      .get(row.id) as { comment: string } | undefined;
    if (comment !== undefined && comment.comment.trim() !== '') {
      why.set(row.id, comment.comment);
      continue;
    }
    if (row.priceMax !== null) {
      why.set(row.id, `${row.priceMax} 內吃飽`);
      continue;
    }
    const walkMin = walkMinutesById.get(row.id) ?? 0;
    if (walkMin > 0) {
      why.set(row.id, `步行 ${walkMin} 分`);
      continue;
    }
    const close = closesAt(hours.get(row.id) ?? null, meetAt);
    if (close !== null) why.set(row.id, `營業到 ${close}`);
  }
  return why;
}

function hoursOf(h: DbHandle, placeId: string): HoursInterval[] | null {
  const rows = h.sqlite
    .prepare(
      'SELECT weekday, open_min AS openMin, close_min AS closeMin FROM place_hours WHERE place_id = ?',
    )
    .all(placeId) as HoursInterval[];
  return rows.length === 0 ? null : rows;
}

function friendVisited(
  h: DbHandle,
  callerUserId: string | null,
  placeIds: readonly string[],
  now: number,
): Map<string, string> {
  const result = new Map<string, string>();
  if (callerUserId === null || placeIds.length === 0) return result;
  const friendIds = h.sqlite
    .prepare(
      `SELECT CASE WHEN user_low = ? THEN user_high ELSE user_low END AS friendId
         FROM friendships WHERE user_low = ? OR user_high = ?`,
    )
    .all(callerUserId, callerUserId, callerUserId)
    .map((row) => (row as { friendId: string }).friendId);
  if (friendIds.length === 0) return result;
  const userPlaceholders = friendIds.map(() => '?').join(', ');
  const placePlaceholders = placeIds.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT v.place_id AS placeId, p.display_name AS name, v.counted_at AS countedAt
         FROM visits v
         JOIN profiles p ON p.user_id = v.user_id
        WHERE v.user_id IN (${userPlaceholders})
          AND v.place_id IN (${placePlaceholders})
          AND v.status = 'counted'
          AND v.counted_at >= ?
        ORDER BY v.counted_at DESC`,
    )
    .all(...friendIds, ...placeIds, now - 7 * DAY_MS) as Array<{
    placeId: string;
    name: string;
    countedAt: number;
  }>;
  for (const row of rows) {
    if (!result.has(row.placeId)) result.set(row.placeId, row.name);
  }
  return result;
}

function placeViews(
  h: DbHandle,
  meal: MealRow,
  candidates: readonly StoredCandidate[],
): Map<string, PlaceRow> {
  if (candidates.length === 0) return new Map();
  const ids = candidates.map((candidate) => candidate.placeId);
  const placeholders = ids.map(() => '?').join(', ');
  const rows = h.sqlite
    .prepare(
      `SELECT id, name, category, lat, lng, address,
              price_min AS priceMin, price_max AS priceMax,
              rating, rating_count AS ratingCount, status
         FROM places WHERE id IN (${placeholders})`,
    )
    .all(...ids) as PlaceRow[];
  return new Map(rows.map((row) => [row.id, row]));
}

/** Whether this viewer already saw the deck teach animation. */
export function deckTaught(ctx: Context): boolean {
  if (ctx.userId === null) return false;
  const row = ctx.h.sqlite
    .prepare('SELECT deck_taught AS taught FROM profiles WHERE user_id = ?')
    .get(ctx.userId) as { taught: number } | undefined;
  return row?.taught === 1;
}

/** `meals.markTaught`: users remember it on their profile; guests are a no-op. */
export function markDeckTaught(ctx: Context): { ok: true } {
  if (ctx.userId !== null) {
    ctx.h.sqlite
      .prepare('UPDATE profiles SET deck_taught = 1, updated_at = ? WHERE user_id = ?')
      .run(Math.trunc(ctx.clock.now()), ctx.userId);
  }
  return { ok: true };
}

/** The `meals.deck` payload for the caller's current round. */
export function deckView(ctx: Context, meal: MealRow): MealDeckOutput {
  const caller = mealCaller(ctx);
  const now = Math.trunc(ctx.clock.now());
  if (meal.state === 'choosing') {
    ensureDeck(ctx.h, () => Math.trunc(ctx.clock.now()), meal);
  }
  const candidates = readCandidates(ctx.h, meal.id, meal.deckRound);
  const places = placeViews(ctx.h, meal, candidates);
  const friendSignals = friendVisited(
    ctx.h,
    caller.userId,
    candidates.map((candidate) => candidate.placeId),
    now,
  );
  const meet = { lat: meal.meetLat, lng: meal.meetLng };
  const cards: MealDeckCard[] = [];
  for (const candidate of candidates) {
    const place = places.get(candidate.placeId);
    if (place === undefined) continue;
    const weekly = hoursOf(ctx.h, place.id);
    const walkM = haversineM(meet, { lat: place.lat, lng: place.lng });
    const friendName = friendSignals.get(place.id);
    cards.push({
      placeId: place.id,
      position: candidate.position,
      name: place.name,
      category: place.category,
      address: place.address,
      lat: place.lat,
      lng: place.lng,
      walkMin: walkMinutes(walkM),
      priceMin: place.priceMin,
      priceMax: place.priceMax,
      openAtMeet: openState(weekly, meal.meetAt)?.open ?? null,
      closesAtMeet: closesAt(weekly, meal.meetAt),
      why: candidate.why,
      rating: place.rating,
      ratingCount: place.ratingCount,
      friendSignal: friendName === undefined ? null : { kind: 'visited', name: friendName },
    });
  }
  const mySwipes = ctx.h.sqlite
    .prepare(
      `SELECT place_id AS placeId, liked FROM meal_swipes
        WHERE meal_id = ? AND deck_round = ? AND member_key = ?
        ORDER BY place_id`,
    )
    .all(meal.id, meal.deckRound, caller.memberKey) as Array<{ placeId: string; liked: number }>;
  return {
    round: meal.deckRound,
    fewMatches: cards.length < DECK_MIN_PLACES,
    serverNow: now,
    cards,
    mySwipes: mySwipes.map((row) => ({ placeId: row.placeId, liked: row.liked === 1 })),
    taught: deckTaught(ctx),
  };
}
