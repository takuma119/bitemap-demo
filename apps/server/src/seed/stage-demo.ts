/**
 * The dedicated `stage-demo` scenario seed (B1): the pristine starting state
 * for live-demo rehearsals on a `DEMO_SCENARIO=on` staging deployment.
 *
 * Builds on the full 140-place CYCU mock catalog (`seedMock`) and the real
 * mock personas, then puts 小晴 30 XP below Lv.13 with exactly two counted
 * ramen stamps — so the first new ramen stamp crosses Lv.13 (`夜市燈籠`)
 * and completes 3/3 ramen places (`拉麵帽`) at the same moment. Every
 * timestamp is relative to the seed instant, so the scenario is always
 * "today / open now" whenever it is (re)seeded. `resetStageDemoScenario`
 * restores this state atomically without touching the static catalog or
 * 小晴's session rows.
 */
import {
  CHENGJU_BITES,
  CHENGJU_XP,
  CHECKIN_BITES,
  CHECKIN_XP,
  CONTRIBUTION_BITES,
  CONTRIBUTION_XP,
  DAY_MS,
  FIRST_VISIT_BITES,
  FIRST_VISIT_XP,
  MEAL_MEET_STEP_MS,
  MINUTE_MS,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
  STAMP_COMMENT_XP,
  STAMP_XP,
  WELCOME_BITES,
  createIdFactory,
  fixedClock,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
  xpToNext,
} from '@bitemap/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import {
  blocks,
  checkins,
  conversationMembers,
  conversations,
  favorites,
  friendRequests,
  friendships,
  intents,
  items,
  jobs,
  ledger,
  mealCandidates,
  mealInvites,
  mealMembers,
  mealSwipes,
  meals,
  messageRequests,
  messages,
  mockPersonas,
  notifications,
  placeStats,
  placeTagVotes,
  places,
  profileTasteTags,
  profiles,
  recentSearches,
  reports,
  safetyContacts,
  schools,
  townSpots,
  towns,
  userItems,
  users,
  visits,
} from '../db/schema';
import { STAGE_DEMO_EGG_GHOST_POINT } from '../mock/driver/movement';
import type { PresenceStore } from '../presence/store';
import { buildPersonaSeeds, type PersonaSeed } from '../../seed/mock-personas';
import { TOWN } from '../../seed/town';
import { seedBase, seedItemCatalog } from './base';
import { seedMock } from './mock';

type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

const STAGE_DEMO_SEED = 0x7374646d; // "stdm"

/** 校門口, the demo user's starting spot. */
export const STAGE_DEMO_GATE_POINT = { lat: 24.957228, lng: 121.240428 };
/** The featured ghost's pinned point, ~45 m from 校門口. */
export const STAGE_DEMO_EGG_POINT = STAGE_DEMO_EGG_GHOST_POINT;

/** Cumulative XP needed to reach Lv.13 (`Σ xpToNext(1..12)`). */
export const STAGE_DEMO_LV13_THRESHOLD_XP = Array.from({ length: 12 }, (_, i) =>
  xpToNext(i + 1),
).reduce((sum, value) => sum + value, 0);
/** 小晴's starting XP: exactly one counted stamp (`STAMP_XP` = 30) below Lv.13. */
export const STAGE_DEMO_XIAOQING_XP = STAGE_DEMO_LV13_THRESHOLD_XP - STAMP_XP;
/** 小晴's starting Bites balance (40 of them earned today). */
export const STAGE_DEMO_XIAOQING_BITES = 1_250;

const XIAOQING_PHONE = '+886900000001';
const BENTO_COMMENT_KAIWEN = '控肉超軟嫩，學生價吃超飽，不用排隊！';
const BENTO_COMMENT_XIAOMEI = '阿嬤的控肉也太嫩了吧';

const CAST_HANDLES = {
  xiaomei: 'xiaomei',
  azhe: 'azhe',
  mia: 'mia',
  kaiwen: 'kaiwen',
  egg: 'danbing',
  boba: 'zhennai',
  tomato: 'fanqie',
  chicken: 'jipai',
} as const;

/** The six lunch-deck places, in demo order (`拉麵職人` is the first card). */
const DECK_PLACE_NAMES = [
  '拉麵職人',
  '巷口咖哩',
  '阿嬤便當',
  '實踐路牛肉麵',
  '夜市豆花',
  '早安蛋餅屋',
] as const;

/** 小晴's 14 distinct counted stamps (never `拉麵職人`). */
const STAMP_PLACE_NAMES = [
  '阿嬤便當',
  '夜市豆花',
  '早安蛋餅屋',
  '珍奶研究所',
  '豚骨拉麵屋',
  '醬油拉麵舖',
  '巷口咖哩',
  '實踐路牛肉麵',
  '老街麵攤',
  '香雞排大王',
  '芋圓之家',
  '手搖茶飲',
  '烘焙咖啡館',
  '阿財排骨飯',
] as const;

interface HeroStat {
  readonly name: string;
  readonly visitors: number;
  readonly revisitPct: number;
}

/** The v5 revisit targets for the seven hero places. */
const HERO_STATS: readonly HeroStat[] = [
  { name: '拉麵職人', visitors: 52, revisitPct: 86 },
  { name: '阿嬤便當', visitors: 38, revisitPct: 91 },
  { name: '實踐路牛肉麵', visitors: 64, revisitPct: 78 },
  { name: '巷口咖哩', visitors: 29, revisitPct: 73 },
  { name: '早安蛋餅屋', visitors: 96, revisitPct: 84 },
  { name: '夜市豆花', visitors: 41, revisitPct: 88 },
  { name: '珍奶研究所', visitors: 47, revisitPct: 81 },
];

const STAGE_MEAL_TITLES = [
  '午餐四人組',
  '想睡的珍奶 的豆花局',
  '剛下課的番茄 的牛肉麵局',
  '中原夜市小吃團',
  '害羞的蛋餅 的開放飯局',
] as const;

/** The next `MEAL_MEET_STEP_MS` grid instant at least `leadMs` ahead of `now`. */
function meetGridAfter(now: number, leadMs: number): number {
  return Math.ceil((now + leadMs) / MEAL_MEET_STEP_MS) * MEAL_MEET_STEP_MS;
}

function userKey(userId: string): string {
  return `u:${userId}`;
}

function placeRow(
  tx: Tx,
  name: string,
): { id: string; lat: number; lng: number; rating: number | null } {
  const row = tx
    .select({ id: places.id, lat: places.lat, lng: places.lng, rating: places.rating })
    .from(places)
    .where(eq(places.name, name))
    .get();
  if (row === undefined) {
    throw new Error(`stage-demo needs the mock-catalog place ${name} — run seedMock first`);
  }
  return row;
}

function profileIdByHandle(tx: Tx, handle: string): string | undefined {
  return tx
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(eq(profiles.handle, handle))
    .get()?.userId;
}

type IdFactory = ReturnType<typeof createIdFactory>;

function personaSeedFor(handle: string): PersonaSeed {
  const seed = buildPersonaSeeds().find((candidate) => candidate.handle === handle);
  if (seed === undefined) throw new Error(`unknown mock persona handle ${handle}`);
  return seed;
}

/** The existing persona for `handle`, or a fresh mock persona row from the real seed data. */
function ensurePersona(
  tx: Tx,
  ids: IdFactory,
  handle: string,
  now: number,
  townId: string,
  schoolId: string | null,
): string {
  const existing = profileIdByHandle(tx, handle);
  if (existing !== undefined) return existing;

  const seed = personaSeedFor(handle);
  const userId = ids.next();
  const home = STAGE_DEMO_GATE_POINT;
  tx.insert(users)
    .values({
      id: userId,
      phoneE164: null,
      role: 'user',
      status: 'active',
      isMock: true,
      adultConfirmedAt: now - 120 * DAY_MS,
      createdAt: now - 100 * DAY_MS,
      deletedAt: null,
    })
    .run();
  tx.insert(profiles)
    .values({
      userId,
      displayName: seed.displayName,
      handle: seed.handle,
      species: seed.species,
      colour: seed.colour,
      hat: seed.hat,
      acc: seed.acc,
      budgetBand: seed.budgetBand,
      visibility: 'anon',
      townId,
      homeLat: home.lat,
      homeLng: home.lng,
      schoolId,
      schoolVerifiedAt: schoolId === null ? null : now - 90 * DAY_MS,
      titleKey: seed.titleKey,
      mockVisible: true,
      onboardingDoneAt: now - 80 * DAY_MS,
      updatedAt: now,
      createdAt: now - 100 * DAY_MS,
    })
    .run();
  tx.insert(mockPersonas)
    .values({
      userId,
      kind: seed.kind,
      habits: {},
      homeLat: home.lat,
      homeLng: home.lng,
      createdAt: now - 100 * DAY_MS,
    })
    .run();
  seed.tasteTags.forEach((tagKey, position) => {
    tx.insert(profileTasteTags)
      .values({ userId, tagKey, position, createdAt: now - 100 * DAY_MS })
      .onConflictDoNothing()
      .run();
  });
  return userId;
}

/**
 * 小晴 (`xiaoqing`): the primary demo account. Created on first seed, then
 * reset in place — the user row (and its sessions) is never deleted.
 */
function ensureXiaoqing(
  tx: Tx,
  ids: IdFactory,
  now: number,
  townId: string,
  schoolId: string | null,
): string {
  const existing = tx
    .select({
      userId: profiles.userId,
      onboardingDoneAt: profiles.onboardingDoneAt,
      tableRulesAckAt: profiles.tableRulesAckAt,
      schoolId: profiles.schoolId,
      schoolVerifiedAt: profiles.schoolVerifiedAt,
      createdAt: profiles.createdAt,
    })
    .from(profiles)
    .where(eq(profiles.handle, 'xiaoqing'))
    .get();

  const phoneOwner = tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phoneE164, XIAOQING_PHONE))
    .get();
  const phone =
    phoneOwner === undefined || (existing !== undefined && phoneOwner.id === existing.userId)
      ? XIAOQING_PHONE
      : null;

  let userId: string;
  if (existing === undefined) {
    userId = ids.next();
    tx.insert(users)
      .values({
        id: userId,
        phoneE164: phone,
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
        userId,
        displayName: '小晴',
        handle: 'xiaoqing',
        species: 'pig',
        colour: 'orig',
        hat: null,
        acc: null,
        budgetBand: 'any',
        visibility: 'anon',
        townId,
        homeLat: STAGE_DEMO_GATE_POINT.lat,
        homeLng: STAGE_DEMO_GATE_POINT.lng,
        schoolId,
        schoolVerifiedAt: schoolId === null ? null : now - 90 * DAY_MS,
        totalXp: STAGE_DEMO_XIAOQING_XP,
        bitesBalance: STAGE_DEMO_XIAOQING_BITES,
        titleKey: 'regular',
        phoneSearchable: true,
        mockVisible: true,
        demoLocationOn: true,
        demoLat: STAGE_DEMO_GATE_POINT.lat,
        demoLng: STAGE_DEMO_GATE_POINT.lng,
        clockSpeed: 1,
        deckTaught: true,
        tableRulesAckAt: now - 80 * DAY_MS,
        onboardingDoneAt: now - 80 * DAY_MS,
        updatedAt: now,
        createdAt: now - 100 * DAY_MS,
      })
      .run();
  } else {
    userId = existing.userId;
    tx.update(users)
      .set({
        status: 'active',
        isMock: false,
        deletedAt: null,
        ...(phone === null ? {} : { phoneE164: phone }),
      })
      .where(eq(users.id, userId))
      .run();
    tx.update(profiles)
      .set({
        displayName: '小晴',
        species: 'pig',
        colour: 'orig',
        hat: null,
        acc: null,
        budgetBand: 'any',
        visibility: 'anon',
        townId,
        homeLat: STAGE_DEMO_GATE_POINT.lat,
        homeLng: STAGE_DEMO_GATE_POINT.lng,
        schoolId: existing.schoolId ?? schoolId,
        schoolVerifiedAt:
          existing.schoolVerifiedAt ?? (schoolId === null ? null : now - 90 * DAY_MS),
        totalXp: STAGE_DEMO_XIAOQING_XP,
        bitesBalance: STAGE_DEMO_XIAOQING_BITES,
        titleKey: 'regular',
        phoneSearchable: true,
        mockVisible: true,
        demoLocationOn: true,
        demoLat: STAGE_DEMO_GATE_POINT.lat,
        demoLng: STAGE_DEMO_GATE_POINT.lng,
        clockSpeed: 1,
        deckTaught: true,
        tableRulesAckAt: existing.tableRulesAckAt ?? now - 80 * DAY_MS,
        onboardingDoneAt: existing.onboardingDoneAt ?? now - 80 * DAY_MS,
        updatedAt: now,
      })
      .where(eq(profiles.userId, userId))
      .run();
  }
  return userId;
}

interface LedgerSeedRow {
  readonly currency: 'bites' | 'xp';
  readonly delta: number;
  readonly reason: string;
  readonly refType: string;
  readonly refId: string;
  readonly daysAgo: number;
  readonly atOffsetMs?: number;
}

/**
 * The ledger rows behind 小晴's caches: XP sums to `STAGE_DEMO_XIAOQING_XP`
 * (30 below Lv.13), Bites to 1,250 with exactly 40 earned today.
 */
function xiaoqingLedger(now: number): LedgerSeedRow[] {
  const rows: LedgerSeedRow[] = [];
  const add = (row: LedgerSeedRow): void => {
    rows.push(row);
  };
  // Level-up rows to Lv.12.
  for (let level = 2; level <= 12; level += 1) {
    add({
      currency: 'xp',
      delta: xpToNext(level - 1),
      reason: 'levelup',
      refType: 'level',
      refId: `level:${level}`,
      daysAgo: 80 - (level - 2) * 5,
    });
  }
  // XP earned inside Lv.12 (1,020 of the 1,050 needed for Lv.13).
  for (let i = 0; i < 20; i += 1) {
    add({
      currency: 'xp',
      delta: STAMP_XP,
      reason: 'stamp',
      refType: 'visit',
      refId: `stage-stamp-${i}`,
      daysAgo: 1 + (i % 20),
    });
  }
  for (let i = 0; i < 8; i += 1) {
    add({
      currency: 'xp',
      delta: FIRST_VISIT_XP,
      reason: 'first_visit',
      refType: 'place',
      refId: `stage-first-${i}`,
      daysAgo: 2 + i,
    });
  }
  for (let i = 0; i < 6; i += 1) {
    add({
      currency: 'xp',
      delta: STAMP_COMMENT_XP,
      reason: 'comment',
      refType: 'visit',
      refId: `stage-comment-${i}`,
      daysAgo: 3 + i,
    });
  }
  for (let i = 0; i < 3; i += 1) {
    add({
      currency: 'xp',
      delta: CHENGJU_XP,
      reason: 'chengju',
      refType: 'meal',
      refId: `stage-chengju-${i}`,
      daysAgo: 4 + i,
    });
  }
  for (let i = 0; i < 2; i += 1) {
    add({
      currency: 'xp',
      delta: CONTRIBUTION_XP,
      reason: 'contribution',
      refType: 'place',
      refId: `stage-contrib-${i}`,
      daysAgo: 5 + i,
    });
  }
  for (let i = 0; i < 7; i += 1) {
    const daysAgo = 6 - i;
    add({
      currency: 'xp',
      delta: CHECKIN_XP,
      reason: 'checkin',
      refType: 'day',
      refId: taipeiDay(now - daysAgo * DAY_MS),
      daysAgo,
      ...(daysAgo === 0 ? { atOffsetMs: -2 * MINUTE_MS } : {}),
    });
  }
  // Bites: 1,210 from earlier days plus today's 40.
  add({
    currency: 'bites',
    delta: WELCOME_BITES,
    reason: 'welcome',
    refType: 'user',
    refId: 'welcome',
    daysAgo: 85,
  });
  for (let i = 0; i < 14; i += 1) {
    add({
      currency: 'bites',
      delta: STAMP_BITES,
      reason: 'stamp',
      refType: 'visit',
      refId: `stage-bites-stamp-${i}`,
      daysAgo: 1 + (i % 25),
    });
  }
  for (let i = 0; i < 8; i += 1) {
    add({
      currency: 'bites',
      delta: FIRST_VISIT_BITES,
      reason: 'first_visit',
      refType: 'place',
      refId: `stage-bites-first-${i}`,
      daysAgo: 2 + i,
    });
  }
  for (let i = 0; i < 6; i += 1) {
    add({
      currency: 'bites',
      delta: STAMP_COMMENT_BITES,
      reason: 'comment',
      refType: 'visit',
      refId: `stage-bites-comment-${i}`,
      daysAgo: 3 + i,
    });
  }
  for (let i = 0; i < 2; i += 1) {
    add({
      currency: 'bites',
      delta: CHENGJU_BITES,
      reason: 'chengju',
      refType: 'meal',
      refId: `stage-bites-chengju-${i}`,
      daysAgo: 4 + i,
    });
  }
  add({
    currency: 'bites',
    delta: CONTRIBUTION_BITES,
    reason: 'contribution',
    refType: 'place',
    refId: 'stage-bites-contrib-0',
    daysAgo: 5,
  });
  add({
    currency: 'bites',
    delta: CHECKIN_BITES,
    reason: 'checkin',
    refType: 'day',
    refId: taipeiDay(now),
    daysAgo: 0,
    atOffsetMs: -3 * MINUTE_MS,
  });
  add({
    currency: 'bites',
    delta: STAMP_BITES,
    reason: 'stamp',
    refType: 'visit',
    refId: 'stage-today-stamp',
    daysAgo: 0,
    atOffsetMs: -MINUTE_MS,
  });
  return rows;
}

/**
 * Seeds (or atomically resets) the stage-demo scenario relative to `nowMs`.
 * Idempotent: the static 140-place catalog and 小晴's user row/sessions are
 * preserved; everything mutable the scenario owns starts pristine.
 */
export function seedStageDemo(h: DbHandle, nowMs?: number): void {
  const now = nowMs ?? Date.now();

  const townExists = h.db
    .select({ id: towns.id })
    .from(towns)
    .where(eq(towns.slug, TOWN.slug))
    .get();
  if (townExists === undefined) seedBase(h);
  const itemCount = h.db.select({ id: items.id }).from(items).all();
  if (itemCount.length === 0) seedItemCatalog(h);

  const hasMockPlaces =
    h.db.select({ id: places.id }).from(places).where(eq(places.isMock, true)).limit(1).get() !==
    undefined;
  if (!hasMockPlaces) seedMock(h, { now });

  const ids = createIdFactory(fixedClock(now), mulberry32(STAGE_DEMO_SEED));
  const dayOf = (daysAgo: number): string => taipeiDay(now - daysAgo * DAY_MS);
  const atDayMinute = (daysAgo: number, minute: number): number =>
    taipeiTimeAt(dayOf(daysAgo), minute);

  h.db.transaction((tx) => {
    const town = tx
      .select({ id: towns.id, centerLat: towns.centerLat, centerLng: towns.centerLng })
      .from(towns)
      .where(eq(towns.slug, TOWN.slug))
      .get();
    if (town === undefined) throw new Error('stage-demo needs the CYCU town');
    const schoolId =
      tx.select({ id: schools.id }).from(schools).where(eq(schools.name, '中原大學')).get()?.id ??
      null;
    const gateSpot = tx
      .select({ id: townSpots.id, lat: townSpots.lat, lng: townSpots.lng })
      .from(townSpots)
      .where(eq(townSpots.name, '校門口'))
      .get();
    if (gateSpot === undefined) throw new Error('stage-demo needs the 校門口 spot');

    const cast = {
      xiaomei: ensurePersona(tx, ids, CAST_HANDLES.xiaomei, now, town.id, schoolId),
      azhe: ensurePersona(tx, ids, CAST_HANDLES.azhe, now, town.id, schoolId),
      mia: ensurePersona(tx, ids, CAST_HANDLES.mia, now, town.id, schoolId),
      kaiwen: ensurePersona(tx, ids, CAST_HANDLES.kaiwen, now, town.id, schoolId),
      egg: ensurePersona(tx, ids, CAST_HANDLES.egg, now, town.id, schoolId),
      boba: ensurePersona(tx, ids, CAST_HANDLES.boba, now, town.id, schoolId),
      tomato: ensurePersona(tx, ids, CAST_HANDLES.tomato, now, town.id, schoolId),
      chicken: ensurePersona(tx, ids, CAST_HANDLES.chicken, now, town.id, schoolId),
    };
    const me = ensureXiaoqing(tx, ids, now, town.id, schoolId);

    const place = (name: string): { id: string; lat: number; lng: number; rating: number | null } =>
      placeRow(tx, name);

    // The featured ghost's home sits >300 m from her pinned point, outside
    // her own home zone, so the pinned fix stays visible to strangers.
    const beef = place('實踐路牛肉麵');
    tx.update(profiles)
      .set({ homeLat: beef.lat, homeLng: beef.lng })
      .where(eq(profiles.userId, cast.egg))
      .run();
    tx.update(mockPersonas)
      .set({ homeLat: beef.lat, homeLng: beef.lng })
      .where(eq(mockPersonas.userId, cast.egg))
      .run();

    // Hero places: the curated alley note and the v5 revisit stats.
    const curry = place('巷口咖哩');
    tx.update(places).set({ why: '香料味重，加飯免費' }).where(eq(places.id, curry.id)).run();
    for (const hero of HERO_STATS) {
      const heroPlace = place(hero.name);
      const returners = Math.round((hero.revisitPct * hero.visitors) / 100);
      tx.insert(placeStats)
        .values({
          placeId: heroPlace.id,
          visitors180d: hero.visitors,
          returners180d: returners,
          revisitRate: hero.revisitPct / 100,
          score: heroPlace.rating ?? 0,
          stamps7d: 0,
          soloShare: hero.name === '阿嬤便當' ? 0.62 : 0,
          updatedAt: now,
          createdAt: now - 90 * DAY_MS,
        })
        .onConflictDoUpdate({
          target: placeStats.placeId,
          set: {
            visitors180d: hero.visitors,
            returners180d: returners,
            revisitRate: hero.revisitPct / 100,
            score: heroPlace.rating ?? 0,
            soloShare: hero.name === '阿嬤便當' ? 0.62 : 0,
            updatedAt: now,
          },
        })
        .run();
    }

    // ---- clear the scenario's mutable state (sessions and catalog stay) ----
    const stageHostIds = [me, cast.egg, cast.boba, cast.tomato, cast.chicken];
    const stageMealRows = tx
      .select({ id: meals.id })
      .from(meals)
      .where(
        or(inArray(meals.hostUserId, stageHostIds), inArray(meals.title, [...STAGE_MEAL_TITLES])),
      )
      .all();
    const memberMealRows = tx
      .select({ mealId: mealMembers.mealId })
      .from(mealMembers)
      .where(eq(mealMembers.userId, me))
      .all();
    const invitedMealRows = tx
      .select({ mealId: mealInvites.mealId })
      .from(mealInvites)
      .where(eq(mealInvites.toUserId, me))
      .all();
    const stageMealIds = [
      ...new Set([
        ...stageMealRows.map((row) => row.id),
        ...memberMealRows.map((row) => row.mealId),
        ...invitedMealRows.map((row) => row.mealId),
      ]),
    ];
    tx.delete(jobs)
      .where(and(eq(jobs.status, 'pending'), sql`${jobs.kind} LIKE 'mock.%'`))
      .run();
    for (const mealId of stageMealIds) {
      tx.delete(jobs)
        .where(sql`json_extract(${jobs.payload}, '$.mealId') = ${mealId}`)
        .run();
    }
    if (stageMealIds.length > 0) {
      tx.delete(meals).where(inArray(meals.id, stageMealIds)).run();
    }
    // DM conversations involving 小晴 (meal conversations cascade with meals).
    const dmRows = tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.kind, 'dm'), sql`${conversations.dmKey} LIKE ${`%${me}%`}`))
      .all();
    if (dmRows.length > 0) {
      tx.delete(conversations)
        .where(
          inArray(
            conversations.id,
            dmRows.map((row) => row.id),
          ),
        )
        .run();
    }

    tx.delete(visits).where(eq(visits.userId, me)).run();
    tx.delete(ledger).where(eq(ledger.userId, me)).run();
    tx.delete(checkins).where(eq(checkins.userId, me)).run();
    tx.delete(userItems)
      .where(and(eq(userItems.userId, me), inArray(userItems.itemId, ['hat:ramen', 'acc:lantern'])))
      .run();
    tx.delete(friendships)
      .where(or(eq(friendships.userLow, me), eq(friendships.userHigh, me)))
      .run();
    tx.delete(friendRequests)
      .where(or(eq(friendRequests.fromUserId, me), eq(friendRequests.toUserId, me)))
      .run();
    tx.delete(messageRequests)
      .where(or(eq(messageRequests.fromUserId, me), eq(messageRequests.toUserId, me)))
      .run();
    tx.delete(notifications).where(eq(notifications.userId, me)).run();
    tx.delete(blocks).where(eq(blocks.blockerId, me)).run();
    tx.delete(reports).where(eq(reports.reporterId, me)).run();
    tx.delete(safetyContacts).where(eq(safetyContacts.userId, me)).run();
    tx.delete(intents).where(eq(intents.userId, me)).run();
    tx.delete(intents).where(eq(intents.userId, cast.egg)).run();
    tx.delete(favorites).where(eq(favorites.userId, me)).run();
    tx.delete(recentSearches).where(eq(recentSearches.userId, me)).run();
    tx.delete(placeTagVotes).where(eq(placeTagVotes.userId, me)).run();
    tx.delete(profileTasteTags).where(eq(profileTasteTags.userId, me)).run();

    // ---- 小晴's stamps, ledger, check-ins and taste tags ----
    const bento = place('阿嬤便當');
    STAMP_PLACE_NAMES.forEach((name, index) => {
      const countedAt = atDayMinute(index + 1, 12 * 60);
      tx.insert(visits)
        .values({
          id: ids.next(),
          userId: me,
          placeId: place(name).id,
          visitDay: dayOf(index + 1),
          arrivedAt: countedAt - 15 * MINUTE_MS,
          pressedAt: countedAt,
          countedAt,
          status: 'counted',
          method: 'auto',
          mealId: null,
          comment: null,
          commentAt: null,
          commentHidden: false,
          spoofed: false,
          isMock: true,
          createdAt: countedAt,
        })
        .run();
    });
    // Verified 1-liners on 阿嬤便當 (clear any prior stage copies first).
    tx.delete(visits)
      .where(
        or(
          and(
            eq(visits.userId, cast.kaiwen),
            eq(visits.placeId, bento.id),
            eq(visits.comment, BENTO_COMMENT_KAIWEN),
          ),
          and(
            eq(visits.userId, cast.xiaomei),
            eq(visits.placeId, bento.id),
            eq(visits.comment, BENTO_COMMENT_XIAOMEI),
          ),
        ),
      )
      .run();
    for (const [userId, daysAgo, comment] of [
      [cast.kaiwen, 3, BENTO_COMMENT_KAIWEN],
      [cast.xiaomei, 5, BENTO_COMMENT_XIAOMEI],
    ] as const) {
      tx.delete(visits)
        .where(
          and(
            eq(visits.userId, userId),
            eq(visits.placeId, bento.id),
            eq(visits.visitDay, dayOf(daysAgo)),
          ),
        )
        .run();
      const countedAt = atDayMinute(daysAgo, 12 * 60 + 30);
      tx.insert(visits)
        .values({
          id: ids.next(),
          userId,
          placeId: bento.id,
          visitDay: dayOf(daysAgo),
          arrivedAt: countedAt - 15 * MINUTE_MS,
          pressedAt: countedAt,
          countedAt,
          status: 'counted',
          method: 'auto',
          mealId: null,
          comment,
          commentAt: countedAt,
          commentHidden: false,
          spoofed: false,
          isMock: true,
          createdAt: countedAt,
        })
        .run();
    }

    for (const row of xiaoqingLedger(now)) {
      const createdAt =
        row.atOffsetMs !== undefined ? now + row.atOffsetMs : atDayMinute(row.daysAgo, 12 * 60);
      tx.insert(ledger)
        .values({
          id: ids.next(),
          userId: me,
          currency: row.currency,
          delta: row.delta,
          reason: row.reason as (typeof ledger.$inferInsert)['reason'],
          refType: row.refType,
          refId: row.refId,
          day: taipeiDay(createdAt),
          capped: false,
          createdAt,
        })
        .run();
    }
    for (let streakIndex = 1; streakIndex <= 7; streakIndex += 1) {
      const daysAgo = 7 - streakIndex;
      tx.insert(checkins)
        .values({
          userId: me,
          day: dayOf(daysAgo),
          streakIndex,
          createdAt: daysAgo === 0 ? now - 2 * MINUTE_MS : atDayMinute(daysAgo, 12 * 60),
        })
        .run();
    }
    for (const itemId of ['species:pig', 'colour:orig'] as const) {
      tx.insert(userItems)
        .values({
          userId: me,
          itemId,
          source: 'onboarding',
          acquiredAt: now - 80 * DAY_MS,
          createdAt: now - 80 * DAY_MS,
        })
        .onConflictDoNothing()
        .run();
    }
    const tasteTags = ['ramen', 'late_night', 'dessert'] as const;
    tasteTags.forEach((tagKey, position) => {
      tx.insert(profileTasteTags)
        .values({ userId: me, tagKey, position, createdAt: now - 80 * DAY_MS })
        .onConflictDoNothing()
        .run();
    });

    // Friends, safety contact, the featured ghost's ramen intent and hero tags.
    for (const friendId of [cast.xiaomei, cast.azhe, cast.mia, cast.kaiwen]) {
      const [low, high] = [me, friendId].sort();
      tx.insert(friendships)
        .values({
          userLow: low ?? '',
          userHigh: high ?? '',
          source: 'mock',
          createdAt: now - 60 * DAY_MS,
        })
        .run();
    }
    tx.insert(safetyContacts)
      .values({
        id: ids.next(),
        userId: me,
        name: '小美',
        phoneE164: '+886912345678',
        notifyAfterMeal: false,
        createdAt: now - 30 * DAY_MS,
      })
      .run();
    const intentUntilAt =
      Math.ceil((now + 2 * 60 * MINUTE_MS) / (15 * MINUTE_MS)) * (15 * MINUTE_MS);
    tx.insert(intents)
      .values({
        id: ids.next(),
        userId: cast.egg,
        foodKey: 'ramen',
        untilAt: intentUntilAt,
        seats: 2,
        audience: 'nearby',
        endedAt: null,
        createdAt: now - 5 * MINUTE_MS,
      })
      .run();
    const bentoTagUsers = [cast.xiaomei, cast.azhe, cast.mia, cast.kaiwen, cast.egg];
    tx.delete(placeTagVotes)
      .where(
        and(
          eq(placeTagVotes.placeId, bento.id),
          inArray(placeTagVotes.userId, bentoTagUsers),
          inArray(placeTagVotes.tagKey, ['solo_ok', 'no_queue', 'student_price']),
        ),
      )
      .run();
    for (const userId of bentoTagUsers) {
      for (const tagKey of ['solo_ok', 'no_queue', 'student_price'] as const) {
        tx.insert(placeTagVotes)
          .values({ placeId: bento.id, tagKey, userId, createdAt: now - 2 * DAY_MS })
          .onConflictDoNothing()
          .run();
      }
    }

    // ---- meals: the lunch voucher, the pending invite and the open tables ----
    const douhuaPlace = place('夜市豆花');
    const lunchMeetAt = meetGridAfter(now, 45 * MINUTE_MS);
    const lunchMealId = ids.next();
    const bobaInviteMealId = ids.next();
    const tomatoTableMealId = ids.next();
    const chickenTableMealId = ids.next();
    const eggTableMealId = ids.next();

    interface StageMeal {
      readonly id: string;
      readonly hostUserId: string;
      readonly title: string;
      readonly meetAt: number;
      readonly meetLat: number;
      readonly meetLng: number;
      readonly meetLabel: string;
      readonly meetSpotId: string | null;
      readonly mode: 'swipe' | 'fixed';
      readonly placeId: string | null;
      readonly capacity: number;
      readonly openToNearby: boolean;
      readonly approvalRequired?: boolean;
      readonly sameSchoolOnly?: boolean;
      readonly createdAt: number;
    }
    const stageMeals: readonly StageMeal[] = [
      {
        id: lunchMealId,
        hostUserId: me,
        title: '午餐四人組',
        meetAt: lunchMeetAt,
        meetLat: gateSpot.lat,
        meetLng: gateSpot.lng,
        meetLabel: '校門口',
        meetSpotId: gateSpot.id,
        mode: 'swipe',
        placeId: null,
        capacity: 4,
        openToNearby: false,
        createdAt: now - 40 * MINUTE_MS,
      },
      {
        id: bobaInviteMealId,
        hostUserId: cast.boba,
        title: '想睡的珍奶 的豆花局',
        meetAt: meetGridAfter(now, 4 * 60 * MINUTE_MS),
        meetLat: douhuaPlace.lat,
        meetLng: douhuaPlace.lng,
        meetLabel: '夜市豆花',
        meetSpotId: null,
        mode: 'fixed',
        placeId: douhuaPlace.id,
        capacity: 2,
        openToNearby: false,
        createdAt: now - 35 * MINUTE_MS,
      },
      {
        id: tomatoTableMealId,
        hostUserId: cast.tomato,
        title: '剛下課的番茄 的牛肉麵局',
        meetAt: lunchMeetAt,
        meetLat: beef.lat,
        meetLng: beef.lng,
        meetLabel: '實踐路牛肉麵',
        meetSpotId: null,
        mode: 'fixed',
        placeId: beef.id,
        capacity: 4,
        openToNearby: true,
        createdAt: now - 30 * MINUTE_MS,
      },
      {
        id: chickenTableMealId,
        hostUserId: cast.chicken,
        title: '中原夜市小吃團',
        meetAt: meetGridAfter(now, 3 * 60 * MINUTE_MS),
        meetLat: douhuaPlace.lat,
        meetLng: douhuaPlace.lng,
        meetLabel: '夜市豆花',
        meetSpotId: null,
        mode: 'fixed',
        placeId: douhuaPlace.id,
        capacity: 5,
        openToNearby: true,
        createdAt: now - 25 * MINUTE_MS,
      },
      {
        id: eggTableMealId,
        hostUserId: cast.egg,
        title: '害羞的蛋餅 的開放飯局',
        meetAt: meetGridAfter(now, 2 * 60 * MINUTE_MS),
        meetLat: gateSpot.lat,
        meetLng: gateSpot.lng,
        meetLabel: '校門口',
        meetSpotId: gateSpot.id,
        mode: 'swipe',
        placeId: null,
        capacity: 5,
        openToNearby: true,
        approvalRequired: true,
        sameSchoolOnly: true,
        createdAt: now - 20 * MINUTE_MS,
      },
    ];
    for (const meal of stageMeals) {
      tx.insert(meals)
        .values({
          id: meal.id,
          hostUserId: meal.hostUserId,
          title: meal.title,
          meetAt: meal.meetAt,
          meetLat: meal.meetLat,
          meetLng: meal.meetLng,
          meetLabel: meal.meetLabel,
          meetSpotId: meal.meetSpotId,
          mode: meal.mode,
          placeId: meal.placeId,
          state: 'choosing',
          budgetMax: null,
          openToNearby: meal.openToNearby,
          approvalRequired: meal.approvalRequired ?? false,
          womenOnly: false,
          sameSchoolOnly: meal.sameSchoolOnly ?? false,
          capacity: meal.capacity,
          deckRound: 1,
          decidedAt: null,
          decisionKind: null,
          rouletteSeed: null,
          spinStartAt: null,
          doneAt: null,
          isMock: true,
          updatedAt: meal.createdAt,
          version: 1,
          createdAt: meal.createdAt,
        })
        .run();
    }

    const seat = (
      mealId: string,
      userId: string,
      role: 'host' | 'member',
      joinedAt: number,
      swipeDoneAt: number | null = null,
    ): void => {
      tx.insert(mealMembers)
        .values({
          mealId,
          memberKey: userKey(userId),
          userId,
          guestId: null,
          role,
          status: 'joined',
          joinedAt,
          swipeDoneAt,
          etaMin: null,
          etaAt: null,
          arrivedAt: null,
          arrivalMethod: null,
          createdAt: joinedAt,
        })
        .run();
    };
    seat(lunchMealId, me, 'host', now - 38 * MINUTE_MS);
    seat(lunchMealId, cast.xiaomei, 'member', now - 36 * MINUTE_MS, now - 6 * MINUTE_MS);
    seat(lunchMealId, cast.mia, 'member', now - 34 * MINUTE_MS, now - 5 * MINUTE_MS);
    seat(lunchMealId, cast.azhe, 'member', now - 32 * MINUTE_MS);
    seat(bobaInviteMealId, cast.boba, 'host', now - 35 * MINUTE_MS);
    seat(tomatoTableMealId, cast.tomato, 'host', now - 30 * MINUTE_MS);
    seat(chickenTableMealId, cast.chicken, 'host', now - 25 * MINUTE_MS);
    seat(eggTableMealId, cast.egg, 'host', now - 20 * MINUTE_MS);
    seat(eggTableMealId, cast.xiaomei, 'member', now - 15 * MINUTE_MS);
    seat(eggTableMealId, cast.tomato, 'member', now - 12 * MINUTE_MS);

    DECK_PLACE_NAMES.forEach((name, position) => {
      tx.insert(mealCandidates)
        .values({
          mealId: lunchMealId,
          deckRound: 1,
          position,
          placeId: place(name).id,
          why: null,
          createdAt: now - 38 * MINUTE_MS,
        })
        .run();
    });
    // Starting tally: 巷口咖哩 2, 拉麵職人 2, 阿嬤便當 1. 小晴 has not voted.
    const stageLikes: ReadonlyArray<readonly [string, readonly string[]]> = [
      [cast.xiaomei, ['巷口咖哩', '拉麵職人']],
      [cast.mia, ['巷口咖哩', '阿嬤便當']],
      [cast.azhe, ['拉麵職人']],
    ];
    for (const [memberId, likedNames] of stageLikes) {
      for (const name of DECK_PLACE_NAMES) {
        tx.insert(mealSwipes)
          .values({
            mealId: lunchMealId,
            deckRound: 1,
            memberKey: userKey(memberId),
            placeId: place(name).id,
            liked: likedNames.includes(name),
            at: now - 6 * MINUTE_MS,
            createdAt: now - 6 * MINUTE_MS,
          })
          .run();
      }
    }
    tx.insert(mealInvites)
      .values({
        id: ids.next(),
        mealId: bobaInviteMealId,
        fromUserId: cast.boba,
        toUserId: me,
        note: '剛下課，一起吃個飯？',
        status: 'pending',
        respondedAt: null,
        createdAt: now - 20 * MINUTE_MS,
      })
      .run();

    // Meal chat and DMs.
    const lunchConversationId = ids.next();
    const dmMeiConversationId = ids.next();
    const dmAzheConversationId = ids.next();
    const dmKeyFor = (otherId: string): string => [me, otherId].sort().join('|');
    tx.insert(conversations)
      .values([
        {
          id: lunchConversationId,
          kind: 'meal',
          mealId: lunchMealId,
          dmKey: null,
          lastMessageAt: now - 5 * MINUTE_MS,
          createdAt: now - 10 * MINUTE_MS,
        },
        {
          id: dmMeiConversationId,
          kind: 'dm',
          mealId: null,
          dmKey: dmKeyFor(cast.xiaomei),
          lastMessageAt: now - 28 * MINUTE_MS,
          createdAt: now - 30 * MINUTE_MS,
        },
        {
          id: dmAzheConversationId,
          kind: 'dm',
          mealId: null,
          dmKey: dmKeyFor(cast.azhe),
          lastMessageAt: now - 58 * MINUTE_MS,
          createdAt: now - 60 * MINUTE_MS,
        },
      ])
      .run();
    const conversationSeats = (
      conversationId: string,
      userIds: readonly string[],
      joinedAt: number,
    ): void => {
      tx.insert(conversationMembers)
        .values(
          userIds.map((userId) => ({
            conversationId,
            memberKey: userKey(userId),
            lastReadMessageId: null,
            muted: false,
            joinedAt,
            leftAt: null,
            createdAt: joinedAt,
          })),
        )
        .run();
    };
    conversationSeats(
      lunchConversationId,
      [me, cast.xiaomei, cast.mia, cast.azhe],
      now - 10 * MINUTE_MS,
    );
    conversationSeats(dmMeiConversationId, [me, cast.xiaomei], now - 30 * MINUTE_MS);
    conversationSeats(dmAzheConversationId, [me, cast.azhe], now - 60 * MINUTE_MS);
    const say = (
      conversationId: string,
      senderId: string | null,
      body: string,
      at: number,
    ): void => {
      tx.insert(messages)
        .values({
          id: ids.next(),
          conversationId,
          senderKey: senderId === null ? null : userKey(senderId),
          kind: 'text',
          body,
          clientId: null,
          createdAt: at,
        })
        .run();
    };
    say(lunchConversationId, cast.xiaomei, '我想吃咖哩', now - 8 * MINUTE_MS);
    say(lunchConversationId, cast.azhe, '我先去佔位子', now - 5 * MINUTE_MS);
    say(dmMeiConversationId, cast.xiaomei, '等下校門口見～', now - 30 * MINUTE_MS);
    say(dmMeiConversationId, me, '好，校門口見', now - 28 * MINUTE_MS);
    say(dmAzheConversationId, cast.azhe, '晚餐拉麵職人走起？', now - 60 * MINUTE_MS);
    say(dmAzheConversationId, me, '走啊，校門口見', now - 58 * MINUTE_MS);
  });
}

/**
 * Atomically restores the pristine stage-demo scenario and re-seeds the
 * in-memory presence: 小晴 at 校門口 (demo location on) and the featured
 * ghost pinned ~45 m away, her fix already aged past the stranger delay.
 */
export function resetStageDemoScenario(h: DbHandle, presence: PresenceStore, nowMs?: number): void {
  const now = nowMs ?? Date.now();
  seedStageDemo(h, now);
  presence.clear();

  const userIdByHandle = (handle: string): string | undefined =>
    (
      h.sqlite.prepare('SELECT user_id AS userId FROM profiles WHERE handle = ?').get(handle) as
        { userId: string } | undefined
    )?.userId;
  const eggId = userIdByHandle(CAST_HANDLES.egg);
  const meId = userIdByHandle('xiaoqing');
  if (meId !== undefined) {
    presence.record(
      meId,
      {
        lat: STAGE_DEMO_GATE_POINT.lat,
        lng: STAGE_DEMO_GATE_POINT.lng,
        accuracy: 5,
        heading: null,
        speed: null,
        at: now,
        spoofed: true,
      },
      now,
    );
    presence.setSpoofBaseline(meId, { ...STAGE_DEMO_GATE_POINT, at: now });
  }
  if (eggId !== undefined) {
    presence.record(
      eggId,
      {
        lat: STAGE_DEMO_EGG_POINT.lat,
        lng: STAGE_DEMO_EGG_POINT.lng,
        accuracy: 10,
        heading: null,
        speed: null,
        at: now - 11 * MINUTE_MS,
        spoofed: false,
      },
      // Received 11 minutes ago too: the engine's stranger delay runs on
      // receipt time, and the fix stays inside the 15-minute TTL window.
      now - 11 * MINUTE_MS,
    );
  }
}
