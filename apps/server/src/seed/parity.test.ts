import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

import {
  haversineM,
  parseHHMM,
  taipeiDay,
  taipeiTimeAt,
  taipeiWeekday,
  TITLES,
  walkMinutes,
} from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import {
  all,
  num,
  one,
  parseSpecTables,
  primaryKey,
  REPO_ROOT,
  str,
  type DbRow,
} from '../db/test-fixtures';
import { PARITY_NOW_MS, PARITY_POSITIONS, seedParity } from './parity';

interface V5Me {
  name: string;
  handle: string;
  sp: string;
  lv: number;
  title?: string;
  xp: number;
  bites: number;
  today: number;
}

interface V5Person {
  name: string;
  sp: string;
  title?: string;
  anon?: boolean;
}

interface V5Place {
  name: string;
  cat: string;
  price: string;
  walk: number;
  until: string;
  re: number;
  n: number;
  g: string;
  gn: string;
  addr?: string;
  why?: string;
}

interface Oracle {
  me: V5Me;
  people: Record<string, V5Person>;
  places: Record<string, V5Place>;
}

function extractLiteral(source: string, name: string): unknown {
  const match = new RegExp(`V5\\.${name}\\s*=\\s*(\\{[\\s\\S]*?\\});`).exec(source);
  if (match?.[1] === undefined) throw new Error(`could not extract V5.${name}`);
  const sandbox: { result: unknown } = { result: undefined };
  runInNewContext(`result = (${match[1]})`, sandbox, { timeout: 2_000 });
  return sandbox.result;
}

function loadOracle(): Oracle {
  const source = readFileSync(join(REPO_ROOT, 'design/v5-prototype/js/kit.js'), 'utf8');
  const sandbox: { window: Record<string, unknown> } = { window: {} };
  try {
    runInNewContext(source, sandbox, { timeout: 2_000 });
    const V5 = sandbox.window['V5'] as
      | { ME?: V5Me; PEOPLE?: Record<string, V5Person>; PLACES?: Record<string, V5Place> }
      | undefined;
    if (V5?.ME === undefined || V5.PEOPLE === undefined || V5.PLACES === undefined) {
      throw new Error('kit.js did not expose V5.ME / V5.PEOPLE / V5.PLACES');
    }
    return { me: V5.ME, people: V5.PEOPLE, places: V5.PLACES };
  } catch {
    return {
      me: extractLiteral(source, 'ME') as V5Me,
      people: extractLiteral(source, 'PEOPLE') as Record<string, V5Person>,
      places: extractLiteral(source, 'PLACES') as Record<string, V5Place>,
    };
  }
}

const ORACLE = loadOracle();
const PARITY_DAY = taipeiDay(PARITY_NOW_MS);
const PARITY_WEEKDAY = taipeiWeekday(PARITY_NOW_MS);
const NOON_EIGHT = 12 * 60 + 8;

let handle: DbHandle | undefined;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

function profileRow(name: string): DbRow {
  return one(db().sqlite, 'SELECT * FROM profiles WHERE display_name = ?', name);
}

function userId(name: string): string {
  return str(profileRow(name)['user_id']);
}

function userIsMock(id: string): number {
  return num(one(db().sqlite, 'SELECT is_mock FROM users WHERE id = ?', id)['is_mock']);
}

function placeRow(name: string): DbRow {
  return one(db().sqlite, 'SELECT * FROM places WHERE name = ?', name);
}

function placeId(name: string): string {
  return str(placeRow(name)['id']);
}

function mealRow(title: string): DbRow {
  return one(db().sqlite, 'SELECT * FROM meals WHERE title = ?', title);
}

function conversationForMeal(mealId: string): string {
  return str(one(db().sqlite, 'SELECT id FROM conversations WHERE meal_id = ?', mealId)['id']);
}

function messagesIn(conversationId: string): DbRow[] {
  return all(
    db().sqlite,
    'SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, id',
    conversationId,
  );
}

function senderName(row: DbRow): string {
  const key = str(row['sender_key']);
  return str(
    one(db().sqlite, "SELECT display_name FROM profiles WHERE ('u:' || user_id) = ?", key)[
      'display_name'
    ],
  );
}

function xpToReach(level: number): number {
  let total = 0;
  for (let current = 1; current < level; current += 1) total += 50 * current + 450;
  return total;
}

function parseCount(text: string): number {
  return text.endsWith('k') ? Math.round(Number.parseFloat(text) * 1_000) : Number(text);
}

function expectPlaceWalk(place: DbRow, walk: number): void {
  const point = { lat: num(place['lat']), lng: num(place['lng']) };
  expect(walkMinutes(haversineM(PARITY_POSITIONS.me, point)), str(place['name'])).toBe(walk);
}

function expectInvite(fromName: string, note: string, placeName: string, minute: number): void {
  const me = userId(ORACLE.me.name);
  const invite = one(
    db().sqlite,
    `SELECT mi.* FROM meal_invites mi
       JOIN users u ON u.id = mi.from_user_id
       JOIN profiles p ON p.user_id = u.id
      WHERE mi.to_user_id = ? AND mi.status = 'pending' AND p.display_name = ? AND mi.note = ?`,
    me,
    fromName,
    note,
  );
  const meal = one(db().sqlite, 'SELECT * FROM meals WHERE id = ?', str(invite['meal_id']));
  const place = one(db().sqlite, 'SELECT name FROM places WHERE id = ?', str(meal['place_id']));
  expect(str(place['name']), `${fromName} invite place`).toBe(placeName);
  expect(num(meal['meet_at']), `${fromName} invite time`).toBe(taipeiTimeAt(PARITY_DAY, minute));
}

beforeAll(() => {
  handle = createTestDb();
  seedParity(handle);
});

afterAll(() => {
  handle?.close();
  handle = undefined;
});

describe('parity clock', () => {
  it('freezes at the prototype instant', () => {
    expect(PARITY_NOW_MS).toBe(Date.parse('2026-12-07T12:08:00+08:00'));
    expect(PARITY_DAY).toBe('2026-12-07');
    expect(PARITY_WEEKDAY).toBe(0);
  });
});

describe('parity profiles', () => {
  it('reproduces the seven people from kit.js', () => {
    expect(num(one(db().sqlite, 'SELECT COUNT(*) AS c FROM profiles')['c'])).toBe(7);

    const expected = [ORACLE.me, ...Object.values(ORACLE.people)];
    for (const person of expected) {
      const profile = profileRow(person.name);
      expect(str(profile['species']), `${person.name} species`).toBe(person.sp);
      if (person.title !== undefined) {
        const title = TITLES.find((candidate) => candidate.zh === person.title);
        expect(title, `title ${person.title}`).toBeDefined();
        if (title !== undefined) {
          expect(str(profile['title_key']), `${person.name} title`).toBe(title.key);
        }
      }
    }
  });

  it('has 小晴 as the real user and the other six as mock personas', () => {
    const me = profileRow(ORACLE.me.name);
    expect(str(me['handle'])).toBe(ORACLE.me.handle);
    expect(userIsMock(str(me['user_id']))).toBe(0);

    for (const person of Object.values(ORACLE.people)) {
      const profile = profileRow(person.name);
      expect(userIsMock(str(profile['user_id'])), `${person.name} is_mock`).toBe(1);
      const persona = one(
        db().sqlite,
        'SELECT kind FROM mock_personas WHERE user_id = ?',
        str(profile['user_id']),
      );
      expect(str(persona['kind']), `${person.name} persona kind`).toBe(
        person.anon === true ? 'stranger' : 'friend',
      );
    }
  });
});

describe('parity level, Bites and friendships', () => {
  it('matches the XP and Bites caches against the ledger', () => {
    const meId = userId(ORACLE.me.name);
    const profile = profileRow(ORACLE.me.name);
    const expectedXp = xpToReach(ORACLE.me.lv) + ORACLE.me.xp;

    expect(num(profile['total_xp'])).toBe(expectedXp);
    expect(num(profile['bites_balance'])).toBe(ORACLE.me.bites);

    const sums = all(
      db().sqlite,
      'SELECT currency, SUM(delta) AS total FROM ledger WHERE user_id = ? GROUP BY currency',
      meId,
    );
    const byCurrency = new Map(
      sums.map((row) => [str(row['currency']), num(row['total'])] as const),
    );
    expect(byCurrency.get('bites')).toBe(ORACLE.me.bites);
    expect(byCurrency.get('xp')).toBe(expectedXp);

    const today = num(
      one(
        db().sqlite,
        'SELECT COALESCE(SUM(delta), 0) AS total FROM ledger WHERE user_id = ? AND currency = ? AND day = ?',
        meId,
        'bites',
        PARITY_DAY,
      )['total'],
    );
    expect(today).toBe(ORACLE.me.today);
  });

  it('friends 小晴 with 阿哲, 小美 and Mia through mock friendships', () => {
    const meId = userId(ORACLE.me.name);
    const friends = Object.values(ORACLE.people).filter((person) => person.anon !== true);
    expect(friends).toHaveLength(3);

    for (const friend of friends) {
      const pair = [meId, userId(friend.name)].sort();
      const friendship = one(
        db().sqlite,
        'SELECT source FROM friendships WHERE user_low = ? AND user_high = ?',
        pair[0] ?? '',
        pair[1] ?? '',
      );
      expect(str(friendship['source'])).toBe('mock');
    }
    expect(
      num(
        one(
          db().sqlite,
          'SELECT COUNT(*) AS c FROM friendships WHERE user_low = ? OR user_high = ?',
          meId,
          meId,
        )['c'],
      ),
    ).toBe(3);
  });
});

describe('parity places', () => {
  it('reproduces the seven v5 places with their fields', () => {
    const entries = Object.values(ORACLE.places);
    expect(entries).toHaveLength(7);
    expect(num(one(db().sqlite, 'SELECT COUNT(*) AS c FROM places')['c'])).toBe(7);

    for (const expected of entries) {
      const place = placeRow(expected.name);
      expect(str(place['category']), `${expected.name} category`).toBe(expected.cat);

      const price = /^\$(\d+)[–-](\d+)$/.exec(expected.price);
      expect(price, `${expected.name} price ${expected.price}`).not.toBeNull();
      if (price !== null) {
        expect(num(place['price_min'])).toBe(Number(price[1]));
        expect(num(place['price_max'])).toBe(Number(price[2]));
      }
      expect(num(place['rating']), `${expected.name} rating`).toBeCloseTo(Number(expected.g), 10);
      expect(num(place['rating_count']), `${expected.name} rating count`).toBe(
        parseCount(expected.gn),
      );
      expect(str(place['rating_source'])).toBe('mock');
      if (expected.addr !== undefined) {
        expect(str(place['address'])).toBe(expected.addr);
      } else {
        expect(place['address'] === null || place['address'] === '').toBe(true);
      }
      if (expected.why !== undefined) {
        expect(str(place['why']), `${expected.name} why`).toBe(expected.why);
      }

      const hours = all(
        db().sqlite,
        'SELECT open_min, close_min FROM place_hours WHERE place_id = ? AND weekday = ?',
        str(place['id']),
        PARITY_WEEKDAY,
      );
      const covering = hours.filter(
        (row) => num(row['open_min']) <= NOON_EIGHT && num(row['close_min']) > NOON_EIGHT,
      );
      expect(covering.length, `${expected.name} covers 12:08`).toBeGreaterThanOrEqual(1);
      expect(
        covering.some((row) => num(row['close_min']) === parseHHMM(expected.until)),
        `${expected.name} closes at ${expected.until}`,
      ).toBe(true);

      const stats = one(
        db().sqlite,
        'SELECT visitors_180d, revisit_rate FROM place_stats WHERE place_id = ?',
        str(place['id']),
      );
      expect(num(stats['visitors_180d']), `${expected.name} visitors`).toBe(expected.n);
      expect(Math.round(num(stats['revisit_rate']) * 100), `${expected.name} revisit rate`).toBe(
        expected.re,
      );
      expectPlaceWalk(place, expected.walk);
    }
  });

  it('keeps parity places apart and inside the base bbox', () => {
    const places = all(db().sqlite, 'SELECT name, lat, lng FROM places');
    for (const place of places) {
      const lat = num(place['lat']);
      const lng = num(place['lng']);
      expect(lat, `${str(place['name'])} lat`).toBeGreaterThanOrEqual(24.945);
      expect(lat).toBeLessThanOrEqual(24.97);
      expect(lng, `${str(place['name'])} lng`).toBeGreaterThanOrEqual(121.225);
      expect(lng).toBeLessThanOrEqual(121.255);
    }
    for (let a = 0; a < places.length; a += 1) {
      for (let b = a + 1; b < places.length; b += 1) {
        const first = places[a];
        const second = places[b];
        if (first === undefined || second === undefined) continue;
        expect(
          haversineM(
            { lat: num(first['lat']), lng: num(first['lng']) },
            { lat: num(second['lat']), lng: num(second['lng']) },
          ),
          `${str(first['name'])} vs ${str(second['name'])}`,
        ).toBeGreaterThanOrEqual(20);
      }
    }
  });
});

describe('parity 午餐四人組', () => {
  it('is a swipe meal choosing at 12:10 with four joined members', () => {
    const meal = mealRow('午餐四人組');
    expect(str(meal['mode'])).toBe('swipe');
    expect(str(meal['state'])).toBe('choosing');
    const spot = one(
      db().sqlite,
      'SELECT name FROM town_spots WHERE id = ?',
      str(meal['meet_spot_id']),
    );
    expect(str(spot['name'])).toBe('校門口');
    expect(num(meal['meet_at'])).toBe(taipeiTimeAt(PARITY_DAY, 12 * 60 + 10));

    const members = all(
      db().sqlite,
      `SELECT p.display_name FROM meal_members mm
         JOIN profiles p ON p.user_id = mm.user_id
        WHERE mm.meal_id = ? AND mm.status = 'joined'`,
      str(meal['id']),
    ).map((row) => str(row['display_name']));
    expect(members.sort()).toEqual(['小晴', '小美', 'Mia', '阿哲'].sort());
    expect(members).toHaveLength(4);
  });

  it('has six round-1 candidates and the documented swipes and likes', () => {
    const mealId = str(mealRow('午餐四人組')['id']);
    const candidates = all(
      db().sqlite,
      `SELECT p.id, p.name FROM meal_candidates mc
         JOIN places p ON p.id = mc.place_id
        WHERE mc.meal_id = ? AND mc.deck_round = 1`,
      mealId,
    );
    expect(candidates).toHaveLength(6);
    expect(candidates.map((row) => str(row['name']))).toEqual(
      expect.arrayContaining(['巷口咖哩', '阿嬤便當', '拉麵職人']),
    );

    const finishedNames = ['小晴', '小美', 'Mia'];
    const finishedKeys = new Set(finishedNames.map((name) => `u:${userId(name)}`));
    for (const name of finishedNames) {
      const member = one(
        db().sqlite,
        'SELECT swipe_done_at FROM meal_members WHERE meal_id = ? AND member_key = ?',
        mealId,
        `u:${userId(name)}`,
      );
      expect(typeof member['swipe_done_at'], `${name} finished swiping`).toBe('number');
      expect(
        num(
          one(
            db().sqlite,
            'SELECT COUNT(*) AS c FROM meal_swipes WHERE meal_id = ? AND deck_round = 1 AND member_key = ?',
            mealId,
            `u:${userId(name)}`,
          )['c'],
        ),
        `${name} swipes`,
      ).toBe(6);
    }

    const azheKey = `u:${userId('阿哲')}`;
    expect(
      one(
        db().sqlite,
        'SELECT swipe_done_at FROM meal_members WHERE meal_id = ? AND member_key = ?',
        mealId,
        azheKey,
      )['swipe_done_at'],
    ).toBeNull();
    expect(
      num(
        one(
          db().sqlite,
          'SELECT COUNT(*) AS c FROM meal_swipes WHERE meal_id = ? AND deck_round = 1 AND member_key = ?',
          mealId,
          azheKey,
        )['c'],
      ),
    ).toBe(5);

    const expectedLikers: Record<string, string[]> = {
      巷口咖哩: ['小晴', '小美', 'Mia'],
      阿嬤便當: ['小晴', 'Mia'],
      拉麵職人: ['小美'],
    };
    for (const [name, likers] of Object.entries(expectedLikers)) {
      const rows = all(
        db().sqlite,
        'SELECT member_key FROM meal_swipes WHERE meal_id = ? AND deck_round = 1 AND place_id = ? AND liked = 1',
        mealId,
        placeId(name),
      ).map((row) => str(row['member_key']));
      const finishedLikers = rows.filter((key) => finishedKeys.has(key)).sort();
      expect(finishedLikers).toEqual(likers.map((liker) => `u:${userId(liker)}`).sort());
    }

    const named = new Set(Object.keys(expectedLikers));
    for (const candidate of candidates) {
      const name = str(candidate['name']);
      if (named.has(name)) continue;
      const likedByFinished = all(
        db().sqlite,
        'SELECT member_key FROM meal_swipes WHERE meal_id = ? AND deck_round = 1 AND place_id = ? AND liked = 1',
        mealId,
        str(candidate['id']),
      ).filter((row) => finishedKeys.has(str(row['member_key'])));
      expect(likedByFinished, `${name} has no likes from finished members`).toEqual([]);
    }
  });

  it('has the 小美 then 小晴 chat lines', () => {
    const mealId = str(mealRow('午餐四人組')['id']);
    const texts = messagesIn(conversationForMeal(mealId)).filter(
      (row) => str(row['kind']) === 'text',
    );
    expect(texts.map((row) => str(row['body']))).toEqual(['我想吃咖哩', '先滑一輪，人到了再決定']);
    const [first, second] = texts;
    if (first === undefined || second === undefined) throw new Error('missing chat lines');
    expect(senderName(first)).toBe('小美');
    expect(senderName(second)).toBe('小晴');
  });
});

describe('parity 一起吃 拉麵職人', () => {
  it('is decided at 12:30 with five joined members and 阿哲 arrived', () => {
    const meal = mealRow('一起吃 拉麵職人');
    expect(str(meal['state'])).toBe('decided');
    const place = one(db().sqlite, 'SELECT name FROM places WHERE id = ?', str(meal['place_id']));
    expect(str(place['name'])).toBe('拉麵職人');
    expect(num(meal['meet_at'])).toBe(taipeiTimeAt(PARITY_DAY, 12 * 60 + 30));

    const members = all(
      db().sqlite,
      `SELECT p.display_name, mm.arrived_at FROM meal_members mm
         JOIN profiles p ON p.user_id = mm.user_id
        WHERE mm.meal_id = ? AND mm.status = 'joined'`,
      str(meal['id']),
    );
    expect(members).toHaveLength(5);
    const names = members.map((row) => str(row['display_name']));
    expect(names).toEqual(expect.arrayContaining(['小晴', '小美', '阿哲', 'Mia']));
    const azhe = members.find((row) => str(row['display_name']) === '阿哲');
    expect(azhe, '阿哲 is a joined member').toBeDefined();
    if (azhe !== undefined) {
      expect(typeof azhe['arrived_at'], '阿哲 arrived').toBe('number');
    }
  });

  it('has the documented chat messages in order', () => {
    const mealId = str(mealRow('一起吃 拉麵職人')['id']);
    const rows = messagesIn(conversationForMeal(mealId));
    expect(rows).toHaveLength(5);
    const [first, second, system, fourth, fifth] = rows;
    if (
      first === undefined ||
      second === undefined ||
      system === undefined ||
      fourth === undefined ||
      fifth === undefined
    ) {
      throw new Error('missing meal chat messages');
    }

    expect(str(first['kind'])).toBe('text');
    expect(senderName(first)).toBe('阿哲');
    expect(str(first['body'])).toBe('我先去佔位子，12:20 到');

    expect(str(second['kind'])).toBe('text');
    expect(senderName(second)).toBe('小晴');
    expect(str(second['body'])).toBe('好，我 12:25 左右到');

    expect(str(system['kind'])).toBe('system');
    expect(str(system['body'])).toContain('阿哲 到了');

    expect(str(fourth['kind'])).toBe('text');
    expect(senderName(fourth)).toBe('小美');
    expect(str(fourth['body'])).toBe('幫我點一碗豚骨');

    expect(str(fifth['kind'])).toBe('text');
    expect(senderName(fifth)).toBe('Mia');
    expect(str(fifth['body'])).toBe('我在路上，五分鐘');
  });
});

describe('parity DM', () => {
  it('holds the 小美 DM with the screen lines in order', () => {
    const meId = userId(ORACLE.me.name);
    const meiId = userId('小美');
    const [low, high] = [meId, meiId].sort();
    const conversation = one(
      db().sqlite,
      'SELECT id FROM conversations WHERE kind = ? AND dm_key = ?',
      'dm',
      `${low ?? ''}|${high ?? ''}`,
    );
    const conversationId = str(conversation['id']);

    const members = all(
      db().sqlite,
      'SELECT member_key FROM conversation_members WHERE conversation_id = ?',
      conversationId,
    ).map((row) => str(row['member_key']));
    expect(new Set(members)).toEqual(new Set([`u:${meId}`, `u:${meiId}`]));

    // Copy of the lines in design/v5-prototype/js/s-people.js line 110.
    const texts = messagesIn(conversationId).filter((row) => str(row['kind']) === 'text');
    expect(texts.map((row) => str(row['body']))).toEqual([
      '好啊，拉麵！',
      '12:30 在店門口見',
      '我先去佔位子',
      '我到附近了，慢慢來',
    ]);
    expect(texts.map((row) => senderName(row))).toEqual(['小美', '小晴', '小美', '小美']);
  });
});

describe('parity invites and requests', () => {
  it('has the meals-home invite from 想睡的珍奶 to 小晴', () => {
    // design/v5-prototype/js/s-meals.js line 21.
    expectInvite('想睡的珍奶', '我也想吃拉麵', '拉麵職人', 12 * 60 + 30);
  });

  it('has the other pending invites shown in the friends screen', () => {
    // design/v5-prototype/js/s-people.js line 86.
    expectInvite('害羞的蛋餅', '我也是拉麵控', '拉麵職人', 12 * 60 + 30);
    expectInvite('想睡的珍奶', '剛下課，一起吃個飯？', '夜市豆花', 20 * 60);
  });

  it('has the pending message request from 剛下課的番茄', () => {
    // design/v5-prototype/js/s-people.js line 90.
    const meId = userId(ORACLE.me.name);
    const request = one(
      db().sqlite,
      "SELECT * FROM message_requests WHERE to_user_id = ? AND status = 'pending'",
      meId,
    );
    const sender = one(
      db().sqlite,
      'SELECT display_name FROM profiles WHERE user_id = ?',
      str(request['from_user_id']),
    );
    expect(str(sender['display_name'])).toBe('剛下課的番茄');
    expect(str(request['body'])).toBe('嗨！我也想吃拉麵，13:00 前一起嗎？');
  });
});

describe('parity integrity and determinism', () => {
  it('has no foreign key violations and flags mock rows', () => {
    expect(all(db().sqlite, 'PRAGMA foreign_key_check')).toEqual([]);

    const mockPersonas = num(
      one(db().sqlite, 'SELECT COUNT(*) AS c FROM users WHERE is_mock = 1')['c'],
    );
    expect(mockPersonas).toBe(6);

    expect(
      num(
        one(
          db().sqlite,
          `SELECT COUNT(*) AS c FROM visits v
             JOIN users u ON u.id = v.user_id
            WHERE u.is_mock = 1 AND v.is_mock = 0`,
        )['c'],
      ),
    ).toBe(0);
    expect(
      num(
        one(
          db().sqlite,
          `SELECT COUNT(*) AS c FROM meals m
            WHERE m.is_mock = 0
              AND (EXISTS (
                    SELECT 1 FROM users u
                     WHERE u.id = m.host_user_id AND u.is_mock = 1
                  )
                OR EXISTS (
                    SELECT 1 FROM meal_members mm
                      JOIN users u ON u.id = mm.user_id
                     WHERE mm.meal_id = m.id AND u.is_mock = 1
                  ))`,
        )['c'],
      ),
    ).toBe(0);
    expect(num(one(db().sqlite, 'SELECT COUNT(*) AS c FROM places WHERE is_mock = 0')['c'])).toBe(
      0,
    );
  });

  it('seeds identical rows in every table from two fresh databases', () => {
    const first = createTestDb();
    const second = createTestDb();
    try {
      seedParity(first);
      seedParity(second);
      const tables = parseSpecTables().map((table) => table.name);
      const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

      for (const table of tables) {
        const pk = primaryKey(first.sqlite, table);
        const order = pk.length > 0 ? ` ORDER BY ${pk.map(quote).join(', ')}` : '';
        const firstRows = all(first.sqlite, `SELECT * FROM ${quote(table)}${order}`);
        const secondRows = all(second.sqlite, `SELECT * FROM ${quote(table)}${order}`);
        if (pk.length === 0) {
          firstRows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
          secondRows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        }
        expect(firstRows, `${table} differs`).toEqual(secondRows);
      }
    } finally {
      first.close();
      second.close();
    }
  });
});
