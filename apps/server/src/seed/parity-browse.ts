/**
 * Extra parity rows for the WP2.4 browse screens: the friend stamps and active
 * intents that make the map-half social lines and the place card match v5.
 *
 * Called at the end of the `seedParity` transaction. It only ADDS rows; the
 * existing parity rows stay untouched because other screens depend on them.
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
import { intents, places, profiles, visits } from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

/** Independent seed so the added UUIDv7 ids never collide with parity's own. */
const PARITY_BROWSE_SEED = 0x62726f77; // "brow"

function userIdByHandle(tx: DbTransaction, handle: string): string {
  const row = tx
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(eq(profiles.handle, handle))
    .get();
  if (row === undefined) throw new Error(`parity browse needs the profile "${handle}"`);
  return row.userId;
}

function placeIdByName(tx: DbTransaction, name: string): string {
  const row = tx.select({ id: places.id }).from(places).where(eq(places.name, name)).get();
  if (row === undefined) throw new Error(`parity browse needs the place "${name}"`);
  return row.id;
}

/** Adds 阿哲/小美 ramen stamps and the two 便當 intents at `now`. */
export function seedParityBrowse(tx: DbTransaction, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_BROWSE_SEED));
  const minute = 60_000;
  const today = taipeiDay(now);
  const yesterday = taipeiDay(now - DAY_MS);
  const ramen = placeIdByName(tx, '拉麵職人');
  // v5's place card reads 「3 天前確認」. The shared parity seed stamps every
  // place at the parity instant; this WP2.4 row moves only 拉麵職人 back three
  // days, so the map-place card matches without touching any other parity row.
  tx.update(places)
    .set({ hoursCheckedAt: now - 3 * DAY_MS })
    .where(eq(places.id, ramen))
    .run();
  const azhe = userIdByHandle(tx, 'azhe');
  const mei = userIdByHandle(tx, 'xiaomei');
  const boba = userIdByHandle(tx, 'zhennai');
  const egg = userIdByHandle(tx, 'danbing');

  // 阿哲 stamped 12 minutes ago (the map-place line「阿哲 12 分前在這裡蓋章」);
  // 小美 stamped yesterday so friendsVisited = 2.
  const azheStamp = now - 12 * minute;
  const meiArrived = taipeiTimeAt(yesterday, 18 * 60);
  const meiStamp = meiArrived + 5 * minute;
  tx.insert(visits)
    .values([
      {
        id: ids.next(),
        userId: azhe,
        placeId: ramen,
        visitDay: today,
        arrivedAt: azheStamp - 8 * minute,
        pressedAt: azheStamp,
        countedAt: azheStamp,
        status: 'counted' as const,
        method: 'auto' as const,
        mealId: null,
        comment: null,
        commentAt: null,
        commentHidden: false,
        spoofed: false,
        isMock: true,
        createdAt: azheStamp,
      },
      {
        id: ids.next(),
        userId: mei,
        placeId: ramen,
        visitDay: yesterday,
        arrivedAt: meiArrived,
        pressedAt: meiStamp,
        countedAt: meiStamp,
        status: 'counted' as const,
        method: 'auto' as const,
        mealId: null,
        comment: null,
        commentAt: null,
        commentHidden: false,
        spoofed: false,
        isMock: true,
        createdAt: meiStamp,
      },
    ])
    .run();

  // 「附近 2 人想約飯」 on 阿嬤便當: two nearby intents for 便當.
  const untilAt = now + 2 * 60 * minute;
  tx.insert(intents)
    .values([
      {
        id: ids.next(),
        userId: boba,
        foodKey: 'bento' as const,
        untilAt,
        seats: 2,
        audience: 'nearby' as const,
        endedAt: null,
        createdAt: now - 3 * minute,
      },
      {
        id: ids.next(),
        userId: egg,
        foodKey: 'bento' as const,
        untilAt,
        seats: 3,
        audience: 'nearby' as const,
        endedAt: null,
        createdAt: now - 4 * minute,
      },
    ])
    .run();
}
