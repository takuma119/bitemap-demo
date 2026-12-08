/**
 * Parity rows for the Rank screen (WP5.7): sets descending `stamps_7d >= 3` on
 * the 7 v5 parity places so `rank.places({ filter: 'hot' })` returns v5's 7
 * rows in v5 order (阿嬤便當 91% → 巷口咖哩 73%) without changing `place_stats.score`
 * that `map-half` and `meal-deck` parity depend on.
 */
import { HOT_MIN_STAMPS } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { placeStats, places } from '../db/schema';

type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

const RANK_ORDER: readonly string[] = [
  '阿嬤便當',
  '夜市豆花',
  '拉麵職人',
  '早安蛋餅屋',
  '珍奶研究所',
  '實踐路牛肉麵',
  '巷口咖哩',
];

export function seedParityRank(tx: Tx): void {
  const rows = tx.select({ id: places.id, name: places.name }).from(places).all();
  const byName = new Map(rows.map((r) => [r.name, r.id]));

  for (let i = 0; i < RANK_ORDER.length; i += 1) {
    const name = RANK_ORDER[i];
    if (name === undefined) continue;
    const placeId = byName.get(name);
    if (placeId === undefined) continue;
    tx.update(placeStats)
      .set({
        stamps7d: HOT_MIN_STAMPS + (RANK_ORDER.length - 1 - i),
      })
      .where(eq(placeStats.placeId, placeId))
      .run();
  }
}
