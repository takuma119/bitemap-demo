import {
  ACC_SLOT_UNLOCK_LEVEL,
  ITEM_CATALOG,
  WARDROBE_ERRORS,
  levelForXp,
  type WardrobeBuyOutput,
  type WardrobeCatalogItem,
  type WardrobeCatalogOutput,
  type WardrobeEquipInput,
  type WardrobeEquipped,
  type WardrobeError,
  type WardrobeUnlock,
} from '@bitemap/shared';
import { and, eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { profiles, userItems } from '../db/schema';
import { InsufficientBitesError, spendInTx } from '../rewards/ledger';
import { readUnlockProgress } from './unlocks';

const ITEM_BY_ID = new Map(ITEM_CATALOG.map((item) => [item.id, item]));

export class WardrobeServiceError extends Error {
  readonly code: WardrobeError;

  constructor(code: WardrobeError) {
    super(code);
    this.name = 'WardrobeServiceError';
    this.code = code;
  }
}

export function wardrobeCatalog(h: DbHandle, userId: string, now: number): WardrobeCatalogOutput {
  void now;
  const profile = h.db
    .select({
      bitesBalance: profiles.bitesBalance,
      totalXp: profiles.totalXp,
      species: profiles.species,
      colour: profiles.colour,
      hat: profiles.hat,
      acc: profiles.acc,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .all()[0];

  if (!profile) {
    throw new WardrobeServiceError(WARDROBE_ERRORS.notFound);
  }

  const ownedRows = h.db
    .select({ itemId: userItems.itemId })
    .from(userItems)
    .where(eq(userItems.userId, userId))
    .all();
  const ownedSet = new Set(ownedRows.map((r) => r.itemId));

  const progress = readUnlockProgress(h.db, userId, profile.totalXp);
  const level = progress.level;
  const accSlotUnlocked = level >= ACC_SLOT_UNLOCK_LEVEL;

  const items: WardrobeCatalogItem[] = ITEM_CATALOG.map((item) => {
    const owned = ownedSet.has(item.id);
    const equipped =
      (item.kind === 'species' && profile.species === item.key) ||
      (item.kind === 'colour' && profile.colour === item.key) ||
      (item.kind === 'hat' && profile.hat === item.key) ||
      (item.kind === 'acc' && profile.acc === item.key);
    const buyable = !owned && item.price !== null && (item.kind !== 'acc' || accSlotUnlocked);
    const affordable = buyable && item.price !== null && profile.bitesBalance >= item.price;

    let unlock: WardrobeUnlock | null = null;
    if (item.unlock !== null) {
      switch (item.unlock.kind) {
        case 'cuisine_stamps':
          unlock = {
            kind: 'cuisine_stamps',
            have: progress.cuisineStamps.get(item.unlock.cuisine) ?? 0,
            need: item.unlock.count,
          };
          break;
        case 'meals_done':
          unlock = {
            kind: 'meals_done',
            have: progress.mealsDone,
            need: item.unlock.count,
          };
          break;
        case 'level':
          unlock = {
            kind: 'level',
            have: level,
            need: item.unlock.level,
          };
          break;
      }
    }

    return {
      id: item.id,
      kind: item.kind,
      key: item.key,
      zh: item.zh,
      price: item.price,
      owned,
      equipped,
      buyable,
      affordable,
      unlock,
    };
  });

  return {
    balance: profile.bitesBalance,
    level,
    accSlotUnlocked,
    equipped: {
      species: profile.species,
      colour: profile.colour,
      hat: profile.hat,
      acc: profile.acc,
    },
    items,
  };
}

export function buyItem(
  h: DbHandle,
  userId: string,
  itemId: string,
  now: number,
): WardrobeBuyOutput {
  const item = ITEM_BY_ID.get(itemId);
  if (!item) {
    throw new WardrobeServiceError(WARDROBE_ERRORS.notFound);
  }
  if (item.price === null) {
    throw new WardrobeServiceError(WARDROBE_ERRORS.unlockOnly);
  }

  const price = item.price;
  const nowTrunc = Math.trunc(now);

  return h.db.transaction(
    (tx) => {
      const existing = tx
        .select({ itemId: userItems.itemId })
        .from(userItems)
        .where(and(eq(userItems.userId, userId), eq(userItems.itemId, item.id)))
        .all()[0];
      if (existing) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.owned);
      }

      const profile = tx
        .select({ totalXp: profiles.totalXp })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .all()[0];
      if (!profile) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.notFound);
      }

      const level = levelForXp(profile.totalXp).level;
      if (item.kind === 'acc' && level < ACC_SLOT_UNLOCK_LEVEL) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.accSlotLocked);
      }

      let balance: number;
      try {
        ({ balance } = spendInTx(tx, {
          userId,
          amount: price,
          reason: 'purchase',
          refType: 'item',
          refId: item.id,
          now: nowTrunc,
        }));
      } catch (err) {
        if (err instanceof InsufficientBitesError) {
          throw new WardrobeServiceError(WARDROBE_ERRORS.insufficient);
        }
        throw err;
      }

      tx.insert(userItems)
        .values({
          userId,
          itemId: item.id,
          source: 'purchase',
          acquiredAt: nowTrunc,
          createdAt: nowTrunc,
        })
        .run();

      return { itemId: item.id, balance };
    },
    { behavior: 'immediate' },
  );
}

export function equipItems(
  h: DbHandle,
  userId: string,
  input: WardrobeEquipInput,
): WardrobeEquipped {
  return h.db.transaction(
    (tx) => {
      const profile = tx
        .select({
          totalXp: profiles.totalXp,
          species: profiles.species,
          colour: profiles.colour,
          hat: profiles.hat,
          acc: profiles.acc,
        })
        .from(profiles)
        .where(eq(profiles.userId, userId))
        .all()[0];

      if (!profile) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.notFound);
      }

      const ownedRows = tx
        .select({ itemId: userItems.itemId })
        .from(userItems)
        .where(eq(userItems.userId, userId))
        .all();
      const ownedSet = new Set(ownedRows.map((r) => r.itemId));

      if (input.species !== undefined && !ownedSet.has(`species:${input.species}`)) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.notOwned);
      }
      if (input.colour !== undefined && !ownedSet.has(`colour:${input.colour}`)) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.notOwned);
      }
      if (input.hat !== undefined && input.hat !== null && !ownedSet.has(`hat:${input.hat}`)) {
        throw new WardrobeServiceError(WARDROBE_ERRORS.notOwned);
      }
      if (input.acc !== undefined && input.acc !== null) {
        if (!ownedSet.has(`acc:${input.acc}`)) {
          throw new WardrobeServiceError(WARDROBE_ERRORS.notOwned);
        }
        const level = levelForXp(profile.totalXp).level;
        if (level < ACC_SLOT_UNLOCK_LEVEL) {
          throw new WardrobeServiceError(WARDROBE_ERRORS.accSlotLocked);
        }
      }

      const next: WardrobeEquipped = {
        species: input.species !== undefined ? input.species : profile.species,
        colour: input.colour !== undefined ? input.colour : profile.colour,
        hat: input.hat !== undefined ? input.hat : profile.hat,
        acc: input.acc !== undefined ? input.acc : profile.acc,
      };

      tx.update(profiles)
        .set({
          species: next.species,
          colour: next.colour,
          hat: next.hat,
          acc: next.acc,
        })
        .where(eq(profiles.userId, userId))
        .run();

      return next;
    },
    { behavior: 'immediate' },
  );
}
