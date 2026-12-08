/**
 * WP6.2 acceptance tests (test-first) for `mockStatus` (`apps/server/src/mock/status.ts`).
 */
import { mockStatusSchema } from '@bitemap/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbHandle } from '../db';
import { num, one } from '../db/test-fixtures';
import { mockStatus } from './status';
import { runWipe } from './wipe';
import { buildWipeWorld, type WipeWorld } from './wipe.fixture';

function countSql(h: DbHandle, sql: string): number {
  return num(one(h.sqlite, sql)['c']);
}

function oracleCounts(h: DbHandle) {
  return {
    users: {
      mock: countSql(h, `SELECT COUNT(*) AS c FROM users WHERE is_mock = 1`),
      real: countSql(
        h,
        `SELECT COUNT(*) AS c FROM users WHERE is_mock = 0 AND status != 'deleted'`,
      ),
    },
    places: {
      mock: countSql(h, `SELECT COUNT(*) AS c FROM places WHERE is_mock = 1`),
      real: countSql(h, `SELECT COUNT(*) AS c FROM places WHERE is_mock = 0`),
    },
    visits: {
      mock: countSql(h, `SELECT COUNT(*) AS c FROM visits WHERE is_mock = 1`),
      real: countSql(h, `SELECT COUNT(*) AS c FROM visits WHERE is_mock = 0`),
    },
    meals: {
      mock: countSql(h, `SELECT COUNT(*) AS c FROM meals WHERE is_mock = 1`),
      real: countSql(h, `SELECT COUNT(*) AS c FROM meals WHERE is_mock = 0`),
    },
    intents: {
      mock: countSql(
        h,
        `SELECT COUNT(*) AS c FROM intents i
           JOIN users u ON u.id = i.user_id
          WHERE u.is_mock = 1`,
      ),
      real: countSql(
        h,
        `SELECT COUNT(*) AS c FROM intents i
           JOIN users u ON u.id = i.user_id
          WHERE u.is_mock = 0`,
      ),
    },
    conversations: {
      mock: countSql(
        h,
        `SELECT COUNT(*) AS c FROM conversations c
          WHERE (c.kind = 'meal' AND EXISTS (
                   SELECT 1 FROM meals m WHERE m.id = c.meal_id AND m.is_mock = 1
                 ))
             OR (c.kind = 'dm' AND EXISTS (
                   SELECT 1 FROM conversation_members cm
                     JOIN users u ON cm.member_key = 'u:' || u.id
                    WHERE cm.conversation_id = c.id AND u.is_mock = 1
                 ))`,
      ),
      real: countSql(
        h,
        `SELECT COUNT(*) AS c FROM conversations c
          WHERE NOT (
                (c.kind = 'meal' AND EXISTS (
                   SELECT 1 FROM meals m WHERE m.id = c.meal_id AND m.is_mock = 1
                 ))
             OR (c.kind = 'dm' AND EXISTS (
                   SELECT 1 FROM conversation_members cm
                     JOIN users u ON cm.member_key = 'u:' || u.id
                    WHERE cm.conversation_id = c.id AND u.is_mock = 1
                 ))
          )`,
      ),
    },
    messages: {
      mock: countSql(
        h,
        `SELECT COUNT(*) AS c FROM messages msg
          WHERE EXISTS (
            SELECT 1 FROM users u WHERE msg.sender_key = 'u:' || u.id AND u.is_mock = 1
          )`,
      ),
      real: countSql(
        h,
        `SELECT COUNT(*) AS c FROM messages msg
          WHERE NOT EXISTS (
            SELECT 1 FROM users u WHERE msg.sender_key = 'u:' || u.id AND u.is_mock = 1
          )`,
      ),
    },
    friendships: {
      mock: countSql(
        h,
        `SELECT COUNT(*) AS c FROM friendships f
           JOIN users u1 ON u1.id = f.user_low
           JOIN users u2 ON u2.id = f.user_high
          WHERE u1.is_mock = 1 OR u2.is_mock = 1`,
      ),
      real: countSql(
        h,
        `SELECT COUNT(*) AS c FROM friendships f
           JOIN users u1 ON u1.id = f.user_low
           JOIN users u2 ON u2.id = f.user_high
          WHERE u1.is_mock = 0 AND u2.is_mock = 0`,
      ),
    },
  };
}

describe('WP6.2 mockStatus', () => {
  let world: WipeWorld;

  beforeAll(async () => {
    world = await buildWipeWorld();
  }, 120_000);

  afterAll(async () => {
    await world.rig.app.close();
  });

  it('matches SQL oracle counts, echoes options, and parses with mockStatusSchema', () => {
    const out = mockStatus(world.h, {
      mockWorld: true,
      driverMode: 'manual',
      driverRunning: false,
    });

    expect(mockStatusSchema.parse(out)).toEqual(out);
    expect(out.mockWorld).toBe(true);
    expect(out.driver).toEqual({ mode: 'manual', running: false });
    expect(out.counts).toEqual(oracleCounts(world.h));
  }, 60_000);

  it('reflects runWipe: users.mock drops to 0 while places.mock is unchanged', () => {
    const placesMockBefore = countSql(
      world.h,
      `SELECT COUNT(*) AS c FROM places WHERE is_mock = 1`,
    );

    runWipe(world.h, { places: false });

    const out = mockStatus(world.h, {
      mockWorld: false,
      driverMode: 'off',
      driverRunning: false,
    });

    expect(mockStatusSchema.parse(out)).toEqual(out);
    expect(out.mockWorld).toBe(false);
    expect(out.driver).toEqual({ mode: 'off', running: false });
    expect(out.counts.users.mock).toBe(0);
    expect(out.counts.places.mock).toBe(placesMockBefore);
    expect(out.counts).toEqual(oracleCounts(world.h));
  }, 60_000);
});
