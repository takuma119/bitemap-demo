import { ITEM_CATALOG, levelForXp } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import { profiles } from '../db/schema';
import { grantUnlocksInTx } from '../wardrobe/unlocks';
import { earnInTx, type Tx } from './ledger';

const LEVEL_ITEM_IDS = new Set<string>(
  ITEM_CATALOG.filter((item) => item.unlock?.kind === 'level').map((item) => item.id),
);

export interface SettledRewards {
  levelUp: { level: number; rewards: string[] } | null;
  items: string[];
  levelUpBites: number;
}

/**
 * Call once per credited user, inside the same IMMEDIATE transaction, AFTER that user's
 * `earnInTx` calls. `xpGained` is the XP actually credited to this user in this transaction.
 */
export function settleRewardsInTx(
  tx: Tx,
  userId: string,
  xpGained: number,
  now: number,
): SettledRewards {
  const gained = Math.max(0, Math.trunc(xpGained));
  const profile = tx
    .select({ totalXp: profiles.totalXp })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();

  const totalXp = profile?.totalXp ?? 0;
  const beforeXp = Math.max(0, totalXp - gained);
  const beforeLevel = levelForXp(beforeXp).level;
  const afterLevel = levelForXp(totalXp).level;

  let levelUpBites = 0;
  if (afterLevel > beforeLevel) {
    for (let level = beforeLevel + 1; level <= afterLevel; level += 1) {
      const res = earnInTx(tx, {
        userId,
        reason: 'levelup',
        refType: 'level',
        refId: `level:${level}`,
        now,
      });
      if (!res.duplicate) {
        levelUpBites += res.bites;
      }
    }
  }

  const items = grantUnlocksInTx(tx, userId, now);
  const levelUp =
    afterLevel > beforeLevel
      ? {
          level: afterLevel,
          rewards: items.filter((itemId) => LEVEL_ITEM_IDS.has(itemId)),
        }
      : null;

  return { levelUp, items, levelUpBites };
}
