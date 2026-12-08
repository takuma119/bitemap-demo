/**
 * Shared fixture world for WP6.2 acceptance tests (`wipe.test.ts`,
 * `mock-world-off.test.ts`, `status.test.ts`).
 *
 * Builds a deterministically seeded mock world plus two real users (A and B)
 * who go through real onboarding (receiving the §20.2 starter pack) and then
 * interact with each other, with mock places, with a user-created place, and
 * with personas via the real tRPC procedures wherever they exist.
 */
import {
  MEAL_MEET_STEP_MS,
  intentUntilOptions,
  taipeiDay,
  type MealCreateOutput,
} from '@bitemap/shared';
import { expect } from 'vitest';

import type { DbHandle } from '../db';
import { all, insertRow, num, one, str, type DbRow } from '../db/test-fixtures';
import {
  GATE,
  NOW,
  addDm,
  addFriend,
  addMessage,
  makeDriverApp,
  mutate,
  nextId,
  onboard,
  personas,
  query,
  seedDriverDb,
  signIn,
  type DriverRig,
  type PersonaInfo,
} from './driver/driver-rig.fixture';

export interface WipeWorld {
  h: DbHandle;
  rig: DriverRig;
  userA: { userId: string; cookie: string };
  userB: { userId: string; cookie: string };
  azhe: PersonaInfo;
  xiaomei: PersonaInfo;
  mockPlaceId: string;
  userPlaceId: string;
  dmConversationId: string;
  dmMessageIds: [string, string];
  realMealId: string;
  realMealConversationId: string;
  realMealMessageIds: [string, string];
  mockVisitId: string;
  userVisitId: string;
  intentId: string;
  reportId: string;
  personaIds: Set<string>;
  personaNames: Set<string>;
}

/** Lists every non-internal SQLite table in deterministic alphabetical order. */
export function listUserTables(h: DbHandle): string[] {
  const rows = all(
    h.sqlite,
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name`,
  );
  return rows.map((r) => str(r['name']));
}

/** Full deterministic dump of every user table (`SELECT * FROM t ORDER BY rowid`). */
export function dumpAllTables(h: DbHandle): Record<string, DbRow[]> {
  const out: Record<string, DbRow[]> = {};
  for (const name of listUserTables(h)) {
    out[name] = all(h.sqlite, `SELECT * FROM "${name}" ORDER BY rowid`);
  }
  return out;
}

/** Exact row counts for every user table. */
export function tableCounts(h: DbHandle): Record<string, number> {
  const out: Record<string, number> = {};
  for (const name of listUserTables(h)) {
    const r = one(h.sqlite, `SELECT COUNT(*) AS c FROM "${name}"`);
    out[name] = num(r['c']);
  }
  return out;
}

/** Columns of a table from `PRAGMA table_info`. */
export function tableColumns(h: DbHandle, table: string): Array<{ name: string; type: string }> {
  const rows = all(h.sqlite, `PRAGMA table_info("${table}")`);
  return rows.map((r) => ({ name: str(r['name']), type: str(r['type']).toUpperCase() }));
}

function roundUpToGrid(ms: number, stepMs: number): number {
  return Math.ceil(ms / stepMs) * stepMs;
}

/**
 * Builds the full WP6.2 fixture world on a fresh in-memory DB.
 * Pass `mockWorld: false` only when testing `MOCK_WORLD=off` on top of an
 * already-seeded DB (use `buildWipeWorld` then `makeDriverApp(world.h, NOW, { mockWorld: false })`).
 */
export async function buildWipeWorld(): Promise<WipeWorld> {
  const h = seedDriverDb(NOW);
  const rig = makeDriverApp(h, NOW, { mockWorld: true, mockDriver: 'manual' });

  const allPersonas = personas(h);
  const azhe = allPersonas.find((p) => p.displayName === '阿哲');
  const xiaomei = allPersonas.find((p) => p.displayName === '小美');
  if (azhe === undefined || xiaomei === undefined) {
    throw new Error('seeded personas 阿哲 / 小美 not found');
  }

  // Pick a mock place that already has at least one persona comment (for mock-world-off checks).
  const commentedPlace = all(
    h.sqlite,
    `SELECT p.id AS id
       FROM places p
       JOIN visits v ON v.place_id = p.id
      WHERE p.is_mock = 1 AND v.is_mock = 1 AND v.comment IS NOT NULL AND v.comment != ''
      ORDER BY p.id
      LIMIT 1`,
  )[0];
  const mockPlaceId =
    commentedPlace !== undefined
      ? str(commentedPlace['id'])
      : str(one(h.sqlite, `SELECT id FROM places WHERE is_mock = 1 ORDER BY id LIMIT 1`)['id']);

  // Onboard two real users A and B via real procedures (each receives the §20.2 starter pack).
  const userA = await onboard(rig, { displayName: '真實用戶甲' });
  const userB = await onboard(rig, { displayName: '真實用戶乙' });

  // A and B are friends; a DM between A and B with 2 messages.
  addFriend(h, userA.userId, userB.userId, NOW - 60_000);
  const dmConversationId = addDm(h, userA.userId, userB.userId, NOW - 30_000);
  const dmMsg1 = addMessage(h, dmConversationId, userA.userId, '午餐吃什麼？', NOW - 20_000);
  const dmMsg2 = addMessage(h, dmConversationId, userB.userId, '都可以！', NOW - 10_000);

  // B creates a user-created place via `places.create`.
  const createdPlace = await mutate<{ kind: 'created'; id: string }>(
    rig,
    userB.cookie,
    'places.create',
    {
      name: '真實私房小館',
      category: 'bento',
      lat: GATE.lat + 0.0005,
      lng: GATE.lng + 0.0005,
      priceMin: 90,
      priceMax: 150,
      force: true,
    },
  );
  expect(createdPlace.kind).toBe('created');
  const userPlaceId = createdPlace.id;

  // A has counted visits at the mock place and at B's user-created place.
  const mockVisitId = nextId();
  insertRow(h.sqlite, 'visits', {
    id: mockVisitId,
    user_id: userA.userId,
    place_id: mockPlaceId,
    visit_day: taipeiDay(NOW - 3_000_000),
    arrived_at: NOW - 3_600_000,
    pressed_at: NOW - 3_000_000,
    counted_at: NOW - 3_000_000,
    status: 'counted',
    method: 'manual',
    meal_id: null,
    comment: null,
    comment_at: null,
    comment_hidden: 0,
    spoofed: 0,
    is_mock: 0,
    created_at: NOW - 3_600_000,
  });
  // Add A's comment on the counted visit via `stamps.comment`.
  await mutate(rig, userA.cookie, 'stamps.comment', {
    visitId: mockVisitId,
    text: '湯頭很濃很好吃',
  });

  const userVisitId = nextId();
  insertRow(h.sqlite, 'visits', {
    id: userVisitId,
    user_id: userA.userId,
    place_id: userPlaceId,
    visit_day: taipeiDay(NOW - 6_600_000),
    arrived_at: NOW - 7_200_000,
    pressed_at: NOW - 6_600_000,
    counted_at: NOW - 6_600_000,
    status: 'counted',
    method: 'manual',
    meal_id: null,
    comment: '私房菜很讚',
    comment_at: NOW - 6_500_000,
    comment_hidden: 0,
    spoofed: 0,
    is_mock: 0,
    created_at: NOW - 7_200_000,
  });

  // A favourites the mock place and casts a crowd tag vote on it.
  await mutate(rig, userA.cookie, 'places.favorite', { id: mockPlaceId, on: true });
  await mutate(rig, userA.cookie, 'places.vote', {
    id: mockPlaceId,
    tagKey: 'solo_ok',
    on: true,
  });

  // A has an active intent.
  const untilOptions = intentUntilOptions(NOW);
  expect(untilOptions.length).toBeGreaterThan(0);
  const intentRes = await mutate<{ id: string }>(rig, userA.cookie, 'intents.upsert', {
    foodKey: 'ramen',
    untilAt: untilOptions[0]!,
    seats: 2,
    audience: 'nearby',
  });
  const intentId = intentRes.id;

  // B sends a report on persona 阿哲.
  const reportRes = await mutate<{ id: string }>(rig, userB.cookie, 'safety.reports.create', {
    targetKind: 'user',
    targetId: azhe.userId,
    targetUserId: azhe.userId,
    reason: 'other',
    note: '測試檢舉假人',
  });
  const reportId = reportRes.id;

  // Real meal hosted by A with B and persona 阿哲 as members, with chat messages from A and B.
  const meetAt = roundUpToGrid(NOW + 90 * 60_000, MEAL_MEET_STEP_MS);
  const mealOut = await mutate<MealCreateOutput>(rig, userA.cookie, 'meals.create', {
    meetAt,
    meet: { label: '校門口', lat: GATE.lat, lng: GATE.lng },
    mode: 'fixed',
    placeId: mockPlaceId,
    foodKeys: ['ramen'],
    inviteUserIds: [userB.userId, azhe.userId],
    openToNearby: false,
    approvalRequired: false,
    womenOnly: false,
    sameSchoolOnly: false,
  });
  const realMealId = mealOut.id;

  // B accepts the meal invite via `meals.respondInvite`.
  const bInvites = await query<{ items: Array<{ inviteId: string; mealId: string }> }>(
    rig,
    userB.cookie,
    'meals.invitesForMe',
    {},
  );
  const bInvite = bInvites.items.find((inv) => inv.mealId === realMealId);
  if (bInvite === undefined) throw new Error('expected meal invite for user B');
  await mutate(rig, userB.cookie, 'meals.respondInvite', {
    inviteId: bInvite.inviteId,
    action: 'accept',
  });

  // 阿哲 accepts the meal invite via `meals.respondInvite` (using dev session).
  const azheCookie = await signIn(rig, azhe.userId);
  const azheInvites = await query<{ items: Array<{ inviteId: string; mealId: string }> }>(
    rig,
    azheCookie,
    'meals.invitesForMe',
    {},
  );
  const azheInvite = azheInvites.items.find((inv) => inv.mealId === realMealId);
  if (azheInvite === undefined) throw new Error('expected meal invite for 阿哲');
  await mutate(rig, azheCookie, 'meals.respondInvite', {
    inviteId: azheInvite.inviteId,
    action: 'accept',
  });

  const mealConv = one(
    h.sqlite,
    `SELECT id FROM conversations WHERE meal_id = ? AND kind = 'meal'`,
    realMealId,
  );
  const realMealConversationId = str(mealConv['id']);
  const mealMsg1 = addMessage(
    h,
    realMealConversationId,
    userA.userId,
    '等下校門口見！',
    NOW + 1_000,
  );
  const mealMsg2 = addMessage(h, realMealConversationId, userB.userId, '好，馬上到！', NOW + 2_000);

  // Collect persona ids and display names from the DB (oracle).
  const personaRows = all(
    h.sqlite,
    `SELECT u.id AS id, p.display_name AS display_name
       FROM users u
       JOIN profiles p ON p.user_id = u.id
      WHERE u.is_mock = 1`,
  );
  const personaIds = new Set(personaRows.map((r) => str(r['id'])));
  const personaNames = new Set(personaRows.map((r) => str(r['display_name'])));

  return {
    h,
    rig,
    userA,
    userB,
    azhe,
    xiaomei,
    mockPlaceId,
    userPlaceId,
    dmConversationId,
    dmMessageIds: [dmMsg1, dmMsg2],
    realMealId,
    realMealConversationId,
    realMealMessageIds: [mealMsg1, mealMsg2],
    mockVisitId,
    userVisitId,
    intentId,
    reportId,
    personaIds,
    personaNames,
  };
}
