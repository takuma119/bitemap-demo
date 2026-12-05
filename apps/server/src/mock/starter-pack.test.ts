import {
  SLOT_AFTERNOON_START_MIN,
  SLOT_DINNER_START_MIN,
  SLOT_LATE_NIGHT_START_MIN,
  SLOT_LUNCH_START_MIN,
  STARTER_MEAL_LEAD_MS,
  fixedClock,
  taipeiMinute,
} from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import {
  all,
  createUserWithProfile,
  num,
  one,
  str,
  tableNames,
  type DbRow,
  type SqlValue,
} from '../db/test-fixtures';
import { seedBase } from '../seed/base';
import { seedMock } from '../seed/mock';
import { createStarterPack, starterMealTime } from './starter-pack';

const MINUTE_MS = 60_000;
const GRID_MS = 30 * MINUTE_MS;
const NOW = Date.parse('2026-12-07T12:08:00+08:00');
const DINNER_NOW = Date.parse('2026-12-07T18:40:00+08:00');

const clockFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function taipeiHHMM(ms: number): string {
  return clockFmt.format(ms);
}

/** Brute-force reference: step through the :00/:30 grid until a meal slot. */
function referenceStarterMealTime(now: number): { at: number; slot: 'lunch' | 'dinner' } {
  const earliest = now + STARTER_MEAL_LEAD_MS;
  let candidate = Math.ceil(earliest / GRID_MS) * GRID_MS;
  // Lunch and dinner slots recur daily, so this always terminates quickly.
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

let handle: DbHandle | undefined;
let userA = '';
let userB = '';
let personaCountBefore = 0;
let personaCountAfter = 0;
let firstA: { created: boolean } = { created: false };
let firstB: { created: boolean } = { created: false };
let lunchAt = 0;
let dinnerAt = 0;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

function rows(sql: string, ...params: SqlValue[]): DbRow[] {
  return all(db().sqlite, sql, ...params);
}

function row(sql: string, ...params: SqlValue[]): DbRow {
  return one(db().sqlite, sql, ...params);
}

function inList(values: readonly string[]): string {
  return values.map(() => '?').join(', ');
}

function personaId(name: string): string {
  return str(
    row(
      `SELECT u.id AS id
         FROM users u
         JOIN profiles p ON p.user_id = u.id
         JOIN mock_personas m ON m.user_id = u.id
        WHERE p.display_name = ? AND u.is_mock = 1`,
      name,
    )['id'],
  );
}

function snapshotCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const table of tableNames(db().sqlite)) {
    counts.set(table, num(row(`SELECT COUNT(*) AS c FROM "${table}"`)['c']));
  }
  return counts;
}

function expectInCreatedWindow(entries: readonly DbRow[]): void {
  for (const entry of entries) {
    const createdAt = num(entry['created_at']);
    expect(createdAt).toBeGreaterThanOrEqual(NOW - 60 * MINUTE_MS);
    expect(createdAt).toBeLessThanOrEqual(NOW);
  }
}

beforeAll(() => {
  handle = createTestDb();
  seedBase(handle);
  seedMock(handle, { now: NOW });
  personaCountBefore = num(row('SELECT COUNT(*) AS c FROM users WHERE is_mock = 1')['c']);

  userA = createUserWithProfile(handle.sqlite, {
    phone_e164: '+886912345678',
    is_mock: 0,
  });
  userB = createUserWithProfile(handle.sqlite, {
    phone_e164: '+886912345679',
    is_mock: 0,
  });

  lunchAt = starterMealTime(NOW).at;
  dinnerAt = starterMealTime(DINNER_NOW).at;
  firstA = createStarterPack(handle, userA, fixedClock(NOW));
  firstB = createStarterPack(handle, userB, fixedClock(DINNER_NOW));
  personaCountAfter = num(row('SELECT COUNT(*) AS c FROM users WHERE is_mock = 1')['c']);
}, 180_000);

afterAll(() => {
  handle?.close();
  handle = undefined;
});

describe('starterMealTime', () => {
  it('matches a grid-stepping reference for every minute of one week', () => {
    const weekStart = Date.parse('2026-12-07T00:00:00+08:00');
    for (let minute = 0; minute < 7 * 24 * 60; minute += 1) {
      const now = weekStart + minute * MINUTE_MS;
      expect(starterMealTime(now)).toEqual(referenceStarterMealTime(now));
      if (minute % 257 === 0) {
        const offsetNow = now + 17_123;
        expect(starterMealTime(offsetNow)).toEqual(referenceStarterMealTime(offsetNow));
      }
    }
  }, 60_000);

  it('rounds up to the next on-grid lunch or dinner slot', () => {
    expect(starterMealTime(NOW)).toEqual({
      at: Date.parse('2026-12-07T13:00:00+08:00'),
      slot: 'lunch',
    });
    expect(starterMealTime(Date.parse('2026-12-07T13:16:00+08:00'))).toEqual({
      at: Date.parse('2026-12-07T17:00:00+08:00'),
      slot: 'dinner',
    });
    expect(starterMealTime(Date.parse('2026-12-07T20:20:00+08:00'))).toEqual({
      at: Date.parse('2026-12-08T10:30:00+08:00'),
      slot: 'lunch',
    });
    expect(starterMealTime(DINNER_NOW)).toEqual({
      at: Date.parse('2026-12-07T19:30:00+08:00'),
      slot: 'dinner',
    });
  });
});

describe('createStarterPack', () => {
  it('creates the pack once and leaves every table unchanged on the second call', () => {
    expect(firstA).toEqual({ created: true });
    const before = snapshotCounts();
    expect(createStarterPack(db(), userA, fixedClock(NOW))).toEqual({ created: false });
    expect(snapshotCounts()).toEqual(before);
  });

  it('gives a second user their own pack without adding persona users', () => {
    expect(firstB).toEqual({ created: true });
    expect(personaCountAfter).toBe(personaCountBefore);
    expect(
      rows('SELECT 1 AS hit FROM friendships WHERE user_low = ? OR user_high = ?', userB, userB),
    ).toHaveLength(4);
    const dinnerGroup = row(
      `SELECT m.meet_at AS meet_at
         FROM meals m
        WHERE m.title = '晚餐四人組' AND m.host_user_id = ?`,
      userB,
    );
    expect(num(dinnerGroup['meet_at'])).toBe(dinnerAt);
    expect(
      rows(`SELECT 1 AS hit FROM meals WHERE title = '晚餐四人組' AND host_user_id = ?`, userB),
    ).toHaveLength(1);
    expect(
      rows(`SELECT 1 AS hit FROM meals WHERE title = '午餐四人組' AND host_user_id = ?`, userB),
    ).toHaveLength(0);
  });

  it('adds the four friendships from the mock source', () => {
    const friends = rows(
      `SELECT p.display_name AS name, f.source AS source
         FROM friendships f
         JOIN users u
           ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
         JOIN profiles p ON p.user_id = u.id
        WHERE f.user_low = ? OR f.user_high = ?`,
      userA,
      userA,
      userA,
    );
    expect(friends).toHaveLength(4);
    const names = new Set(friends.map((friend) => str(friend['name'])));
    expect(names).toEqual(new Set(['阿哲', '小美', 'Mia', '凱文']));
    for (const friend of friends) expect(str(friend['source'])).toBe('mock');
  });

  it('invites the user to a ramen meal at T from 想睡的珍奶', () => {
    const invite = row(
      `SELECT mi.note AS note, mi.status AS status, m.meet_at AS meet_at,
              m.host_user_id AS host_id, m.place_id AS place_id,
              pl.name AS place_name, hp.display_name AS from_name
         FROM meal_invites mi
         JOIN meals m ON m.id = mi.meal_id
         JOIN places pl ON pl.id = m.place_id
         JOIN profiles hp ON hp.user_id = mi.from_user_id
        WHERE mi.to_user_id = ? AND mi.status = 'pending' AND hp.display_name = '想睡的珍奶'`,
      userA,
    );
    expect(str(invite['note'])).toBe('我也想吃拉麵');
    expect(str(invite['place_name'])).toBe('拉麵職人');
    expect(num(invite['meet_at'])).toBe(lunchAt);
    expect(str(invite['host_id'])).toBe(personaId('想睡的珍奶'));
  });

  it('adds the pending message request from 剛下課的番茄', () => {
    const request = row(
      `SELECT mr.body AS body
         FROM message_requests mr
         JOIN profiles p ON p.user_id = mr.from_user_id
        WHERE mr.to_user_id = ? AND mr.status = 'pending' AND p.display_name = '剛下課的番茄'`,
      userA,
    );
    expect(str(request['body'])).toBe(`嗨！我也想吃拉麵，${taipeiHHMM(lunchAt)} 前一起嗎？`);
  });

  it("adds 害羞的蛋餅's open table: 3/5 joined, approval required, no place", () => {
    const table = row(
      `SELECT m.id AS id, m.capacity AS capacity, m.open_to_nearby AS open_to_nearby,
              m.approval_required AS approval_required, m.place_id AS place_id,
              m.meet_at AS meet_at, s.name AS spot_name
         FROM meals m
         JOIN users u ON u.id = m.host_user_id
         JOIN profiles p ON p.user_id = u.id
         LEFT JOIN town_spots s ON s.id = m.meet_spot_id
        WHERE p.display_name = '害羞的蛋餅' AND m.open_to_nearby = 1 AND m.meet_at = ?
          AND m.created_at >= ?`,
      lunchAt,
      NOW - 60 * MINUTE_MS,
    );
    expect(num(table['capacity'])).toBe(5);
    expect(num(table['approval_required'])).toBe(1);
    expect(table['place_id']).toBeNull();
    expect(num(table['meet_at'])).toBe(lunchAt);
    expect(str(table['spot_name'])).toBe('校門口');
    const joined = row(
      `SELECT COUNT(*) AS c FROM meal_members WHERE meal_id = ? AND status = 'joined'`,
      str(table['id']),
    );
    expect(num(joined['c'])).toBe(3);
  });

  it('adds the DM with 小美 and the decided two-person ramen plan', () => {
    const meiId = personaId('小美');
    const dmKey = [userA, meiId].sort().join('|');
    const dm = row(`SELECT id FROM conversations WHERE kind = 'dm' AND dm_key = ?`, dmKey);
    const dmMembers = rows(
      `SELECT member_key FROM conversation_members WHERE conversation_id = ?`,
      str(dm['id']),
    );
    expect(dmMembers.map((member) => str(member['member_key'])).sort()).toEqual(
      [`u:${userA}`, `u:${meiId}`].sort(),
    );

    const plan = row(
      `SELECT m.id AS id, m.mode AS mode, m.state AS state, m.capacity AS capacity,
              m.meet_at AS meet_at, pl.name AS place_name,
              (SELECT COUNT(*) FROM meal_members mm WHERE mm.meal_id = m.id) AS member_count
         FROM meals m
         JOIN places pl ON pl.id = m.place_id
        WHERE m.state = 'decided'
          AND m.place_id = (SELECT id FROM places WHERE name = '拉麵職人')
          AND m.meet_at = ?
          AND EXISTS (
            SELECT 1 FROM meal_members mm
             WHERE mm.meal_id = m.id AND mm.user_id = ? AND mm.status = 'joined'
          )
          AND EXISTS (
            SELECT 1 FROM meal_members mm
             WHERE mm.meal_id = m.id AND mm.user_id = ? AND mm.status = 'joined'
          )`,
      lunchAt,
      userA,
      meiId,
    );
    expect(str(plan['mode'])).toBe('fixed');
    expect(num(plan['capacity'])).toBe(2);
    expect(num(plan['member_count'])).toBe(2);
    expect(str(plan['place_name'])).toBe('拉麵職人');
  });

  it('adds the 午餐四人組 swipe meal with three finished personas', () => {
    const group = row(
      `SELECT m.id AS id, m.mode AS mode, m.state AS state, m.meet_at AS meet_at,
              s.name AS spot_name
         FROM meals m
         LEFT JOIN town_spots s ON s.id = m.meet_spot_id
        WHERE m.title = '午餐四人組' AND m.host_user_id = ?`,
      userA,
    );
    const mealId = str(group['id']);
    expect(str(group['mode'])).toBe('swipe');
    expect(str(group['state'])).toBe('choosing');
    expect(num(group['meet_at'])).toBe(lunchAt);
    expect(str(group['spot_name'])).toBe('校門口');

    const members = rows(
      `SELECT mm.user_id AS user_id, mm.member_key AS member_key, mm.role AS role,
              mm.status AS status, mm.swipe_done_at AS swipe_done_at
         FROM meal_members mm
        WHERE mm.meal_id = ?`,
      mealId,
    );
    expect(members).toHaveLength(4);
    const host = members.find((member) => str(member['user_id']) === userA);
    expect(host).toBeDefined();
    if (host === undefined) return;
    expect(str(host['role'])).toBe('host');
    expect(host['swipe_done_at']).toBeNull();

    const personaIds = new Set(['小美', 'Mia', '阿哲'].map((name) => personaId(name)));
    const personaMembers = members.filter(
      (member) => typeof member['user_id'] === 'string' && personaIds.has(member['user_id']),
    );
    expect(personaMembers).toHaveLength(3);
    for (const member of personaMembers) {
      expect(member['swipe_done_at']).not.toBeNull();
    }

    const candidates = rows(
      `SELECT place_id FROM meal_candidates WHERE meal_id = ? AND deck_round = 1`,
      mealId,
    );
    expect(candidates).toHaveLength(6);
    expect(new Set(candidates.map((candidate) => str(candidate['place_id']))).size).toBe(6);

    const swipes = rows(
      `SELECT member_key, liked FROM meal_swipes WHERE meal_id = ? AND deck_round = 1`,
      mealId,
    );
    for (const member of personaMembers) {
      const memberKey = str(member['member_key']);
      const mine = swipes.filter((swipe) => str(swipe['member_key']) === memberKey);
      expect(mine).toHaveLength(6);
      expect(mine.some((swipe) => num(swipe['liked']) === 1)).toBe(true);
      expect(mine.some((swipe) => num(swipe['liked']) === 0)).toBe(true);
    }
    expect(swipes.filter((swipe) => str(swipe['member_key']) === `u:${userA}`)).toHaveLength(0);

    const chat = row(`SELECT id FROM conversations WHERE kind = 'meal' AND meal_id = ?`, mealId);
    expect(
      rows(
        `SELECT 1 AS hit FROM messages
          WHERE conversation_id = ? AND sender_key = ? AND body = '我想吃咖哩'`,
        str(chat['id']),
        `u:${personaId('小美')}`,
      ),
    ).toHaveLength(1);
  });

  it('gives 500 Bites and a zero XP profile', () => {
    const ledger = rows(
      `SELECT delta, currency, reason FROM ledger WHERE user_id = ? AND reason = 'welcome'`,
      userA,
    );
    expect(ledger).toHaveLength(1);
    expect(num(ledger[0]?.['delta'] ?? Number.NaN)).toBe(500);
    expect(str(ledger[0]?.['currency'] ?? '')).toBe('bites');
    const profile = row(`SELECT bites_balance, total_xp FROM profiles WHERE user_id = ?`, userA);
    expect(num(profile['bites_balance'])).toBe(500);
    expect(num(profile['total_xp'])).toBe(0);
  });

  it('marks every starter meal as mock and stamps every starter row with the frozen clock', () => {
    const packMeals = rows(`SELECT id, is_mock, created_at FROM meals WHERE meet_at = ?`, lunchAt);
    expect(packMeals.length).toBeGreaterThanOrEqual(4);
    for (const meal of packMeals) expect(num(meal['is_mock'])).toBe(1);
    expectInCreatedWindow(packMeals);

    const packMealIds = packMeals.map((meal) => str(meal['id']));
    expectInCreatedWindow(
      rows(
        `SELECT created_at FROM meal_members WHERE meal_id IN (${inList(packMealIds)})`,
        ...packMealIds,
      ),
    );
    expectInCreatedWindow(
      rows(
        `SELECT created_at FROM meal_candidates WHERE meal_id IN (${inList(packMealIds)})`,
        ...packMealIds,
      ),
    );
    expectInCreatedWindow(
      rows(
        `SELECT created_at FROM meal_swipes WHERE meal_id IN (${inList(packMealIds)})`,
        ...packMealIds,
      ),
    );
    expectInCreatedWindow(rows(`SELECT created_at FROM meal_invites WHERE to_user_id = ?`, userA));
    expectInCreatedWindow(
      rows(`SELECT created_at FROM message_requests WHERE to_user_id = ?`, userA),
    );
    expectInCreatedWindow(
      rows(`SELECT created_at FROM friendships WHERE user_low = ? OR user_high = ?`, userA, userA),
    );
    expectInCreatedWindow(rows(`SELECT created_at FROM ledger WHERE user_id = ?`, userA));

    const meiId = personaId('小美');
    const conversations = rows(
      `SELECT id, created_at FROM conversations
        WHERE (kind = 'dm' AND dm_key = ?)
           OR (kind = 'meal' AND meal_id IN (${inList(packMealIds)}))`,
      [userA, meiId].sort().join('|'),
      ...packMealIds,
    );
    expect(conversations.length).toBeGreaterThanOrEqual(2);
    expectInCreatedWindow(conversations);
    const conversationIds = conversations.map((conversation) => str(conversation['id']));
    expectInCreatedWindow(
      rows(
        `SELECT created_at FROM messages WHERE conversation_id IN (${inList(conversationIds)})`,
        ...conversationIds,
      ),
    );
  });
});
