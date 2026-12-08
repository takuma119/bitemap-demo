/**
 * Extra parity rows for the WP4.6 開放飯局 screen: 害羞的蛋餅's open table at
 * 12:30 校門口, with 小美 and 剛下課的番茄 already seated (v5's shot), the two
 * rule tags (approval + same school) and the host's taste tags.
 *
 * Called once from `seedParity` after `seedParityMealsDeck`; it only ADDS rows
 * and leaves the pinned parity counts alone.
 */
import { createIdFactory, fixedClock, mulberry32, taipeiDay, taipeiTimeAt } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { mealMembers, meals, profileTasteTags, profiles, townSpots } from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

const PARITY_TABLE_SEED = 0x7461626c; // "tabl"

export function seedParityMealsTable(tx: DbTransaction, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_TABLE_SEED));
  const day = taipeiDay(now);
  const meetAt = taipeiTimeAt(day, 12 * 60 + 30);
  const timeOn = (minute: number): number => taipeiTimeAt(day, minute);

  const userOf = (handle: string): string => {
    const row = tx
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.handle, handle))
      .get();
    if (row === undefined) throw new Error(`parity profile ${handle} is missing`);
    return row.userId;
  };
  const spot = tx
    .select({ id: townSpots.id, lat: townSpots.lat, lng: townSpots.lng })
    .from(townSpots)
    .where(eq(townSpots.name, '校門口'))
    .get();
  if (spot === undefined) throw new Error('parity town has no 校門口 spot');

  const hostId = userOf('danbing');
  const meiId = userOf('xiaomei');
  const tomatoId = userOf('fanqie');
  const mealId = ids.next();

  tx.insert(meals)
    .values({
      id: mealId,
      hostUserId: hostId,
      title: '害羞的蛋餅 的開放飯局',
      meetAt,
      meetLat: spot.lat,
      meetLng: spot.lng,
      meetLabel: '校門口',
      meetSpotId: spot.id,
      mode: 'swipe',
      placeId: null,
      state: 'choosing',
      budgetMax: null,
      openToNearby: true,
      approvalRequired: true,
      womenOnly: false,
      sameSchoolOnly: true,
      capacity: 5,
      deckRound: 1,
      decidedAt: null,
      decisionKind: null,
      rouletteSeed: null,
      spinStartAt: null,
      doneAt: null,
      isMock: true,
      updatedAt: now,
      version: 1,
      createdAt: timeOn(11 * 60 + 40),
    })
    .run();

  const seat = (
    userId: string,
    role: 'host' | 'member',
    joinedMinute: number,
  ): typeof mealMembers.$inferInsert => ({
    mealId,
    memberKey: `u:${userId}`,
    userId,
    guestId: null,
    role,
    status: 'joined',
    joinedAt: timeOn(joinedMinute),
    swipeDoneAt: null,
    etaMin: null,
    etaAt: null,
    arrivedAt: null,
    arrivalMethod: null,
    createdAt: timeOn(joinedMinute),
  });

  tx.insert(mealMembers)
    .values([
      seat(hostId, 'host', 11 * 60 + 45),
      seat(meiId, 'member', 11 * 60 + 50),
      seat(tomatoId, 'member', 11 * 60 + 55),
    ])
    .run();

  tx.insert(profileTasteTags)
    .values([
      { userId: hostId, tagKey: 'breakfast', position: 0, createdAt: timeOn(9 * 60) },
      { userId: hostId, tagKey: 'dessert', position: 1, createdAt: timeOn(9 * 60) },
    ])
    .run();
}
