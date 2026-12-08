import {
  ACC_PRICE_LOW_BITES,
  ACC_SLOT_UNLOCK_LEVEL,
  BUN_UNLOCK_MEALS,
  DOUHUA_UNLOCK_DESSERT_PLACES,
  HAT_PRICE_BITES,
  HAT_UNLOCK_STAMPS,
  ITEM_CATALOG,
  LANTERN_UNLOCK_LEVEL,
  WARDROBE_ERRORS,
  addDays,
  fixedClock,
  levelForXp,
  taipeiDay,
} from '@bitemap/shared';
import { afterAll, describe, expect, it } from 'vitest';

import { auditLedgerCaches } from '../rewards/ledger';
import { buyItem, equipItems, wardrobeCatalog } from './service';
import { grantUnlocksInTx, runUnlocks } from './unlocks';
import {
  BASE_NOW,
  CapturingEventHub,
  createDoneMeal,
  createPlace,
  createVisit,
  createWardrobeRig,
  createWardrobeUser,
  grantBites,
  grantOwnedItem,
  grantXp,
  readLedgerRows,
  readProfile,
  readUserItems,
  xpForLevel,
} from './wardrobe-rig.fixture';

const rig = createWardrobeRig();

afterAll(() => {
  rig.closeAll();
});

describe('wardrobe purchases and errors', () => {
  it('rejects unlock-only items with unlock-only and leaves balance and ledger unchanged', () => {
    const h = rig.makeDb();
    const userId = createWardrobeUser(h, { level: ACC_SLOT_UNLOCK_LEVEL, bites: 2_000 });
    const ledgerBefore = readLedgerRows(h, userId);

    for (const itemId of ['species:bun', 'colour:douhua', 'acc:lantern']) {
      expect(() => buyItem(h, userId, itemId, BASE_NOW)).toThrow(WARDROBE_ERRORS.unlockOnly);
    }

    expect(readProfile(h, userId).bites_balance).toBe(2_000);
    expect(readLedgerRows(h, userId)).toEqual(ledgerBefore);
    expect(auditLedgerCaches(h)).toEqual([]);
  });

  it('enforces not-found, owned, acc-slot-locked (level 4 vs 5), insufficient, and duplicate buy', () => {
    const h = rig.makeDb();
    const lv4Xp = xpForLevel(ACC_SLOT_UNLOCK_LEVEL - 1);
    const lv5Xp = xpForLevel(ACC_SLOT_UNLOCK_LEVEL);
    expect(levelForXp(lv4Xp).level).toBe(ACC_SLOT_UNLOCK_LEVEL - 1);
    expect(levelForXp(lv5Xp).level).toBe(ACC_SLOT_UNLOCK_LEVEL);

    const userId = createWardrobeUser(h, {
      xp: lv4Xp,
      bites: ACC_PRICE_LOW_BITES,
      species: 'pig',
      colour: 'orig',
    });

    const snapshot = () => ({
      balance: readProfile(h, userId).bites_balance,
      ledger: readLedgerRows(h, userId),
      items: readUserItems(h, userId),
    });

    const before = snapshot();

    // Unknown id → not-found
    expect(() => buyItem(h, userId, 'hat:does-not-exist', BASE_NOW)).toThrow(
      WARDROBE_ERRORS.notFound,
    );
    expect(snapshot()).toEqual(before);

    // Already owned (onboarding species) → owned
    expect(() => buyItem(h, userId, 'species:pig', BASE_NOW)).toThrow(WARDROBE_ERRORS.owned);
    expect(snapshot()).toEqual(before);

    // Accessory at level 4 → acc-slot-locked
    expect(() => buyItem(h, userId, 'acc:chopsticks', BASE_NOW)).toThrow(
      WARDROBE_ERRORS.accSlotLocked,
    );
    expect(snapshot()).toEqual(before);

    // Insufficient Bites (hat costs HAT_PRICE_BITES > ACC_PRICE_LOW_BITES) → insufficient
    expect(HAT_PRICE_BITES).toBeGreaterThan(ACC_PRICE_LOW_BITES);
    expect(() => buyItem(h, userId, 'hat:ramen', BASE_NOW)).toThrow(WARDROBE_ERRORS.insufficient);
    expect(snapshot()).toEqual(before);

    // Advance to level 5 → buying accessory succeeds
    grantXp(h, userId, lv5Xp - lv4Xp, BASE_NOW);
    const bought = buyItem(h, userId, 'acc:chopsticks', BASE_NOW);
    expect(bought).toEqual({ itemId: 'acc:chopsticks', balance: 0 });

    const purchaseRows = readLedgerRows(h, userId).filter((r) => r.reason === 'purchase');
    expect(purchaseRows).toHaveLength(1);
    expect(purchaseRows[0]).toMatchObject({
      currency: 'bites',
      delta: -ACC_PRICE_LOW_BITES,
      reason: 'purchase',
      ref_type: 'item',
      ref_id: 'acc:chopsticks',
      capped: 0,
      day: taipeiDay(BASE_NOW),
    });
    // No XP row for a purchase.
    const purchaseXpRows = readLedgerRows(h, userId).filter(
      (r) => r.reason === 'purchase' && r.currency === 'xp',
    );
    expect(purchaseXpRows).toHaveLength(0);

    // Buying the same item twice in a row → second owned, still one purchase row
    grantBites(h, userId, ACC_PRICE_LOW_BITES, BASE_NOW);
    expect(() => buyItem(h, userId, 'acc:chopsticks', BASE_NOW)).toThrow(WARDROBE_ERRORS.owned);
    expect(readLedgerRows(h, userId).filter((r) => r.reason === 'purchase')).toHaveLength(1);
    expect(auditLedgerCaches(h)).toEqual([]);
  });

  it('allows buying a hat directly with 0 stamps of that cuisine', () => {
    const h = rig.makeDb();
    const userId = createWardrobeUser(h, { bites: HAT_PRICE_BITES });

    const res = buyItem(h, userId, 'hat:bento', BASE_NOW);
    expect(res).toEqual({ itemId: 'hat:bento', balance: 0 });
    expect(readUserItems(h, userId).some((i) => i.item_id === 'hat:bento')).toBe(true);
    expect(auditLedgerCaches(h)).toEqual([]);
  });
});

describe('wardrobe unlocks', () => {
  it('unlocks hat:ramen only after 3 distinct counted ramen places, emits one rewards event, and is idempotent', () => {
    const h = rig.makeDb();
    const hub = new CapturingEventHub({ clock: fixedClock(BASE_NOW) });
    const userId = createWardrobeUser(h);

    const r1 = createPlace(h, 'ramen');
    const r2 = createPlace(h, 'ramen');
    const r3 = createPlace(h, 'ramen');

    // 2 distinct ramen places → not enough
    createVisit(h, { userId, placeId: r1, status: 'counted', now: BASE_NOW });
    createVisit(h, { userId, placeId: r2, status: 'counted', now: BASE_NOW });
    // Non-counted visits at r3 must not count
    createVisit(h, { userId, placeId: r3, status: 'dwelling', now: BASE_NOW });
    createVisit(h, { userId, placeId: r3, status: 'voided', now: BASE_NOW });

    expect(runUnlocks({ h, hub }, userId, BASE_NOW)).toEqual([]);
    expect(hub.captured).toHaveLength(0);

    // 3rd distinct ramen place (counted) → unlocks hat:ramen
    createVisit(h, { userId, placeId: r3, status: 'counted', now: BASE_NOW });
    const granted = runUnlocks({ h, hub }, userId, BASE_NOW);
    expect(granted).toEqual(['hat:ramen']);

    const itemRow = readUserItems(h, userId).find((r) => r.item_id === 'hat:ramen');
    expect(itemRow?.source).toBe('unlock');

    expect(hub.captured).toHaveLength(1);
    expect(hub.captured[0]).toEqual({
      userId,
      event: {
        type: 'rewards',
        bites: 0,
        xp: 0,
        items: ['hat:ramen'],
      },
    });

    // Running again is a no-op with no event
    hub.clear();
    expect(runUnlocks({ h, hub }, userId, BASE_NOW)).toEqual([]);
    expect(hub.captured).toHaveLength(0);

    // Counted visits at ONE ramen place on 3 different days do NOT unlock hat:ramen
    const samePlaceUser = createWardrobeUser(h);
    const day0 = taipeiDay(BASE_NOW);
    createVisit(h, { userId: samePlaceUser, placeId: r1, status: 'counted', visitDay: day0 });
    createVisit(h, {
      userId: samePlaceUser,
      placeId: r1,
      status: 'counted',
      visitDay: addDays(day0, 1),
    });
    createVisit(h, {
      userId: samePlaceUser,
      placeId: r1,
      status: 'counted',
      visitDay: addDays(day0, 2),
    });
    expect(runUnlocks({ h, hub }, samePlaceUser, BASE_NOW)).toEqual([]);
    expect(readUserItems(h, samePlaceUser).some((r) => r.item_id === 'hat:ramen')).toBe(false);

    // grantUnlocksInTx inside a transaction grants the same ids and is idempotent
    const txUser = createWardrobeUser(h);
    createVisit(h, { userId: txUser, placeId: r1, status: 'counted', now: BASE_NOW });
    createVisit(h, { userId: txUser, placeId: r2, status: 'counted', now: BASE_NOW });
    createVisit(h, { userId: txUser, placeId: r3, status: 'counted', now: BASE_NOW });

    const firstTx = h.db.transaction((tx) => grantUnlocksInTx(tx, txUser, BASE_NOW));
    expect(firstTx).toEqual(['hat:ramen']);
    const secondTx = h.db.transaction((tx) => grantUnlocksInTx(tx, txUser, BASE_NOW));
    expect(secondTx).toEqual([]);
  });

  it('unlocks colour:douhua at 5 dessert places, species:bun at 5 arrived done meals, acc:lantern at level 13, and hat:douhua at 3 dessert places', () => {
    const h = rig.makeDb();
    const hub = new CapturingEventHub({ clock: fixedClock(BASE_NOW) });

    // 1 ramen + 3 distinct dessert places → hat:douhua only
    const dessertUser = createWardrobeUser(h);
    const ramen1 = createPlace(h, 'ramen');
    const desserts = Array.from({ length: DOUHUA_UNLOCK_DESSERT_PLACES }, () =>
      createPlace(h, 'dessert'),
    );
    createVisit(h, { userId: dessertUser, placeId: ramen1, status: 'counted' });
    for (let i = 0; i < HAT_UNLOCK_STAMPS; i += 1) {
      createVisit(h, { userId: dessertUser, placeId: desserts[i]!, status: 'counted' });
    }
    expect(runUnlocks({ h, hub }, dessertUser, BASE_NOW)).toEqual(['hat:douhua']);

    // 4th dessert place → not yet colour:douhua
    createVisit(h, { userId: dessertUser, placeId: desserts[3]!, status: 'counted' });
    expect(runUnlocks({ h, hub }, dessertUser, BASE_NOW)).toEqual([]);

    // 5th dessert place → colour:douhua
    createVisit(h, { userId: dessertUser, placeId: desserts[4]!, status: 'counted' });
    expect(runUnlocks({ h, hub }, dessertUser, BASE_NOW)).toEqual(['colour:douhua']);
    expect(readUserItems(h, dessertUser).find((r) => r.item_id === 'colour:douhua')?.source).toBe(
      'unlock',
    );

    // species:bun — 4 arrived done meals + 1 unarrived done meal → not yet; 5th arrived → bun
    const bunUser = createWardrobeUser(h);
    const partner = createWardrobeUser(h);
    for (let i = 0; i < BUN_UNLOCK_MEALS - 1; i += 1) {
      createDoneMeal(h, {
        hostUserId: bunUser,
        participants: [
          { userId: bunUser, arrived: true },
          { userId: partner, arrived: true },
        ],
      });
    }
    // Done meal where bunUser did NOT arrive must not count
    createDoneMeal(h, {
      hostUserId: partner,
      participants: [
        { userId: partner, arrived: true },
        { userId: bunUser, arrived: false },
      ],
    });
    expect(runUnlocks({ h, hub }, bunUser, BASE_NOW)).toEqual([]);

    // 5th arrived done meal → species:bun
    createDoneMeal(h, {
      hostUserId: bunUser,
      participants: [
        { userId: bunUser, arrived: true },
        { userId: partner, arrived: true },
      ],
    });
    expect(runUnlocks({ h, hub }, bunUser, BASE_NOW)).toEqual(['species:bun']);
    expect(readUserItems(h, bunUser).find((r) => r.item_id === 'species:bun')?.source).toBe(
      'unlock',
    );

    // acc:lantern — level 12 → not yet; level 13 → lantern with source 'reward'
    const lv12Xp = xpForLevel(LANTERN_UNLOCK_LEVEL - 1);
    const lv13Xp = xpForLevel(LANTERN_UNLOCK_LEVEL);
    expect(levelForXp(lv12Xp).level).toBe(LANTERN_UNLOCK_LEVEL - 1);
    expect(levelForXp(lv13Xp).level).toBe(LANTERN_UNLOCK_LEVEL);

    const lanternUser = createWardrobeUser(h, { xp: lv12Xp });
    expect(runUnlocks({ h, hub }, lanternUser, BASE_NOW)).toEqual([]);

    grantXp(h, lanternUser, lv13Xp - lv12Xp, BASE_NOW);
    expect(runUnlocks({ h, hub }, lanternUser, BASE_NOW)).toEqual(['acc:lantern']);
    expect(readUserItems(h, lanternUser).find((r) => r.item_id === 'acc:lantern')?.source).toBe(
      'reward',
    );
  });
});

describe('wardrobe equip', () => {
  it('equips owned items, clears nullable slots, rejects unowned and locked acc slot, and supports partial updates', () => {
    const h = rig.makeDb();
    const userId = createWardrobeUser(h, {
      level: ACC_SLOT_UNLOCK_LEVEL,
      species: 'pig',
      colour: 'orig',
    });
    grantOwnedItem(h, userId, 'species:taro', 'purchase');
    grantOwnedItem(h, userId, 'colour:matcha', 'purchase');
    grantOwnedItem(h, userId, 'hat:ramen', 'unlock');
    grantOwnedItem(h, userId, 'acc:chopsticks', 'purchase');

    const full = equipItems(h, userId, {
      species: 'taro',
      colour: 'matcha',
      hat: 'ramen',
      acc: 'chopsticks',
    });
    expect(full).toEqual({
      species: 'taro',
      colour: 'matcha',
      hat: 'ramen',
      acc: 'chopsticks',
    });

    // Partial update changes only given fields
    const clearedHat = equipItems(h, userId, { hat: null });
    expect(clearedHat).toEqual({
      species: 'taro',
      colour: 'matcha',
      hat: null,
      acc: 'chopsticks',
    });

    const clearedAcc = equipItems(h, userId, { acc: null });
    expect(clearedAcc).toEqual({
      species: 'taro',
      colour: 'matcha',
      hat: null,
      acc: null,
    });

    // Unowned item → not-owned and nothing changes
    expect(() => equipItems(h, userId, { hat: 'bento' })).toThrow(WARDROBE_ERRORS.notOwned);
    const prof = readProfile(h, userId);
    expect({
      species: prof.species,
      colour: prof.colour,
      hat: prof.hat,
      acc: prof.acc,
    }).toEqual({
      species: 'taro',
      colour: 'matcha',
      hat: null,
      acc: null,
    });

    // Owned accessory while level < 5 → acc-slot-locked
    const lowLvUser = createWardrobeUser(h, { level: ACC_SLOT_UNLOCK_LEVEL - 1 });
    grantOwnedItem(h, lowLvUser, 'acc:chopsticks', 'reward');
    expect(() => equipItems(h, lowLvUser, { acc: 'chopsticks' })).toThrow(
      WARDROBE_ERRORS.accSlotLocked,
    );
    expect(readProfile(h, lowLvUser).acc).toBeNull();
  });
});

describe('wardrobe catalog', () => {
  it('returns all 29 items in ITEM_CATALOG order with accurate owned, equipped, buyable, affordable, and unlock progress', () => {
    const h = rig.makeDb();
    const balance = 350;
    const lv4User = createWardrobeUser(h, {
      level: ACC_SLOT_UNLOCK_LEVEL - 1,
      bites: balance,
      species: 'pig',
      colour: 'orig',
    });
    const partner = createWardrobeUser(h);

    // 2 distinct ramen places
    createVisit(h, { userId: lv4User, placeId: createPlace(h, 'ramen'), status: 'counted' });
    createVisit(h, { userId: lv4User, placeId: createPlace(h, 'ramen'), status: 'counted' });
    // 2 arrived done meals
    for (let i = 0; i < 2; i += 1) {
      createDoneMeal(h, {
        hostUserId: lv4User,
        participants: [
          { userId: lv4User, arrived: true },
          { userId: partner, arrived: true },
        ],
      });
    }

    const cat = wardrobeCatalog(h, lv4User, BASE_NOW);
    expect(cat.balance).toBe(balance);
    expect(cat.level).toBe(ACC_SLOT_UNLOCK_LEVEL - 1);
    expect(cat.accSlotUnlocked).toBe(false);
    expect(cat.equipped).toEqual({ species: 'pig', colour: 'orig', hat: null, acc: null });
    expect(cat.items).toHaveLength(ITEM_CATALOG.length);
    expect(cat.items.map((i) => i.id)).toEqual(ITEM_CATALOG.map((i) => i.id));

    const byId = new Map(cat.items.map((i) => [i.id, i]));

    // Onboarding items are owned + equipped + not buyable
    expect(byId.get('species:pig')).toMatchObject({
      owned: true,
      equipped: true,
      buyable: false,
      affordable: false,
    });

    // Unlock-only items are not buyable
    expect(byId.get('species:bun')).toMatchObject({
      owned: false,
      buyable: false,
      affordable: false,
      unlock: { kind: 'meals_done', have: 2, need: BUN_UNLOCK_MEALS },
    });
    expect(byId.get('acc:lantern')).toMatchObject({
      owned: false,
      buyable: false,
      affordable: false,
      unlock: { kind: 'level', have: ACC_SLOT_UNLOCK_LEVEL - 1, need: LANTERN_UNLOCK_LEVEL },
    });

    // Accessories below level 5 are not buyable even if balance >= price
    expect(byId.get('acc:chopsticks')).toMatchObject({
      owned: false,
      buyable: false,
      affordable: false,
    });

    // Unowned colour priced 300 <= 350 is buyable & affordable
    expect(byId.get('colour:matcha')).toMatchObject({
      owned: false,
      buyable: true,
      affordable: true,
    });

    // Hat with 2 ramen stamps: buyable (price 450), not affordable (balance 350 < 450), unlock progress 2/3
    expect(byId.get('hat:ramen')).toMatchObject({
      owned: false,
      buyable: true,
      affordable: false,
      unlock: { kind: 'cuisine_stamps', have: 2, need: HAT_UNLOCK_STAMPS },
    });
  });
});
