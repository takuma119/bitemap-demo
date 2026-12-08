/**
 * The starter pack a real user receives once, when they finish onboarding
 * (§20.2): four friendships, a ramen invite, a message request, an open table,
 * 小美's decided two-person plan, the 四人組 swipe meal and 500 welcome Bites.
 *
 * `planStarterPack` is pure: it receives the resolved persona/place ids and
 * returns every row. `createStarterPack` guards on `profiles.starter_pack_at`
 * and writes the plan in one transaction, so a second call changes nothing.
 */
import {
  MINUTE_MS,
  SLOT_AFTERNOON_START_MIN,
  SLOT_DINNER_START_MIN,
  SLOT_LATE_NIGHT_START_MIN,
  SLOT_LUNCH_START_MIN,
  STARTER_MEAL_LEAD_MS,
  STARTER_MEAL_ROUND_MIN,
  deckScore,
  formatHHMM,
  taipeiDay,
  taipeiMinute,
  type Clock,
} from '@bitemap/shared';
import { and, eq, isNull } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import type { MealRow } from '../meals/access';
import { deckPlacesFor } from '../meals/deck-service';
import { insertMealJobs } from '../meals/jobs';
import { earnInTx } from '../rewards/ledger';
import {
  conversationMembers,
  conversations,
  friendships,
  ledger,
  mealCandidates,
  mealInvites,
  mealMembers,
  mealSwipes,
  meals,
  messageRequests,
  messages,
  places,
  profiles,
  townSpots,
  users,
} from '../db/schema';

const GRID_MS = STARTER_MEAL_ROUND_MIN * MINUTE_MS;

/** The next lunch/dinner slot at least STARTER_MEAL_LEAD_MS away. */
export function starterMealTime(now: number): { at: number; slot: 'lunch' | 'dinner' } {
  let candidate = Math.ceil((now + STARTER_MEAL_LEAD_MS) / GRID_MS) * GRID_MS;
  for (let step = 0; step < 7 * 48; step += 1) {
    const minute = taipeiMinute(candidate);
    if (minute >= SLOT_LUNCH_START_MIN && minute < SLOT_AFTERNOON_START_MIN) {
      return { at: candidate, slot: 'lunch' };
    }
    if (minute >= SLOT_DINNER_START_MIN && minute < SLOT_LATE_NIGHT_START_MIN) {
      return { at: candidate, slot: 'dinner' };
    }
    candidate += GRID_MS;
  }
  throw new Error(`no starter meal slot found for ${now}`);
}

/** A place as the planner needs it. */
export interface StarterPlace {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** A meeting spot as the planner needs it. */
export interface StarterSpot {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** Resolved ids the planner needs; `createStarterPack` reads them from the DB. */
export interface StarterPackActors {
  friends: readonly [string, string, string, string];
  zhennai: string;
  fanqie: string;
  danbing: string;
  openTableGuests: readonly [string, string];
  ramen: StarterPlace;
  deck: readonly StarterPlace[];
  spot: StarterSpot;
}

/** Every row of a starter pack, ready to insert. */
export interface StarterPackPlan {
  friendRows: Array<typeof friendships.$inferInsert>;
  mealRows: Array<typeof meals.$inferInsert>;
  memberRows: Array<typeof mealMembers.$inferInsert>;
  candidateRows: Array<typeof mealCandidates.$inferInsert>;
  swipeRows: Array<typeof mealSwipes.$inferInsert>;
  inviteRows: Array<typeof mealInvites.$inferInsert>;
  requestRows: Array<typeof messageRequests.$inferInsert>;
  conversationRows: Array<typeof conversations.$inferInsert>;
  conversationMemberRows: Array<typeof conversationMembers.$inferInsert>;
  messageRows: Array<typeof messages.$inferInsert>;
  ledgerRows: Array<typeof ledger.$inferInsert>;
}

const DECK_NAMES = [
  '巷口咖哩',
  '阿嬤便當',
  '拉麵職人',
  '實踐路牛肉麵',
  '夜市豆花',
  '早安蛋餅屋',
] as const;

function userKey(id: string): string {
  return `u:${id}`;
}

/** Builds every starter-pack row for `userId` at `now` / the meal slot `T`. */
export function planStarterPack(options: {
  now: number;
  userId: string;
  slot: 'lunch' | 'dinner';
  mealAt: number;
  actors: StarterPackActors;
  nextId: () => string;
}): StarterPackPlan {
  const { now, userId, slot, mealAt, actors, nextId } = options;
  const ago = (minutes: number): number => now - minutes * MINUTE_MS;
  const friendIds = actors.friends;
  const [meiId, miaId, azheId] = [friendIds[1], friendIds[2], friendIds[0]] as const;
  const minuteText = formatHHMM(taipeiMinute(mealAt));

  const mealBase = {
    meetLat: actors.spot.lat,
    meetLng: actors.spot.lng,
    openToNearby: false,
    approvalRequired: false,
    womenOnly: false,
    sameSchoolOnly: false,
    deckRound: 1,
    rouletteSeed: null,
    spinStartAt: null,
    doneAt: null,
    isMock: true,
  };
  const deck = actors.deck.slice(0, 6);

  const inviteMealId = nextId();
  const openTableMealId = nextId();
  const dmPlanMealId = nextId();
  const swipeMealId = nextId();
  const dmConversationId = nextId();
  const swipeConversationId = nextId();
  const openTableConversationId = nextId();
  const dmPlanConversationId = nextId();
  const inviteConversationId = nextId();

  const mealRows: StarterPackPlan['mealRows'] = [
    {
      ...mealBase,
      id: inviteMealId,
      hostUserId: actors.zhennai,
      title: '想睡的珍奶 的拉麵局',
      meetAt: mealAt,
      meetLat: actors.ramen.lat,
      meetLng: actors.ramen.lng,
      meetLabel: actors.ramen.name,
      meetSpotId: null,
      mode: 'fixed',
      placeId: actors.ramen.id,
      state: 'choosing',
      budgetMax: null,
      capacity: 2,
      decidedAt: null,
      decisionKind: null,
      updatedAt: ago(36),
      version: 1,
      createdAt: ago(36),
    },
    {
      ...mealBase,
      id: openTableMealId,
      hostUserId: actors.danbing,
      title: '害羞的蛋餅 的開桌',
      meetAt: mealAt,
      meetLabel: actors.spot.name,
      meetSpotId: actors.spot.id,
      mode: 'fixed',
      placeId: null,
      state: 'choosing',
      budgetMax: null,
      openToNearby: true,
      approvalRequired: true,
      capacity: 5,
      decidedAt: null,
      decisionKind: null,
      updatedAt: ago(48),
      version: 1,
      createdAt: ago(50),
    },
    {
      ...mealBase,
      id: dmPlanMealId,
      hostUserId: userId,
      title: `拉麵職人 ${slot === 'lunch' ? '午餐' : '晚餐'}`,
      meetAt: mealAt,
      meetLat: actors.ramen.lat,
      meetLng: actors.ramen.lng,
      meetLabel: actors.ramen.name,
      meetSpotId: null,
      mode: 'fixed',
      placeId: actors.ramen.id,
      state: 'decided',
      budgetMax: null,
      capacity: 2,
      decidedAt: ago(20),
      decisionKind: 'fixed',
      updatedAt: ago(20),
      version: 1,
      createdAt: ago(26),
    },
    {
      ...mealBase,
      id: swipeMealId,
      hostUserId: userId,
      title: slot === 'lunch' ? '午餐四人組' : '晚餐四人組',
      meetAt: mealAt,
      meetLabel: actors.spot.name,
      meetSpotId: actors.spot.id,
      mode: 'swipe',
      placeId: null,
      state: 'choosing',
      budgetMax: null,
      capacity: 4,
      decidedAt: null,
      decisionKind: null,
      updatedAt: ago(10),
      version: 1,
      createdAt: ago(42),
    },
  ];

  const member = (
    mealId: string,
    memberUserId: string,
    role: 'host' | 'member',
    joinedAt: number,
    swipeDoneAt: number | null,
  ): typeof mealMembers.$inferInsert => ({
    mealId,
    memberKey: userKey(memberUserId),
    userId: memberUserId,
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
  });

  const memberRows: StarterPackPlan['memberRows'] = [
    member(inviteMealId, actors.zhennai, 'host', ago(36), null),
    member(openTableMealId, actors.danbing, 'host', ago(50), null),
    member(openTableMealId, actors.openTableGuests[0], 'member', ago(47), null),
    member(openTableMealId, actors.openTableGuests[1], 'member', ago(44), null),
    member(dmPlanMealId, userId, 'host', ago(26), null),
    member(dmPlanMealId, meiId, 'member', ago(25), null),
    member(swipeMealId, userId, 'host', ago(41), null),
    member(swipeMealId, meiId, 'member', ago(40), ago(10)),
    member(swipeMealId, miaId, 'member', ago(39), ago(10)),
    member(swipeMealId, azheId, 'member', ago(38), ago(10)),
  ];

  const candidateRows: StarterPackPlan['candidateRows'] = deck.map((place, position) => ({
    mealId: swipeMealId,
    deckRound: 1,
    position,
    placeId: place.id,
    why: null,
    createdAt: ago(40),
  }));

  const likesByMember = new Map<string, ReadonlySet<string>>([
    [userKey(meiId), new Set(['巷口咖哩', '拉麵職人'])],
    [userKey(miaId), new Set(['巷口咖哩', '阿嬤便當'])],
    [userKey(azheId), new Set(['拉麵職人'])],
  ]);
  const swipeRows: StarterPackPlan['swipeRows'] = [];
  for (const [memberKey, likedNames] of likesByMember) {
    for (const place of deck) {
      swipeRows.push({
        mealId: swipeMealId,
        deckRound: 1,
        memberKey,
        placeId: place.id,
        liked: likedNames.has(place.name),
        at: ago(10),
        createdAt: ago(10),
      });
    }
  }

  const inviteRows: StarterPackPlan['inviteRows'] = [
    {
      id: nextId(),
      mealId: inviteMealId,
      fromUserId: actors.zhennai,
      toUserId: userId,
      note: '我也想吃拉麵',
      status: 'pending',
      respondedAt: null,
      createdAt: ago(34),
    },
  ];

  const requestRows: StarterPackPlan['requestRows'] = [
    {
      id: nextId(),
      fromUserId: actors.fanqie,
      toUserId: userId,
      intentId: null,
      body: `嗨！我也想吃拉麵，${minuteText} 前一起嗎？`,
      status: 'pending',
      decidedAt: null,
      createdAt: ago(30),
    },
  ];

  const conversationRows: StarterPackPlan['conversationRows'] = [
    {
      id: dmConversationId,
      kind: 'dm',
      mealId: null,
      dmKey: [userId, meiId].sort().join('|'),
      lastMessageAt: ago(3),
      createdAt: ago(24),
    },
    {
      id: swipeConversationId,
      kind: 'meal',
      mealId: swipeMealId,
      dmKey: null,
      lastMessageAt: ago(8),
      createdAt: ago(40),
    },
    {
      id: openTableConversationId,
      kind: 'meal',
      mealId: openTableMealId,
      dmKey: null,
      lastMessageAt: ago(48),
      createdAt: ago(48),
    },
    {
      id: dmPlanConversationId,
      kind: 'meal',
      mealId: dmPlanMealId,
      dmKey: null,
      lastMessageAt: ago(24),
      createdAt: ago(24),
    },
    {
      id: inviteConversationId,
      kind: 'meal',
      mealId: inviteMealId,
      dmKey: null,
      lastMessageAt: ago(36),
      createdAt: ago(36),
    },
  ];

  const conversationMember = (
    conversationId: string,
    memberUserId: string,
    joinedAt: number,
  ): typeof conversationMembers.$inferInsert => ({
    conversationId,
    memberKey: userKey(memberUserId),
    lastReadMessageId: null,
    muted: false,
    joinedAt,
    leftAt: null,
    createdAt: joinedAt,
  });

  const conversationMemberRows: StarterPackPlan['conversationMemberRows'] = [
    conversationMember(dmConversationId, userId, ago(24)),
    conversationMember(dmConversationId, meiId, ago(24)),
    conversationMember(swipeConversationId, userId, ago(40)),
    conversationMember(swipeConversationId, meiId, ago(40)),
    conversationMember(swipeConversationId, miaId, ago(40)),
    conversationMember(swipeConversationId, azheId, ago(40)),
    conversationMember(openTableConversationId, actors.danbing, ago(48)),
    conversationMember(openTableConversationId, actors.openTableGuests[0], ago(44)),
    conversationMember(openTableConversationId, actors.openTableGuests[1], ago(42)),
    conversationMember(dmPlanConversationId, userId, ago(24)),
    conversationMember(dmPlanConversationId, meiId, ago(24)),
    conversationMember(inviteConversationId, actors.zhennai, ago(36)),
  ];

  const messageRows: StarterPackPlan['messageRows'] = [
    {
      id: nextId(),
      conversationId: dmConversationId,
      senderKey: userKey(meiId),
      kind: 'text',
      body: '好啊，拉麵！',
      clientId: null,
      createdAt: ago(22),
    },
    {
      id: nextId(),
      conversationId: dmConversationId,
      senderKey: userKey(userId),
      kind: 'text',
      body: `${minuteText} 在店門口見`,
      clientId: null,
      createdAt: ago(20),
    },
    {
      id: nextId(),
      conversationId: dmConversationId,
      senderKey: userKey(meiId),
      kind: 'text',
      body: '我先去佔位子',
      clientId: null,
      createdAt: ago(18),
    },
    {
      id: nextId(),
      conversationId: dmConversationId,
      senderKey: userKey(meiId),
      kind: 'text',
      body: '我到附近了，慢慢來',
      clientId: null,
      createdAt: ago(3),
    },
    {
      id: nextId(),
      conversationId: swipeConversationId,
      senderKey: userKey(meiId),
      kind: 'text',
      body: '我想吃咖哩',
      clientId: null,
      createdAt: ago(8),
    },
  ];

  const friendRows: StarterPackPlan['friendRows'] = friendIds.map((friendId) => {
    const [low, high] = [userId, friendId].sort();
    return {
      userLow: low as string,
      userHigh: high as string,
      source: 'mock' as const,
      createdAt: ago(55),
    };
  });

  const ledgerRows: StarterPackPlan['ledgerRows'] = [
    {
      id: nextId(),
      userId,
      currency: 'bites',
      delta: 500,
      reason: 'welcome',
      refType: 'starter_pack',
      refId: userId,
      day: taipeiDay(now),
      capped: false,
      createdAt: now,
    },
  ];

  return {
    friendRows,
    mealRows,
    memberRows,
    candidateRows,
    swipeRows,
    inviteRows,
    requestRows,
    conversationRows,
    conversationMemberRows,
    messageRows,
    ledgerRows,
  };
}

type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

function requirePersona(tx: Tx, handle: string): string {
  const row = tx
    .select({ id: users.id })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(profiles.handle, handle), eq(users.isMock, true)))
    .all()[0];
  if (row === undefined) {
    throw new Error(`starter pack needs the mock persona "${handle}" — run seedMock first`);
  }
  return row.id;
}

function requirePlace(tx: Tx, name: string): StarterPlace {
  const row = tx
    .select({ id: places.id, name: places.name, lat: places.lat, lng: places.lng })
    .from(places)
    .where(eq(places.name, name))
    .all()[0];
  if (row === undefined)
    throw new Error(`starter pack needs the place "${name}" — run seedMock first`);
  return row;
}

/** Writes the starter pack for `userId` exactly once. */
export function createStarterPack(h: DbHandle, userId: string, clock: Clock): { created: boolean } {
  const now = Math.trunc(clock.now());
  const ids = createRuntimeIds(clock);
  return h.db.transaction((tx) => {
    const changed = tx
      .update(profiles)
      .set({ starterPackAt: now, updatedAt: now })
      .where(and(eq(profiles.userId, userId), isNull(profiles.starterPackAt)))
      .run().changes;
    if (changed === 0) return { created: false };

    const spotRow = tx
      .select({ id: townSpots.id, name: townSpots.name, lat: townSpots.lat, lng: townSpots.lng })
      .from(townSpots)
      .where(eq(townSpots.name, '校門口'))
      .all()[0];
    if (spotRow === undefined) {
      throw new Error('starter pack needs the 校門口 spot — run seedBase first');
    }

    const friends = [
      requirePersona(tx, 'azhe'),
      requirePersona(tx, 'xiaomei'),
      requirePersona(tx, 'mia'),
      requirePersona(tx, 'kaiwen'),
    ] as const;
    const actors: StarterPackActors = {
      friends,
      zhennai: requirePersona(tx, 'zhennai'),
      fanqie: requirePersona(tx, 'fanqie'),
      danbing: requirePersona(tx, 'danbing'),
      openTableGuests: [requirePersona(tx, 'jipai'), requirePersona(tx, 'luru')],
      ramen: requirePlace(tx, '拉麵職人'),
      deck: DECK_NAMES.map((name) => requirePlace(tx, name)),
      spot: spotRow,
    };

    const { at, slot } = starterMealTime(now);
    const plan = planStarterPack({
      now,
      userId,
      slot,
      mealAt: at,
      actors,
      nextId: () => ids.next(),
    });

    tx.insert(friendships).values(plan.friendRows).run();
    tx.insert(meals).values(plan.mealRows).run();
    tx.insert(mealMembers).values(plan.memberRows).run();
    tx.insert(mealCandidates).values(plan.candidateRows).run();
    tx.insert(mealSwipes).values(plan.swipeRows).run();
    tx.insert(mealInvites).values(plan.inviteRows).run();
    tx.insert(messageRequests).values(plan.requestRows).run();
    tx.insert(conversations).values(plan.conversationRows).run();
    tx.insert(conversationMembers).values(plan.conversationMemberRows).run();
    tx.insert(messages).values(plan.messageRows).run();
    earnInTx(tx, {
      userId,
      reason: 'welcome',
      refType: 'starter_pack',
      refId: userId,
      now,
    });

    // Freeze the deck score with the same scorer the deck service uses, and
    // schedule the meal jobs the created meals need (§8.9).
    const swipeMeal = plan.mealRows.find((row) => row.mode === 'swipe');
    if (swipeMeal !== undefined) {
      const scores = new Map(
        deckPlacesFor(h, swipeMeal as unknown as MealRow, now).map((place) => [
          place.id,
          deckScore(place),
        ]),
      );
      const updateScore = h.sqlite.prepare(
        'UPDATE meal_candidates SET score = ? WHERE meal_id = ? AND place_id = ?',
      );
      for (const place of actors.deck.slice(0, 6)) {
        updateScore.run(scores.get(place.id) ?? 0, swipeMeal.id, place.id);
      }
    }
    for (const meal of plan.mealRows) {
      insertMealJobs(
        h,
        ids,
        {
          id: meal.id,
          meetAt: meal.meetAt,
          mode: meal.mode,
        },
        now,
      );
    }
    tx.update(profiles).set({ updatedAt: now }).where(eq(profiles.userId, userId)).run();

    return { created: true };
  });
}
