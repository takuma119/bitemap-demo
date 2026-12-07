/**
 * Extra parity rows for the WP3.5 friends screen: the 一起吃過 counts v5 shows
 * on its three friend rows, and the co-arrival suggestion card (a second Mia
 * who ate 巷口咖哩 with 小晴 within the seven-day window and is not a friend).
 *
 * Called at the end of the `seedParity` transaction. It only ADDS rows; the
 * existing parity rows stay untouched because other screens depend on them.
 */
import {
  DAY_MS,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals, places, profiles, users } from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

/** Independent of the main parity factory so the id streams never collide. */
const PARITY_FRIENDS_SEED = 0x66726e64; // "frnd"

/** The four extra 阿哲 meals and the two extra 小美 meals (v5's ate counts). */
const MORE_DONE_MEALS = [
  { handle: 'azhe', label: '拉麵職人', daysAgo: 10 },
  { handle: 'azhe', label: '阿嬤便當', daysAgo: 12 },
  { handle: 'azhe', label: '夜市豆花', daysAgo: 14 },
  { handle: 'azhe', label: '巷口咖哩', daysAgo: 16 },
  { handle: 'xiaomei', label: '早安蛋餅屋', daysAgo: 11 },
  { handle: 'xiaomei', label: '珍奶研究所', daysAgo: 13 },
] as const;

/** The suggested person: a second Mia, corn like v5's card, not a friend. */
const SUGGESTED = { displayName: 'Mia', handle: 'mia2', daysAgo: 2 } as const;

interface MealTimes {
  meetAt: number;
  createdAt: number;
  joinedAt: number;
  arrivedAt: number;
  doneAt: number;
}

function timesFor(now: number, daysAgo: number): MealTimes {
  const meetAt = taipeiTimeAt(taipeiDay(now - daysAgo * DAY_MS), 12 * 60);
  return {
    meetAt,
    createdAt: meetAt - 20 * 60_000,
    joinedAt: meetAt - 15 * 60_000,
    arrivedAt: meetAt - 2 * 60_000,
    doneAt: meetAt + 60 * 60_000,
  };
}

function insertDoneMeal(
  tx: DbTransaction,
  mealId: string,
  hostId: string,
  peerId: string,
  title: string,
  times: MealTimes,
  place: { id: string; lat: number; lng: number } | null,
): void {
  tx.insert(meals)
    .values({
      id: mealId,
      hostUserId: hostId,
      title,
      meetAt: times.meetAt,
      meetLat: place?.lat ?? 0,
      meetLng: place?.lng ?? 0,
      meetLabel: place === null ? '校門口' : title,
      meetSpotId: null,
      mode: 'fixed',
      placeId: place?.id ?? null,
      state: 'done',
      budgetMax: null,
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
      capacity: 2,
      deckRound: 1,
      decidedAt: times.meetAt - 10 * 60_000,
      decisionKind: 'fixed',
      rouletteSeed: null,
      spinStartAt: null,
      doneAt: times.doneAt,
      isMock: true,
      updatedAt: times.doneAt,
      version: 1,
      createdAt: times.createdAt,
    })
    .run();

  for (const member of [
    { id: hostId, role: 'host' as const },
    { id: peerId, role: 'member' as const },
  ]) {
    tx.insert(mealMembers)
      .values({
        mealId,
        memberKey: `u:${member.id}`,
        userId: member.id,
        guestId: null,
        role: member.role,
        status: 'joined',
        joinedAt: times.joinedAt,
        swipeDoneAt: null,
        etaMin: null,
        etaAt: null,
        arrivedAt: times.arrivedAt,
        arrivalMethod: 'manual',
        createdAt: times.joinedAt,
      })
      .run();
  }
}

export function seedParityFriends(tx: DbTransaction, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_FRIENDS_SEED));
  const me = tx
    .select({
      userId: profiles.userId,
      townId: profiles.townId,
      schoolId: profiles.schoolId,
    })
    .from(profiles)
    .where(eq(profiles.handle, 'xiaoqing'))
    .get();
  if (me === undefined) throw new Error('parity-friends needs 小晴');

  const point = (id: string): { id: string; lat: number; lng: number } => {
    const row = tx
      .select({ id: places.id, lat: places.lat, lng: places.lng })
      .from(places)
      .where(eq(places.id, id))
      .get();
    if (row === undefined) throw new Error(`parity-friends is missing place ${id}`);
    return row;
  };

  const curry = tx
    .select({ id: places.id, name: places.name })
    .from(places)
    .where(eq(places.name, '巷口咖哩'))
    .get();
  if (curry === undefined) throw new Error('parity-friends is missing 巷口咖哩');

  // The extra 一起吃過 meals: friends only, so they never become suggestions.
  for (const done of MORE_DONE_MEALS) {
    const friend = tx
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.handle, done.handle))
      .get();
    if (friend === undefined) throw new Error(`parity-friends is missing ${done.handle}`);
    insertDoneMeal(
      tx,
      ids.next(),
      me.userId,
      friend.userId,
      `上次一起吃 ${done.label}`,
      timesFor(now, done.daysAgo),
      null,
    );
  }

  // The suggested person (second Mia) and the 巷口咖哩 co-arrival. is_mock
  // stays 0: parity's integrity test counts exactly six mock users.
  const suggestedId = ids.next();
  tx.insert(users)
    .values({
      id: suggestedId,
      phoneE164: null,
      role: 'user',
      status: 'active',
      isMock: false,
      adultConfirmedAt: now - 120 * DAY_MS,
      createdAt: now - 100 * DAY_MS,
      deletedAt: null,
    })
    .run();
  tx.insert(profiles)
    .values({
      userId: suggestedId,
      displayName: SUGGESTED.displayName,
      handle: SUGGESTED.handle,
      species: 'corn',
      colour: 'orig',
      hat: null,
      acc: null,
      budgetBand: 'any',
      visibility: 'anon',
      townId: me.townId,
      homeLat: 24.958127,
      homeLng: 121.242146,
      gender: null,
      lineId: null,
      schoolId: me.schoolId,
      schoolVerifiedAt: null,
      totalXp: 0,
      bitesBalance: 0,
      titleKey: 'newbie',
      phoneSearchable: true,
      mockVisible: true,
      demoLocationOn: false,
      demoLat: null,
      demoLng: null,
      clockSpeed: 1,
      deckTaught: true,
      tableRulesAckAt: now - 80 * DAY_MS,
      onboardingDoneAt: now - 80 * DAY_MS,
      updatedAt: now,
      createdAt: now - 100 * DAY_MS,
    })
    .run();

  insertDoneMeal(
    tx,
    ids.next(),
    me.userId,
    suggestedId,
    `一起吃 ${curry.name}`,
    timesFor(now, SUGGESTED.daysAgo),
    point(curry.id),
  );
}
