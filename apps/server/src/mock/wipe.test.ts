/**
 * WP6.2 acceptance tests (test-first) for `planWipe` and `runWipe`
 * (`rules.md` §20.4, §22).
 *
 * Tests are oracle-driven: every expected count, row snapshot and table dump
 * is computed from SQL on the fixture world, never hand-typed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { main } from '../../scripts/mock-wipe';
import { createTestDb, type DbHandle } from '../db';
import { all, num, one, str } from '../db/test-fixtures';
import { NOW, dmConversation, makeDriverApp } from './driver/driver-rig.fixture';
import { planWipe, runWipe } from './wipe';
import {
  buildWipeWorld,
  dumpAllTables,
  listUserTables,
  tableColumns,
  tableCounts,
  type WipeWorld,
} from './wipe.fixture';

function assertDbIntegrity(world: WipeWorld): void {
  const fkErrors = all(world.h.sqlite, 'PRAGMA foreign_key_check');
  expect(fkErrors).toEqual([]);
  const integrity = all(world.h.sqlite, 'PRAGMA integrity_check');
  expect(integrity).toEqual([{ integrity_check: 'ok' }]);
}

function assertPlanMatchesCounts(
  plan: { tables: Record<string, number>; total: number },
  before: Record<string, number>,
  after: Record<string, number>,
): void {
  let sum = 0;
  for (const [table, countBefore] of Object.entries(before)) {
    const countAfter = after[table] ?? 0;
    const drop = countBefore - countAfter;
    const planned = plan.tables[table] ?? 0;
    expect(drop, `drop in table ${table}`).toBe(planned);
    sum += planned;
  }
  expect(plan.total).toBe(sum);
}

describe('WP6.2 mock:wipe — persona wipe ({ places: false })', () => {
  let world: WipeWorld;

  beforeAll(async () => {
    world = await buildWipeWorld();
  }, 120_000);

  afterAll(async () => {
    await world.rig.app.close();
  });

  it('1. dry run (planWipe) changes nothing', () => {
    const before = dumpAllTables(world.h);
    const plan = planWipe(world.h, { places: false });
    const after = dumpAllTables(world.h);

    expect(after).toEqual(before);
    expect(plan.total).toBeGreaterThan(0);
    expect(plan.tables['users']).toBe(world.personaIds.size);
  }, 60_000);

  it('2–7 & 10. runWipe matches plan, removes personas & starter content, preserves real data, is idempotent, and leaves driver inert', async () => {
    const h = world.h;
    const { userA, userB, azhe, xiaomei } = world;

    // Pre-wipe oracle snapshots of real data to preserve.
    const snapUsers = all(
      h.sqlite,
      `SELECT * FROM users WHERE id IN (?, ?) ORDER BY id`,
      userA.userId,
      userB.userId,
    );
    const snapProfiles = all(
      h.sqlite,
      `SELECT * FROM profiles WHERE user_id IN (?, ?) ORDER BY user_id`,
      userA.userId,
      userB.userId,
    );
    const snapSessions = all(
      h.sqlite,
      `SELECT * FROM sessions WHERE user_id IN (?, ?) ORDER BY id`,
      userA.userId,
      userB.userId,
    );
    const snapLedger = all(
      h.sqlite,
      `SELECT * FROM ledger WHERE user_id IN (?, ?) ORDER BY id`,
      userA.userId,
      userB.userId,
    );
    const snapVisits = all(
      h.sqlite,
      `SELECT * FROM visits WHERE id IN (?, ?) ORDER BY id`,
      world.mockVisitId,
      world.userVisitId,
    );
    const snapFavourite = all(
      h.sqlite,
      `SELECT * FROM favorites WHERE user_id = ? AND place_id = ?`,
      userA.userId,
      world.mockPlaceId,
    );
    const snapTagVote = all(
      h.sqlite,
      `SELECT * FROM place_tag_votes WHERE user_id = ? AND place_id = ?`,
      userA.userId,
      world.mockPlaceId,
    );
    const snapUserPlace = all(h.sqlite, `SELECT * FROM places WHERE id = ?`, world.userPlaceId);
    const snapFriendship = all(
      h.sqlite,
      `SELECT * FROM friendships
        WHERE (user_low = ? AND user_high = ?) OR (user_low = ? AND user_high = ?)`,
      userA.userId,
      userB.userId,
      userB.userId,
      userA.userId,
    );
    const snapDmConv = all(
      h.sqlite,
      `SELECT * FROM conversations WHERE id = ?`,
      world.dmConversationId,
    );
    const snapDmMsgs = all(
      h.sqlite,
      `SELECT * FROM messages WHERE conversation_id = ? ORDER BY id`,
      world.dmConversationId,
    );
    const snapRealMeal = all(h.sqlite, `SELECT * FROM meals WHERE id = ?`, world.realMealId);
    const snapRealMealMembersAB = all(
      h.sqlite,
      `SELECT * FROM meal_members WHERE meal_id = ? AND user_id IN (?, ?) ORDER BY user_id`,
      world.realMealId,
      userA.userId,
      userB.userId,
    );
    const snapRealMealMsgsAB = all(
      h.sqlite,
      `SELECT * FROM messages WHERE conversation_id = ? AND sender_key IN (?, ?) ORDER BY id`,
      world.realMealConversationId,
      `u:${userA.userId}`,
      `u:${userB.userId}`,
    );

    // Pre-wipe counts and starter-pack presence checks.
    const placesCountBefore = num(one(h.sqlite, `SELECT COUNT(*) AS c FROM places`)['c']);
    const xiaomeiDmBefore = dmConversation(h, userA.userId, xiaomei.userId);
    expect(xiaomeiDmBefore).not.toBeNull();

    // 2. Plan = actual.
    const countsBefore = tableCounts(h);
    const plan = planWipe(h, { places: false });
    const actual = runWipe(h, { places: false });
    const countsAfter = tableCounts(h);

    expect(actual).toEqual(plan);
    assertPlanMatchesCounts(plan, countsBefore, countsAfter);

    // 3. Personas gone: users WHERE is_mock = 1 is 0; every table with is_mock
    //    except places has 0 is_mock = 1 rows; places count unchanged.
    expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM users WHERE is_mock = 1`)['c'])).toBe(0);
    expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM places`)['c'])).toBe(placesCountBefore);

    const tables = listUserTables(h);
    for (const table of tables) {
      const cols = tableColumns(h, table);
      if (table !== 'places' && cols.some((c) => c.name === 'is_mock')) {
        const remaining = num(
          one(h.sqlite, `SELECT COUNT(*) AS c FROM "${table}" WHERE is_mock = 1`)['c'],
        );
        expect(remaining, `is_mock = 1 rows remaining in ${table}`).toBe(0);
      }

      // Scan every TEXT column of every table for any deleted persona id or 'u:' || id.
      const textCols = cols.filter((c) => c.type.includes('TEXT') || c.type === '');
      if (textCols.length > 0) {
        const selectExpr = textCols.map((c) => `"${c.name}"`).join(', ');
        const tableRows = all(h.sqlite, `SELECT ${selectExpr} FROM "${table}"`);
        for (const r of tableRows) {
          for (const col of textCols) {
            const val = r[col.name];
            if (typeof val !== 'string') continue;
            const bare = val.startsWith('u:') ? val.slice(2) : val;
            expect(
              world.personaIds.has(bare),
              `stale persona id ${bare} found in ${table}.${col.name}`,
            ).toBe(false);
          }
        }
      }
    }

    // 4. Integrity.
    assertDbIntegrity(world);

    // 5. Real data preserved (oracle).
    expect(
      all(
        h.sqlite,
        `SELECT * FROM users WHERE id IN (?, ?) ORDER BY id`,
        userA.userId,
        userB.userId,
      ),
    ).toEqual(snapUsers);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM profiles WHERE user_id IN (?, ?) ORDER BY user_id`,
        userA.userId,
        userB.userId,
      ),
    ).toEqual(snapProfiles);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM sessions WHERE user_id IN (?, ?) ORDER BY id`,
        userA.userId,
        userB.userId,
      ),
    ).toEqual(snapSessions);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM ledger WHERE user_id IN (?, ?) ORDER BY id`,
        userA.userId,
        userB.userId,
      ),
    ).toEqual(snapLedger);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM visits WHERE id IN (?, ?) ORDER BY id`,
        world.mockVisitId,
        world.userVisitId,
      ),
    ).toEqual(snapVisits);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM favorites WHERE user_id = ? AND place_id = ?`,
        userA.userId,
        world.mockPlaceId,
      ),
    ).toEqual(snapFavourite);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM place_tag_votes WHERE user_id = ? AND place_id = ?`,
        userA.userId,
        world.mockPlaceId,
      ),
    ).toEqual(snapTagVote);
    expect(all(h.sqlite, `SELECT * FROM places WHERE id = ?`, world.userPlaceId)).toEqual(
      snapUserPlace,
    );
    expect(
      all(
        h.sqlite,
        `SELECT * FROM friendships
          WHERE (user_low = ? AND user_high = ?) OR (user_low = ? AND user_high = ?)`,
        userA.userId,
        userB.userId,
        userB.userId,
        userA.userId,
      ),
    ).toEqual(snapFriendship);
    expect(
      all(h.sqlite, `SELECT * FROM conversations WHERE id = ?`, world.dmConversationId),
    ).toEqual(snapDmConv);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY id`,
        world.dmConversationId,
      ),
    ).toEqual(snapDmMsgs);
    expect(all(h.sqlite, `SELECT * FROM meals WHERE id = ?`, world.realMealId)).toEqual(
      snapRealMeal,
    );
    expect(
      all(
        h.sqlite,
        `SELECT * FROM meal_members WHERE meal_id = ? AND user_id IN (?, ?) ORDER BY user_id`,
        world.realMealId,
        userA.userId,
        userB.userId,
      ),
    ).toEqual(snapRealMealMembersAB);
    expect(
      all(
        h.sqlite,
        `SELECT * FROM messages WHERE conversation_id = ? AND sender_key IN (?, ?) ORDER BY id`,
        world.realMealConversationId,
        `u:${userA.userId}`,
        `u:${userB.userId}`,
      ),
    ).toEqual(snapRealMealMsgsAB);

    // Real meal keeps A and B as members and loses only 阿哲's member row.
    const remainingMealMembers = all(
      h.sqlite,
      `SELECT user_id FROM meal_members WHERE meal_id = ? ORDER BY user_id`,
      world.realMealId,
    ).map((r) => str(r['user_id']));
    expect(remainingMealMembers).toEqual([userA.userId, userB.userId].sort());
    expect(remainingMealMembers).not.toContain(azhe.userId);

    // 6. Starter content gone.
    expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM meals WHERE is_mock = 1`)['c'])).toBe(0);
    expect(
      num(
        one(
          h.sqlite,
          `SELECT COUNT(*) AS c FROM meal_invites WHERE to_user_id = ? AND meal_id != ?`,
          userA.userId,
          world.realMealId,
        )['c'],
      ),
    ).toBe(0);
    expect(
      num(
        one(
          h.sqlite,
          `SELECT COUNT(*) AS c FROM message_requests WHERE to_user_id = ?`,
          userA.userId,
        )['c'],
      ),
    ).toBe(0);
    expect(dmConversation(h, userA.userId, xiaomei.userId)).toBeNull();
    expect(
      num(one(h.sqlite, `SELECT COUNT(*) AS c FROM friendships WHERE source = 'mock'`)['c']),
    ).toBe(0);

    // 7. Idempotent: second runWipe returns total = 0 and changes nothing.
    const dumpAfterFirst = dumpAllTables(h);
    const second = runWipe(h, { places: false });
    expect(second.total).toBe(0);
    expect(dumpAllTables(h)).toEqual(dumpAfterFirst);

    // 10. Driver after wipe: 60 ticks of 1 s don't throw and insert no rows.
    const postWipeRig = makeDriverApp(h, NOW, { mockWorld: true, mockDriver: 'manual' });
    try {
      const beforeTicks = {
        intents: num(one(h.sqlite, `SELECT COUNT(*) AS c FROM intents`)['c']),
        meals: num(one(h.sqlite, `SELECT COUNT(*) AS c FROM meals`)['c']),
        messages: num(one(h.sqlite, `SELECT COUNT(*) AS c FROM messages`)['c']),
        jobs: num(one(h.sqlite, `SELECT COUNT(*) AS c FROM jobs`)['c']),
      };
      for (let i = 0; i < 60; i += 1) {
        postWipeRig.clock.advance(1_000);
        await postWipeRig.app.mockDriver!.tick();
      }
      expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM intents`)['c'])).toBe(
        beforeTicks.intents,
      );
      expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM meals`)['c'])).toBe(beforeTicks.meals);
      expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM messages`)['c'])).toBe(
        beforeTicks.messages,
      );
      expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM jobs`)['c'])).toBe(beforeTicks.jobs);
    } finally {
      await postWipeRig.app.close();
    }
  }, 120_000);
});

/**
 * CLI flag handling (`--dry-run` prints the plan, missing `--yes` refuses).
 * The oracle counts come from `planWipe` on the very same handle, so a
 * freshly migrated empty DB exercises the same code paths without paying
 * for a second seeded wipe world.
 */
describe('WP6.2 mock:wipe CLI script', () => {
  let h: DbHandle;

  beforeAll(() => {
    h = createTestDb();
  }, 60_000);

  afterAll(() => {
    if (h.sqlite.open) h.close();
  });

  it('prints per-table counts matching planWipe on --dry-run and leaves DB unchanged', () => {
    const before = dumpAllTables(h);
    const expected = planWipe(h, { places: false });
    const lines: string[] = [];

    const code = main(['--dry-run'], { h, out: (line) => lines.push(line) });

    expect(code).toBe(0);
    expect(dumpAllTables(h)).toEqual(before);

    const joined = lines.join('\n');
    expect(joined).toContain('(dry run — nothing deleted)');
    expect(joined).toContain('MOCK_WORLD=off');

    for (const [table, count] of Object.entries(expected.tables)) {
      expect(lines).toContain(`${table}  ${count}`);
    }
    expect(lines).toContain(`total  ${expected.total}`);
  }, 60_000);

  it('refuses to delete without --yes and leaves DB unchanged', () => {
    const before = dumpAllTables(h);
    const lines: string[] = [];

    const code = main([], { h, out: (line) => lines.push(line) });

    expect(code).toBe(1);
    expect(dumpAllTables(h)).toEqual(before);
    expect(lines.join('\n')).toContain('--yes');
  }, 60_000);
});

describe('WP6.2 mock:wipe — transactional rollback & { places: true }', () => {
  it('8. transactional: trigger abort rolls back everything', async () => {
    const world = await buildWipeWorld();
    try {
      const before = dumpAllTables(world.h);
      world.h.sqlite.exec(
        `CREATE TEMP TRIGGER wipe_fail BEFORE DELETE ON messages
         BEGIN SELECT RAISE(ABORT, 'boom'); END;`,
      );
      try {
        expect(() => runWipe(world.h, { places: false })).toThrow(/boom/);
        expect(dumpAllTables(world.h)).toEqual(before);
      } finally {
        world.h.sqlite.exec('DROP TRIGGER IF EXISTS temp.wipe_fail;');
      }
    } finally {
      await world.rig.app.close();
    }
  }, 120_000);

  it('9. { places: true } also deletes mock places and referencing rows, keeping user-created place and its visit', async () => {
    const world = await buildWipeWorld();
    try {
      const h = world.h;
      const snapUserPlace = all(h.sqlite, `SELECT * FROM places WHERE id = ?`, world.userPlaceId);
      const snapUserVisit = all(h.sqlite, `SELECT * FROM visits WHERE id = ?`, world.userVisitId);

      const countsBefore = tableCounts(h);
      const plan = planWipe(h, { places: true });
      const actual = runWipe(h, { places: true });
      const countsAfter = tableCounts(h);

      expect(actual).toEqual(plan);
      assertPlanMatchesCounts(plan, countsBefore, countsAfter);
      assertDbIntegrity(world);

      // Zero mock places remain; A's visit and favourite at the mock place are gone.
      expect(num(one(h.sqlite, `SELECT COUNT(*) AS c FROM places WHERE is_mock = 1`)['c'])).toBe(0);
      expect(all(h.sqlite, `SELECT id FROM visits WHERE id = ?`, world.mockVisitId)).toHaveLength(
        0,
      );
      expect(
        all(
          h.sqlite,
          `SELECT 1 FROM favorites WHERE user_id = ? AND place_id = ?`,
          world.userA.userId,
          world.mockPlaceId,
        ),
      ).toHaveLength(0);

      // User-created place and A's visit there survive intact.
      expect(all(h.sqlite, `SELECT * FROM places WHERE id = ?`, world.userPlaceId)).toEqual(
        snapUserPlace,
      );
      expect(all(h.sqlite, `SELECT * FROM visits WHERE id = ?`, world.userVisitId)).toEqual(
        snapUserVisit,
      );
    } finally {
      await world.rig.app.close();
    }
  }, 120_000);
});
