import type { MockStatus } from '@bitemap/shared';

import type { DbHandle } from '../db';

function countSql(h: DbHandle, sql: string): number {
  const row = h.sqlite.prepare(sql).get() as { c: number } | undefined;
  return Number(row?.c ?? 0);
}

export function mockStatus(
  h: DbHandle,
  opts: { mockWorld: boolean; driverMode: 'off' | 'manual' | 'auto'; driverRunning: boolean },
): MockStatus {
  const mockConvPredicate = `
    (c.kind = 'meal' AND EXISTS (
       SELECT 1 FROM meals m WHERE m.id = c.meal_id AND m.is_mock = 1
     ))
    OR (c.kind = 'dm' AND EXISTS (
       SELECT 1 FROM conversation_members cm
         JOIN users u ON cm.member_key = 'u:' || u.id
        WHERE cm.conversation_id = c.id AND u.is_mock = 1
     ))
  `;

  return {
    mockWorld: opts.mockWorld,
    driver: {
      mode: opts.driverMode,
      running: opts.driverRunning,
    },
    counts: {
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
        mock: countSql(h, `SELECT COUNT(*) AS c FROM conversations c WHERE ${mockConvPredicate}`),
        real: countSql(
          h,
          `SELECT COUNT(*) AS c FROM conversations c WHERE NOT (${mockConvPredicate})`,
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
    },
  };
}
