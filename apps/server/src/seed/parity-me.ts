/**
 * Extra parity rows for `me.get` (WP1.3a): the v5 me screen needs three
 * 一起吃過 friends, which the original v5 world does not seed. Everything is
 * additive; existing parity rows are never touched.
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
import { mealMembers, meals, profiles, townSpots } from '../db/schema';

/** Independent of the main parity factory so the two id streams never collide. */
const PARITY_ME_SEED = 0x6d657061; // "mepa"

/** The three 一起吃過 friends and the label each done meal met at. */
const DONE_MEALS = [
  { handle: 'azhe', label: '拉麵職人', daysAgo: 3 },
  { handle: 'xiaomei', label: '夜市豆花', daysAgo: 6 },
  { handle: 'mia', label: '巷口咖哩', daysAgo: 9 },
] as const;

export function seedParityMe(h: DbHandle, meId: string, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_ME_SEED));
  const me = h.db
    .select({ townId: profiles.townId })
    .from(profiles)
    .where(eq(profiles.userId, meId))
    .get();
  if (me === undefined) throw new Error('parity-me needs the 小晴 profile');

  // Places are inserted later in seedParity, so the done meals meet at the
  // school gate, which seedBase has already written.
  const spot = h.db
    .select({ id: townSpots.id, lat: townSpots.lat, lng: townSpots.lng })
    .from(townSpots)
    .where(eq(townSpots.name, '校門口'))
    .get();
  if (spot === undefined) throw new Error('parity-me needs the 校門口 spot');

  // Three done meals, each with both of us present, so 一起吃過 is 3.
  for (const done of DONE_MEALS) {
    const friend = h.db
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.handle, done.handle))
      .get();
    if (friend === undefined) {
      throw new Error(`parity-me is missing ${done.handle}`);
    }

    const day = taipeiDay(now - done.daysAgo * DAY_MS);
    const meetAt = taipeiTimeAt(day, 12 * 60);
    const mealId = ids.next();
    h.db
      .insert(meals)
      .values({
        id: mealId,
        hostUserId: meId,
        title: `上次一起吃 ${done.label}`,
        meetAt,
        meetLat: spot.lat,
        meetLng: spot.lng,
        meetLabel: '校門口',
        meetSpotId: null,
        mode: 'fixed',
        placeId: null,
        state: 'done',
        budgetMax: null,
        openToNearby: false,
        approvalRequired: false,
        womenOnly: false,
        sameSchoolOnly: false,
        capacity: 2,
        deckRound: 1,
        decidedAt: meetAt - 10 * 60_000,
        decisionKind: 'fixed',
        rouletteSeed: null,
        spinStartAt: null,
        doneAt: meetAt + 60 * 60_000,
        isMock: true,
        updatedAt: meetAt + 60 * 60_000,
        version: 1,
        createdAt: meetAt - 20 * 60_000,
      })
      .run();

    for (const member of [
      { id: meId, role: 'host' as const },
      { id: friend.userId, role: 'member' as const },
    ]) {
      h.db
        .insert(mealMembers)
        .values({
          mealId,
          memberKey: `u:${member.id}`,
          userId: member.id,
          guestId: null,
          role: member.role,
          status: 'joined',
          joinedAt: meetAt - 15 * 60_000,
          swipeDoneAt: null,
          etaMin: null,
          etaAt: null,
          arrivedAt: meetAt - 2 * 60_000,
          arrivalMethod: 'manual',
          createdAt: meetAt - 15 * 60_000,
        })
        .run();
    }
  }
}
