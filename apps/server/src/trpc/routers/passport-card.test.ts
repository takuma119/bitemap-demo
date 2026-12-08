import {
  CUISINE_KEYS,
  DAY_MS,
  TASTE_TAG_KEYS,
  fixedClock,
  levelForXp,
  taipeiDay,
  taipeiTimeAt,
  type CuisineKey,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import {
  blocks,
  friendships,
  mealMembers,
  meals,
  places,
  profileTasteTags,
  profiles,
  schools,
  towns,
  users,
  visits,
} from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import {
  BASE_NOW,
  createCaller,
  createMutableClock,
  createRewardsRig,
  createRewardsUser,
} from '../../rewards/rewards-rig.fixture';

const rig = createRewardsRig();

afterAll(() => {
  rig.closeAll();
});

function insertTown(h: ReturnType<typeof rig.makeDb>, ids: ReturnType<typeof createRuntimeIds>) {
  const townId = ids.next();
  h.db
    .insert(towns)
    .values({
      id: townId,
      slug: `town-${townId.slice(-6)}`,
      name: '測試小鎮',
      short: '測試',
      districtLabel: '中壢 · 中原',
      centerLat: 24.957,
      centerLng: 121.241,
      radiusM: 2000,
      createdAt: BASE_NOW,
    })
    .run();
  return townId;
}

function insertPlace(
  h: ReturnType<typeof rig.makeDb>,
  ids: ReturnType<typeof createRuntimeIds>,
  townId: string,
  category: CuisineKey,
  name: string,
  status: 'active' | 'closed' = 'active',
) {
  const placeId = ids.next();
  h.db
    .insert(places)
    .values({
      id: placeId,
      townId,
      name,
      category,
      lat: 24.957,
      lng: 121.241,
      hoursSource: 'mock',
      searchName: name,
      searchInitials: '',
      status,
      source: 'mock',
      isMock: true,
      updatedAt: BASE_NOW,
      createdAt: BASE_NOW,
    })
    .run();
  return placeId;
}

function insertCountedVisit(
  h: ReturnType<typeof rig.makeDb>,
  ids: ReturnType<typeof createRuntimeIds>,
  userId: string,
  placeId: string,
  countedAt: number,
  isMock = false,
) {
  const visitId = ids.next();
  h.db
    .insert(visits)
    .values({
      id: visitId,
      userId,
      placeId,
      visitDay: taipeiDay(countedAt),
      status: 'counted',
      arrivedAt: countedAt - 180_000,
      countedAt,
      method: 'auto',
      commentHidden: false,
      spoofed: false,
      isMock,
      createdAt: countedAt,
    })
    .run();
  return visitId;
}

function insertDoneMeal(
  h: ReturnType<typeof rig.makeDb>,
  ids: ReturnType<typeof createRuntimeIds>,
  userId: string,
  townId: string,
  meetAt: number,
  arrived: boolean,
) {
  const mealId = ids.next();
  h.db
    .insert(meals)
    .values({
      id: mealId,
      hostUserId: userId,
      title: '測試飯局',
      meetAt,
      meetLat: 24.957,
      meetLng: 121.241,
      meetLabel: '測試地點',
      mode: 'fixed',
      state: 'done',
      openToNearby: false,
      approvalRequired: false,
      womenOnly: false,
      sameSchoolOnly: false,
      capacity: 4,
      deckRound: 1,
      version: 1,
      isMock: false,
      createdAt: meetAt - 3600_000,
      updatedAt: meetAt,
    })
    .run();

  h.db
    .insert(mealMembers)
    .values({
      mealId,
      memberKey: `u:${userId}`,
      userId,
      role: 'host',
      status: 'joined',
      arrivedAt: arrived ? meetAt : null,
      joinedAt: meetAt - 3600_000,
      createdAt: meetAt - 3600_000,
    })
    .run();
  return mealId;
}

describe('stamps.passport and stamps.history', () => {
  it('matches SQL oracle counts and pages through all 13 stamped places with limit 5', async () => {
    const h = rig.makeDb();
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const userId = createRewardsUser(h);
    const townId = insertTown(h, ids);

    // 15 active places + 1 closed place
    const placeIds: string[] = [];
    for (let i = 0; i < 15; i += 1) {
      const cat: CuisineKey = i < 3 ? 'ramen' : i < 5 ? 'bento' : 'snack';
      placeIds.push(insertPlace(h, ids, townId, cat, `店家 ${i + 1}`, 'active'));
    }
    insertPlace(h, ids, townId, 'coffee', '已歇業', 'closed');

    // Stamp 13 distinct places (some twice, some mock visits)
    for (let i = 0; i < 13; i += 1) {
      const pId = placeIds[i]!;
      insertCountedVisit(h, ids, userId, pId, BASE_NOW + i * 1000, i % 2 === 0);
    }
    // Second visit to place 0 on the next Taipei day
    insertCountedVisit(h, ids, userId, placeIds[0]!, BASE_NOW + DAY_MS, false);

    const caller = createCaller(h, { userId });
    const passport = await caller.stamps.passport({ townId });

    // SQL oracle
    const oracleTotal = (
      h.sqlite
        .prepare(`SELECT COUNT(*) AS c FROM places WHERE town_id = ? AND status = 'active'`)
        .get(townId) as { c: number }
    ).c;
    const oracleStamped = (
      h.sqlite
        .prepare(
          `SELECT COUNT(DISTINCT v.place_id) AS c
             FROM visits v JOIN places p ON p.id = v.place_id
            WHERE v.user_id = ? AND v.status = 'counted' AND p.town_id = ?`,
        )
        .get(userId, townId) as { c: number }
    ).c;

    expect(passport.areaName).toBe('中壢 · 中原');
    expect(passport.total).toBe(oracleTotal);
    expect(passport.stamped).toBe(oracleStamped);
    expect(passport.recent).toHaveLength(13);
    expect(passport.recent[0]?.placeId).toBe(placeIds[0]);
    expect(passport.recent[0]?.countedAt).toBe(BASE_NOW + DAY_MS);

    const ramenGear = passport.gear.find((g) => g.cuisine === 'ramen');
    expect(ramenGear).toMatchObject({ cuisine: 'ramen', count: 3, need: 3 });

    // Page through history with limit 5 over 13 places -> 5 + 5 + 3, each place once.
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    while (pages < 10) {
      const page = await caller.stamps.history({ townId, limit: 5, cursor });
      pages += 1;
      for (const item of page.items) seen.push(item.placeId);
      if (page.nextCursor === null) break;
      cursor = page.nextCursor;
    }

    expect(pages).toBe(3);
    expect(seen).toHaveLength(13);
    expect(new Set(seen).size).toBe(13);
  });
});

describe('me.card and me.monthRecap', () => {
  it('enforces friend/block/mockVisible/school rules on me.card', async () => {
    const h = rig.makeDb();
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const townId = insertTown(h, ids);

    const meId = createRewardsUser(h);
    const friendId = createRewardsUser(h);
    const strangerId = createRewardsUser(h);
    const blockedFriendId = createRewardsUser(h);
    const mockFriendId = createRewardsUser(h);
    h.db.update(users).set({ isMock: true }).where(eq(users.id, mockFriendId)).run();

    // School: verified for me, unverified for friend
    const schoolId = ids.next();
    h.db
      .insert(schools)
      .values({ id: schoolId, name: '中原大學', emailDomain: 'cycu.edu.tw', createdAt: BASE_NOW })
      .run();
    h.db
      .update(profiles)
      .set({ schoolId, schoolVerifiedAt: BASE_NOW, totalXp: 600 })
      .where(eq(profiles.userId, meId))
      .run();
    h.db
      .update(profiles)
      .set({ schoolId, schoolVerifiedAt: null })
      .where(eq(profiles.userId, friendId))
      .run();

    const sampleTag = TASTE_TAG_KEYS[0];
    h.db
      .insert(profileTasteTags)
      .values({ userId: meId, tagKey: sampleTag, position: 0, createdAt: BASE_NOW })
      .run();

    const addFriend = (a: string, b: string) => {
      const [userLow, userHigh] = a < b ? [a, b] : [b, a];
      h.db
        .insert(friendships)
        .values({ userLow, userHigh, source: 'qr', createdAt: BASE_NOW })
        .run();
    };
    addFriend(meId, friendId);
    addFriend(meId, blockedFriendId);
    addFriend(meId, mockFriendId);

    h.db
      .insert(blocks)
      .values({ blockerId: blockedFriendId, blockedId: meId, createdAt: BASE_NOW })
      .run();

    // Add 2 stamps (2 cuisines) + 1 done arrived meal for me
    const p1 = insertPlace(h, ids, townId, 'ramen', '拉麵店');
    const p2 = insertPlace(h, ids, townId, 'curry', '咖哩店');
    insertCountedVisit(h, ids, meId, p1, BASE_NOW);
    insertCountedVisit(h, ids, meId, p2, BASE_NOW + 1000);
    insertDoneMeal(h, ids, meId, townId, BASE_NOW, true);

    const caller = createCaller(h, { userId: meId });

    // Own card
    const myCard = await caller.me.card();
    expect(myCard.isMe).toBe(true);
    expect(myCard.school).toBe('中原大學');
    expect(myCard.level).toBe(levelForXp(600).level);
    expect(myCard.tasteTags).toEqual([sampleTag]);
    expect(myCard.stats).toEqual({ stamps: 2, cuisines: 2, meals: 1 });

    // Friend card (unverified school -> null)
    const friendCard = await caller.me.card({ userId: friendId });
    expect(friendCard.isMe).toBe(false);
    expect(friendCard.school).toBeNull();

    // Stranger & blocked friend -> NOT_FOUND
    await expect(caller.me.card({ userId: strangerId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<TRPCError>);
    await expect(caller.me.card({ userId: blockedFriendId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<TRPCError>);

    // Mock friend visible when mockVisible = true, NOT_FOUND when false
    const mockCard = await caller.me.card({ userId: mockFriendId });
    expect(mockCard.userId).toBe(mockFriendId);

    h.db.update(profiles).set({ mockVisible: false }).where(eq(profiles.userId, meId)).run();
    await expect(caller.me.card({ userId: mockFriendId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<TRPCError>);
  });

  it('respects Taipei month boundaries and tie-breaking on me.monthRecap', async () => {
    const h = rig.makeDb();
    const ids = createRuntimeIds(fixedClock(BASE_NOW));
    const townId = insertTown(h, ids);
    const userId = createRewardsUser(h);

    const novLastMs = taipeiTimeAt('2026-12-01', 0) - 1;
    const decFirstMs = taipeiTimeAt('2026-12-01', 0);
    const decLastMs = taipeiTimeAt('2027-01-01', 0) - 1;
    const janFirstMs = taipeiTimeAt('2027-01-01', 0);

    const pOld = insertPlace(h, ids, townId, 'ramen', '舊愛拉麵');
    const pNew1 = insertPlace(h, ids, townId, 'dessert', '新甜點');
    const pNew2 = insertPlace(h, ids, townId, 'ramen', '新拉麵');

    // Last ms of November -> out of December, and marks pOld as not new in December
    insertCountedVisit(h, ids, userId, pOld, novLastMs);
    // First ms of December -> in December (revisit to pOld)
    insertCountedVisit(h, ids, userId, pOld, decFirstMs);
    // Last ms of December -> in December (new place pNew1)
    insertCountedVisit(h, ids, userId, pNew1, decLastMs);
    // Mid December -> in December (new place pNew2) -> ramen=2, dessert=1; let's also add a tie
    insertCountedVisit(h, ids, userId, pNew1, decFirstMs + 10_000);
    // First ms of January -> out of December
    insertCountedVisit(h, ids, userId, pNew2, janFirstMs);

    // Meals: last ms of Nov (out), first ms of Dec arrived (in), dec not arrived (out), first ms of Jan (out)
    insertDoneMeal(h, ids, userId, townId, novLastMs, true);
    insertDoneMeal(h, ids, userId, townId, decFirstMs, true);
    insertDoneMeal(h, ids, userId, townId, decFirstMs + 60_000, false);
    insertDoneMeal(h, ids, userId, townId, janFirstMs, true);

    const clock = createMutableClock(decFirstMs + 1000);
    const caller = createCaller(h, { userId, clock });
    const recap = await caller.me.monthRecap({ month: '2026-12' });

    // In Dec: pOld (1), pNew1 (2) => 3 stamps, 2 distinct places, 1 newPlace (pNew1), topCuisine dessert (2)
    expect(recap).toEqual({
      month: '2026-12',
      stamps: 3,
      places: 2,
      newPlaces: 1,
      topCuisine: { category: 'dessert', count: 2 },
      meals: 1,
    });

    // Add 1 more ramen in Dec -> ramen=2, dessert=2 -> tie broken by CUISINE_KEYS order
    insertCountedVisit(h, ids, userId, pNew2, decFirstMs + 20_000);
    const tiedRecap = await caller.me.monthRecap({ month: '2026-12' });
    const expectedTop =
      CUISINE_KEYS.indexOf('ramen') < CUISINE_KEYS.indexOf('dessert') ? 'ramen' : 'dessert';
    expect(tiedRecap.topCuisine).toEqual({ category: expectedTop, count: 2 });
  });
});
