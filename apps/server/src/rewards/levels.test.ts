import {
  DAILY_CAP_BITES,
  DWELL_MS,
  FIRST_VISIT_BITES,
  FIRST_VISIT_XP,
  LANTERN_UNLOCK_LEVEL,
  LEVEL_UP_BITES,
  STAMP_BITES,
  STAMP_XP,
  levelForXp,
  xpToNext,
} from '@bitemap/shared';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { items, profiles, userItems } from '../db/schema';
import {
  BASE_NOW,
  createRewardsRig,
  createRewardsUser,
  readCaches,
  readLedgerRows,
} from './rewards-rig.fixture';
import { earnInTx } from './ledger';
import { settleRewardsInTx } from './levels';
import {
  BASE_NOW as VISITS_BASE_NOW,
  ORIGIN,
  at,
  createVisitsRig,
  type VisitsRig,
} from '../visits/visits-rig.fixture';

const rig = createRewardsRig();
const visitsRigs: VisitsRig[] = [];

afterAll(() => {
  rig.closeAll();
});

afterEach(() => {
  for (const r of visitsRigs) r.close();
  visitsRigs.length = 0;
});

function xpForLevelStart(targetLevel: number): number {
  let sum = 0;
  for (let l = 1; l < targetLevel; l += 1) {
    sum += xpToNext(l);
  }
  return sum;
}

describe('settleRewardsInTx (§12.5)', () => {
  it('credits +100 Bites once for level:2 when crossing 500 XP, even when daily cap is full', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    h.db
      .insert(items)
      .values({
        id: 'acc:lantern',
        kind: 'acc',
        key: 'lantern',
        nameZh: '夜市燈籠',
        priceBites: null,
        unlockKind: 'level',
        unlockParam: { level: LANTERN_UNLOCK_LEVEL },
        sort: 1,
        createdAt: BASE_NOW,
      })
      .run();

    // Fill the daily Bites cap first (3 × chengju = 180 >= 100 cap).
    h.db.transaction(
      (tx) => {
        for (let i = 0; i < 3; i += 1) {
          earnInTx(tx, {
            userId,
            reason: 'chengju',
            refType: 'meal',
            refId: `cap-${i}`,
            now: BASE_NOW,
          });
        }
        // Set totalXp to 470 + 30 = 500 (crossing L1 -> L2).
        tx.update(profiles).set({ totalXp: 500 }).where(eq(profiles.userId, userId)).run();
      },
      { behavior: 'immediate' },
    );

    const beforeBalance = readCaches(h, userId).bitesBalance;
    expect(beforeBalance).toBe(DAILY_CAP_BITES);

    const settled = h.db.transaction((tx) => settleRewardsInTx(tx, userId, 30, BASE_NOW), {
      behavior: 'immediate',
    });

    expect(settled.levelUp).toEqual({ level: 2, rewards: [] });
    expect(settled.levelUpBites).toBe(LEVEL_UP_BITES);
    expect(readCaches(h, userId).bitesBalance).toBe(DAILY_CAP_BITES + LEVEL_UP_BITES);

    const levelRows = readLedgerRows(h, userId).filter((r) => r.reason === 'levelup');
    expect(levelRows).toHaveLength(1);
    expect(levelRows[0]).toMatchObject({
      currency: 'bites',
      delta: LEVEL_UP_BITES,
      ref_type: 'level',
      ref_id: 'level:2',
      capped: 0,
    });

    // Repeat call is idempotent (no new rows, 0 bites).
    const repeat = h.db.transaction((tx) => settleRewardsInTx(tx, userId, 30, BASE_NOW), {
      behavior: 'immediate',
    });
    expect(repeat.levelUpBites).toBe(0);
    expect(readLedgerRows(h, userId).filter((r) => r.reason === 'levelup')).toHaveLength(1);
  });

  it('credits every crossed level in one transaction (0 -> 1,100 XP -> L2 and L3)', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    h.db
      .insert(items)
      .values({
        id: 'acc:lantern',
        kind: 'acc',
        key: 'lantern',
        nameZh: '夜市燈籠',
        priceBites: null,
        unlockKind: 'level',
        unlockParam: { level: LANTERN_UNLOCK_LEVEL },
        sort: 1,
        createdAt: BASE_NOW,
      })
      .run();

    const expectedLevel = levelForXp(1100).level;
    expect(expectedLevel).toBe(3);

    const settled = h.db.transaction(
      (tx) => {
        tx.update(profiles).set({ totalXp: 1100 }).where(eq(profiles.userId, userId)).run();
        return settleRewardsInTx(tx, userId, 1100, BASE_NOW);
      },
      { behavior: 'immediate' },
    );

    expect(settled.levelUp).toEqual({ level: expectedLevel, rewards: [] });
    expect(settled.levelUpBites).toBe(LEVEL_UP_BITES * (expectedLevel - 1));

    const refIds = readLedgerRows(h, userId)
      .filter((r) => r.reason === 'levelup')
      .map((r) => r.ref_id)
      .sort();
    expect(refIds).toEqual(['level:2', 'level:3']);
  });

  it('returns levelUp: null when no level is crossed, including seeded high-XP users', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    h.db
      .insert(items)
      .values({
        id: 'acc:lantern',
        kind: 'acc',
        key: 'lantern',
        nameZh: '夜市燈籠',
        priceBites: null,
        unlockKind: 'level',
        unlockParam: { level: LANTERN_UNLOCK_LEVEL },
        sort: 1,
        createdAt: BASE_NOW,
      })
      .run();

    // Seeded at 6,000 XP with no levelup rows; gaining 10 XP without crossing a level.
    const startXp = 6000;
    expect(levelForXp(startXp).level).toBe(levelForXp(startXp + 10).level);

    const settled = h.db.transaction(
      (tx) => {
        tx.update(profiles)
          .set({ totalXp: startXp + 10 })
          .where(eq(profiles.userId, userId))
          .run();
        return settleRewardsInTx(tx, userId, 10, BASE_NOW);
      },
      { behavior: 'immediate' },
    );

    expect(settled.levelUp).toBeNull();
    expect(settled.levelUpBites).toBe(0);
    expect(readLedgerRows(h, userId).filter((r) => r.reason === 'levelup')).toHaveLength(0);
  });

  it('grants acc:lantern when crossing into LANTERN_UNLOCK_LEVEL', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    h.db
      .insert(items)
      .values({
        id: 'acc:lantern',
        kind: 'acc',
        key: 'lantern',
        nameZh: '夜市燈籠',
        priceBites: null,
        unlockKind: 'level',
        unlockParam: { level: LANTERN_UNLOCK_LEVEL },
        sort: 1,
        createdAt: BASE_NOW,
      })
      .run();

    const targetXp = xpForLevelStart(LANTERN_UNLOCK_LEVEL);
    expect(levelForXp(targetXp - 10).level).toBe(LANTERN_UNLOCK_LEVEL - 1);
    expect(levelForXp(targetXp).level).toBe(LANTERN_UNLOCK_LEVEL);

    const settled = h.db.transaction(
      (tx) => {
        tx.update(profiles).set({ totalXp: targetXp }).where(eq(profiles.userId, userId)).run();
        return settleRewardsInTx(tx, userId, 10, BASE_NOW);
      },
      { behavior: 'immediate' },
    );

    expect(settled.levelUp).toEqual({
      level: LANTERN_UNLOCK_LEVEL,
      rewards: ['acc:lantern'],
    });
    expect(settled.items).toContain('acc:lantern');

    const owned = h.db
      .select({ itemId: userItems.itemId })
      .from(userItems)
      .where(eq(userItems.userId, userId))
      .all()
      .map((r) => r.itemId);
    expect(owned).toContain('acc:lantern');
  });
});

describe('visits integration: level-up rewards event', () => {
  it('publishes ONE rewards event with levelUp and bites = stamp + first_visit + 100', () => {
    const vRig = createVisitsRig(VISITS_BASE_NOW);
    visitsRigs.push(vRig);

    const userId = vRig.createUser();
    vRig.createPlace({ eastM: 0, northM: 0, category: 'ramen' });

    // Place user 20 XP below Lv.2 (500 XP); a first-visit stamp gives 30 + 20 = 50 XP.
    vRig.h.db.update(profiles).set({ totalXp: 480 }).where(eq(profiles.userId, userId)).run();

    const pos = at(ORIGIN, 0, 0);
    const fix = { lat: pos.lat, lng: pos.lng, accuracy: 10, spoofed: false };
    vRig.service.onFix(userId, fix, null, vRig.clock.now());
    vRig.clock.advance(15_000);
    vRig.service.onFix(userId, fix, null, vRig.clock.now());
    vRig.clock.advance(15_000);
    vRig.service.onFix(userId, fix, null, vRig.clock.now());
    vRig.clock.advance(DWELL_MS);
    vRig.service.onFix(userId, fix, null, vRig.clock.now());

    const rewardEvents = vRig.eventsFor(userId).filter((e) => e.type === 'rewards');
    expect(rewardEvents).toHaveLength(1);
    expect(rewardEvents[0]).toEqual({
      type: 'rewards',
      bites: STAMP_BITES + FIRST_VISIT_BITES + LEVEL_UP_BITES,
      xp: STAMP_XP + FIRST_VISIT_XP,
      items: [],
      levelUp: { level: 2, rewards: [] },
    });
  });
});
