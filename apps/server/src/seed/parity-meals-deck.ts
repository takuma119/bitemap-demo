/**
 * Extra parity rows for the WP4.4 deck screens: a fresh choosing meal whose
 * first card is the v5 ticket, a unanimous curry result for deck-win and a
 * finished bento-vs-curry roulette for the roulette result. All three meet at
 * the same 12:10 校門口 as the v5 shots and reuse the seeded places/people.
 *
 * Called once from `seedParity` after `seedParitySafety`; it only ADDS rows and
 * leaves the pinned parity counts alone (the extra meals are not listed by the
 * screens whose tests count rows).
 */
import { createIdFactory, fixedClock, mulberry32, taipeiDay, taipeiTimeAt } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import {
  conversationMembers,
  conversations,
  mealCandidates,
  mealMembers,
  mealRoulette,
  meals,
  places,
  profiles,
  townSpots,
} from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

const PARITY_DECK_SEED = 0x64656b34; // "dek4"

interface PlaceRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

interface Point {
  id: string;
  lat: number;
  lng: number;
}

function memberKey(userId: string): string {
  return `u:${userId}`;
}

export function seedParityMealsDeck(tx: DbTransaction, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_DECK_SEED));

  const day = taipeiDay(now);
  const meetAt = taipeiTimeAt(day, 12 * 60 + 10);
  const timeOn = (minute: number): number => taipeiTimeAt(day, minute);

  const place = (name: string): PlaceRow => {
    const row = tx
      .select({ id: places.id, name: places.name, lat: places.lat, lng: places.lng })
      .from(places)
      .where(eq(places.name, name))
      .get();
    if (row === undefined) throw new Error(`parity place ${name} is missing`);
    return row;
  };
  const userOf = (handle: string): string => {
    const row = tx
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.handle, handle))
      .get();
    if (row === undefined) throw new Error(`parity profile ${handle} is missing`);
    return row.userId;
  };
  const spot = (): Point => {
    const row = tx
      .select({ id: townSpots.id, lat: townSpots.lat, lng: townSpots.lng })
      .from(townSpots)
      .where(eq(townSpots.name, '校門口'))
      .get();
    if (row === undefined) throw new Error('parity town has no 校門口 spot');
    return row;
  };

  const meId = userOf('xiaoqing');
  const meiId = userOf('xiaomei');
  const miaId = userOf('mia');
  const azheId = userOf('azhe');
  const meet = spot();

  const curry = place('巷口咖哩');
  const bento = place('阿嬤便當');
  const ramen = place('拉麵職人');
  const beef = place('實踐路牛肉麵');
  const douhua = place('夜市豆花');
  const egg = place('早安蛋餅屋');

  const mealRow = (input: {
    hostUserId: string;
    title: string;
    mode: 'swipe' | 'fixed';
    placeId: string | null;
    state: 'choosing' | 'decided';
    capacity: number;
    decidedAt: number | null;
    decisionKind: 'unanimous' | 'roulette' | null;
    spinStartAt: number | null;
    updatedAt: number;
    createdAt: number;
  }): {
    id: string;
    hostUserId: string;
    title: string;
    meetAt: number;
    meetLat: number;
    meetLng: number;
    meetLabel: string;
    meetSpotId: string;
    mode: 'swipe' | 'fixed';
    placeId: string | null;
    state: 'choosing' | 'decided';
    budgetMax: null;
    openToNearby: boolean;
    approvalRequired: boolean;
    womenOnly: boolean;
    sameSchoolOnly: boolean;
    capacity: number;
    deckRound: number;
    decidedAt: number | null;
    decisionKind: 'unanimous' | 'roulette' | null;
    rouletteSeed: null;
    spinStartAt: number | null;
    doneAt: null;
    isMock: boolean;
    updatedAt: number;
    version: number;
    createdAt: number;
  } => ({
    id: ids.next(),
    meetAt,
    meetLat: meet.lat,
    meetLng: meet.lng,
    meetLabel: '校門口',
    meetSpotId: meet.id,
    budgetMax: null,
    openToNearby: false,
    approvalRequired: false,
    womenOnly: false,
    sameSchoolOnly: false,
    deckRound: 1,
    rouletteSeed: null,
    doneAt: null,
    isMock: true,
    version: 1,
    ...input,
  });

  const candidates = (mealId: string): void => {
    tx.insert(mealCandidates)
      .values(
        [curry, bento, ramen, beef, douhua, egg].map((entry, position) => ({
          mealId,
          deckRound: 1,
          position,
          placeId: entry.id,
          why: position === 0 ? '香料味重，加飯免費' : null,
          score: 0,
          createdAt: meetAt - 40 * 60_000,
        })),
      )
      .run();
  };

  const addChat = (mealId: string, userIds: readonly string[], at: number): void => {
    const conversationId = ids.next();
    tx.insert(conversations)
      .values({
        id: conversationId,
        kind: 'meal',
        mealId,
        dmKey: null,
        lastMessageAt: at,
        createdAt: at,
      })
      .run();
    tx.insert(conversationMembers)
      .values(
        userIds.map((userId) => ({
          conversationId,
          memberKey: memberKey(userId),
          lastReadMessageId: null,
          muted: false,
          joinedAt: at,
          leftAt: null,
          createdAt: at,
        })),
      )
      .run();
  };

  const addMembers = (
    mealId: string,
    memberUserIds: readonly string[],
    opts: { done: boolean; status: 'fresh' | 'result' },
  ): void => {
    const joinMinutes = [11 * 60 + 40, 11 * 60 + 41, 11 * 60 + 42, 11 * 60 + 43];
    memberUserIds.forEach((userId, index) => {
      const joinedAt = timeOn(joinMinutes[index] ?? 11 * 60 + 43);
      let etaMin: number | null = null;
      let arrivedAt: number | null = null;
      if (opts.status === 'result') {
        if (userId === meiId) etaMin = 3;
        else if (userId === azheId) etaMin = 5;
        else if (userId === miaId) arrivedAt = timeOn(12 * 60 + 3);
      }
      tx.insert(mealMembers)
        .values({
          mealId,
          memberKey: memberKey(userId),
          userId,
          guestId: null,
          role: index === 0 ? 'host' : 'member',
          status: 'joined',
          joinedAt,
          swipeDoneAt: opts.done ? timeOn(12 * 60 + 5) : null,
          etaMin,
          etaAt: null,
          arrivedAt,
          arrivalMethod: arrivedAt === null ? null : 'manual',
          createdAt: joinedAt,
        })
        .run();
    });
  };

  // 1. A fresh deck for the choose shot (card one is 巷口咖哩, 1/6).
  const chooseMeal = mealRow({
    hostUserId: meId,
    title: '一起吃 巷口咖哩',
    mode: 'swipe',
    placeId: null,
    state: 'choosing',
    capacity: 2,
    decidedAt: null,
    decisionKind: null,
    spinStartAt: null,
    updatedAt: now,
    createdAt: meetAt - 30 * 60_000,
  });
  tx.insert(meals).values(chooseMeal).run();
  candidates(chooseMeal.id);
  addMembers(chooseMeal.id, [meId], { done: false, status: 'fresh' });
  addChat(chooseMeal.id, [meId], now);

  // 2. Unanimous 巷口咖哩 for deck-win.
  const winDecisionAt = timeOn(12 * 60);
  const winMeal = mealRow({
    hostUserId: meId,
    title: '全員想吃咖哩',
    mode: 'swipe',
    placeId: curry.id,
    state: 'decided',
    capacity: 4,
    decidedAt: winDecisionAt,
    decisionKind: 'unanimous',
    spinStartAt: null,
    updatedAt: winDecisionAt,
    createdAt: meetAt - 40 * 60_000,
  });
  tx.insert(meals).values(winMeal).run();
  candidates(winMeal.id);
  addMembers(winMeal.id, [meId, meiId, miaId, azheId], { done: true, status: 'result' });
  addChat(winMeal.id, [meId, meiId, miaId, azheId], winDecisionAt);

  // 3. A finished bento-vs-curry roulette for the result shot.
  const spinDecisionAt = now - 60_000;
  const rouletteMeal = mealRow({
    hostUserId: meId,
    title: '轉盤便當',
    mode: 'swipe',
    placeId: bento.id,
    state: 'decided',
    capacity: 4,
    decidedAt: spinDecisionAt,
    decisionKind: 'roulette',
    spinStartAt: spinDecisionAt + 3_000,
    updatedAt: spinDecisionAt,
    createdAt: meetAt - 40 * 60_000,
  });
  tx.insert(meals).values(rouletteMeal).run();
  candidates(rouletteMeal.id);
  addMembers(rouletteMeal.id, [meId, meiId, miaId, azheId], {
    done: true,
    status: 'result',
  });
  addChat(rouletteMeal.id, [meId, meiId, miaId, azheId], spinDecisionAt);
  tx.insert(mealRoulette)
    .values([
      { mealId: rouletteMeal.id, position: 0, placeId: curry.id, createdAt: spinDecisionAt },
      { mealId: rouletteMeal.id, position: 1, placeId: bento.id, createdAt: spinDecisionAt },
    ])
    .run();
}
