import {
  ACC_PRICE_HIGH_BITES,
  ACC_SLOT_UNLOCK_LEVEL,
  HAT_PRICE_BITES,
  ITEM_CATALOG,
  WARDROBE_ERRORS,
  destination,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { afterAll, describe, expect, it } from 'vitest';

import { insertRow } from '../../db/test-fixtures';
import { PresenceStore } from '../../presence/store';
import { auditLedgerCaches } from '../../rewards/ledger';
import { createMutableClock } from '../../rewards/rewards-rig.fixture';
import {
  BASE_NOW,
  createWardrobeCaller,
  createWardrobeRig,
  createWardrobeUser,
  grantOwnedItem,
  readLedgerRows,
  readProfile,
  readUserItems,
} from '../../wardrobe/wardrobe-rig.fixture';

/** 校門口, inside the seeded 中原大學 town. */
const GATE = { lat: 24.957228, lng: 121.240428 };

const rig = createWardrobeRig();

afterAll(() => {
  rig.closeAll();
});

describe('wardrobe tRPC router', () => {
  it('rejects anonymous and guest callers with UNAUTHORIZED and validates buy/equip input', async () => {
    const h = rig.makeDb();
    const anon = createWardrobeCaller(h, { userId: null, guest: null });
    const guest = createWardrobeCaller(h, {
      userId: null,
      guest: { guestId: 'guest-1', mealId: 'meal-1' },
    });

    for (const caller of [anon, guest]) {
      await expect(caller.wardrobe.catalog()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
      await expect(caller.wardrobe.buy({ itemId: 'hat:ramen' })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
      await expect(caller.wardrobe.equip({ hat: null })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
    }

    const userId = createWardrobeUser(h);
    const caller = createWardrobeCaller(h, { userId });

    // Input validation on buy (itemId max 40 chars) and equip (invalid enum values)
    await expect(caller.wardrobe.buy({ itemId: 'x'.repeat(41) })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    } satisfies Partial<TRPCError>);
    await expect(caller.wardrobe.equip({ hat: 'not-a-hat' as never })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    } satisfies Partial<TRPCError>);
  });

  it('handles 10 concurrent buys from balance 1400 with exactly 3 successes and 7 insufficient rejections', async () => {
    const startBalance = 1_400;
    expect(3 * HAT_PRICE_BITES <= startBalance && startBalance < 4 * ACC_PRICE_HIGH_BITES).toBe(
      true,
    );

    const h = rig.makeDb();
    const userId = createWardrobeUser(h, {
      level: ACC_SLOT_UNLOCK_LEVEL,
      bites: startBalance,
    });
    const caller = createWardrobeCaller(h, { userId });

    const hats = ITEM_CATALOG.filter((i) => i.kind === 'hat').map((i) => i.id);
    const highAccs = ITEM_CATALOG.filter(
      (i) => i.kind === 'acc' && i.price === ACC_PRICE_HIGH_BITES,
    )
      .slice(0, 4)
      .map((i) => i.id);
    const targets = [...hats, ...highAccs];
    expect(targets).toHaveLength(10);

    const priceOf = new Map(ITEM_CATALOG.map((i) => [i.id, i.price!]));
    const ownedBefore = new Set(readUserItems(h, userId).map((r) => r.item_id));

    const settled = await Promise.allSettled(
      targets.map((itemId) => caller.wardrobe.buy({ itemId })),
    );

    const fulfilledIds: string[] = [];
    const rejectedIds: string[] = [];
    settled.forEach((res, idx) => {
      const itemId = targets[idx]!;
      if (res.status === 'fulfilled') {
        fulfilledIds.push(itemId);
      } else {
        rejectedIds.push(itemId);
        expect(String(res.reason)).toContain(WARDROBE_ERRORS.insufficient);
      }
    });

    expect(fulfilledIds).toHaveLength(3);
    expect(rejectedIds).toHaveLength(7);

    const spent = fulfilledIds.reduce((sum, id) => sum + priceOf.get(id)!, 0);
    const finalBalance = readProfile(h, userId).bites_balance;
    expect(finalBalance).toBe(startBalance - spent);
    expect(finalBalance).toBeGreaterThanOrEqual(0);

    for (const id of rejectedIds) {
      expect(priceOf.get(id)!).toBeGreaterThan(finalBalance);
    }

    const purchaseRows = readLedgerRows(h, userId).filter((r) => r.reason === 'purchase');
    expect(purchaseRows).toHaveLength(3);
    expect(new Set(purchaseRows.map((r) => r.ref_id))).toEqual(new Set(fulfilledIds));

    const newOwned = readUserItems(h, userId)
      .map((r) => r.item_id)
      .filter((id) => !ownedBefore.has(id));
    expect(newOwned).toHaveLength(3);
    expect(new Set(newOwned)).toEqual(new Set(fulfilledIds));

    expect(auditLedgerCaches(h)).toEqual([]);
  });

  it('exposes equipped hat to strangers but never acc, while friends receive acc', async () => {
    const h = rig.makeDb();
    const fixAt = BASE_NOW - 11 * 60_000;
    const clock = createMutableClock(fixAt);
    const presence = new PresenceStore({ clock });

    const userS = createWardrobeUser(h, {
      level: ACC_SLOT_UNLOCK_LEVEL,
      species: 'pig',
      colour: 'orig',
      displayName: '裝備測試員',
    });
    const strangerV = createWardrobeUser(h, { displayName: '路人甲' });
    const friendF = createWardrobeUser(h, { displayName: '好友乙' });

    // S owns hat:ramen and acc:chopsticks, and has both equipped on their profile
    grantOwnedItem(h, userS, 'hat:ramen', 'unlock', fixAt);
    grantOwnedItem(h, userS, 'acc:chopsticks', 'purchase', fixAt);
    h.sqlite
      .prepare("UPDATE profiles SET hat = 'ramen', acc = 'chopsticks' WHERE user_id = ?")
      .run(userS);

    const callerS = createWardrobeCaller(h, { userId: userS, clock, presence });

    // Befriend S and F
    const [low, high] = userS < friendF ? [userS, friendF] : [friendF, userS];
    insertRow(h.sqlite, 'friendships', {
      user_low: low,
      user_high: high,
      source: 'request',
      created_at: fixAt,
    });

    const callerV = createWardrobeCaller(h, { userId: strangerV, clock, presence });
    const callerF = createWardrobeCaller(h, { userId: friendF, clock, presence });

    // Place S, V, F near 校門口 at BASE_NOW - 11 min so ghosts satisfy the §3.2 10–15 min delay
    const ptS = destination(GATE, 80, 90);
    const ptV = GATE;
    const ptF = destination(GATE, 40, 270);
    await callerS.presence.update({ ...ptS, accuracy: 12, at: clock.now() });
    await callerV.presence.update({ ...ptV, accuracy: 12, at: clock.now() });
    await callerF.presence.update({ ...ptF, accuracy: 12, at: clock.now() });

    clock.set(BASE_NOW);

    const bbox = {
      west: GATE.lng - 0.02,
      south: GATE.lat - 0.02,
      east: GATE.lng + 0.02,
      north: GATE.lat + 0.02,
    };

    // Stranger V sees ghosts with NO `acc` key, and exactly one ghost wearing hat === 'ramen' (S)
    const snapV = await callerV.presence.snapshot({ bbox });
    for (const g of snapV.ghosts) {
      expect(Object.keys(g)).not.toContain('acc');
    }
    const ramenGhosts = snapV.ghosts.filter((g) => g.hat === 'ramen');
    expect(ramenGhosts).toHaveLength(1);
    const ghost = ramenGhosts[0]!;

    // people.ghost carries hat and no `acc` key
    const card = await callerV.people.ghost({ ghostId: ghost.ghostId });
    expect(card.hat).toBe('ramen');
    expect(Object.keys(card)).not.toContain('acc');

    // Friend F sees S as a friend pin carrying `acc: 'chopsticks'`
    const snapF = await callerF.presence.snapshot({ bbox });
    const friendPin = snapF.friends.find((f) => f.userId === userS);
    expect(friendPin).toBeDefined();
    expect(friendPin?.hat).toBe('ramen');
    expect(friendPin?.acc).toBe('chopsticks');
  });
});
