import { z } from 'zod';

import { acc, colour, hat, species } from './schemas';

export const wardrobeItemKindSchema = z.enum(['species', 'colour', 'hat', 'acc']);
export type WardrobeItemKind = z.infer<typeof wardrobeItemKindSchema>;

export const wardrobeUnlockKindSchema = z.enum(['cuisine_stamps', 'meals_done', 'level']);
export type WardrobeUnlockKind = z.infer<typeof wardrobeUnlockKindSchema>;

export const wardrobeUnlockSchema = z.object({
  kind: wardrobeUnlockKindSchema,
  have: z.number().int(),
  need: z.number().int(),
});
export type WardrobeUnlock = z.infer<typeof wardrobeUnlockSchema>;

export const wardrobeItemSchema = z.object({
  id: z.string(),
  kind: wardrobeItemKindSchema,
  key: z.string(),
  zh: z.string(),
  price: z.number().int().nullable(),
  owned: z.boolean(),
  equipped: z.boolean(),
  buyable: z.boolean(),
  affordable: z.boolean(),
  unlock: wardrobeUnlockSchema.nullable(),
});
export type WardrobeCatalogItem = z.infer<typeof wardrobeItemSchema>;

export const wardrobeEquippedSchema = z.object({
  species,
  colour,
  hat: hat.nullable(),
  acc: acc.nullable(),
});
export type WardrobeEquipped = z.infer<typeof wardrobeEquippedSchema>;

export const wardrobeCatalogOutput = z.object({
  balance: z.number().int(),
  level: z.number().int(),
  accSlotUnlocked: z.boolean(),
  equipped: wardrobeEquippedSchema,
  items: z.array(wardrobeItemSchema),
});
export type WardrobeCatalogOutput = z.infer<typeof wardrobeCatalogOutput>;

export const wardrobeBuyInput = z.object({
  itemId: z.string().max(40),
});
export type WardrobeBuyInput = z.infer<typeof wardrobeBuyInput>;

export const wardrobeBuyOutput = z.object({
  itemId: z.string(),
  balance: z.number().int(),
});
export type WardrobeBuyOutput = z.infer<typeof wardrobeBuyOutput>;

export const wardrobeEquipInput = z.object({
  species: species.optional(),
  colour: colour.optional(),
  hat: hat.nullable().optional(),
  acc: acc.nullable().optional(),
});
export type WardrobeEquipInput = z.infer<typeof wardrobeEquipInput>;

export const WARDROBE_ERRORS = {
  notFound: 'not-found',
  owned: 'owned',
  unlockOnly: 'unlock-only',
  insufficient: 'insufficient',
  notOwned: 'not-owned',
  accSlotLocked: 'acc-slot-locked',
} as const;
export type WardrobeError = (typeof WARDROBE_ERRORS)[keyof typeof WARDROBE_ERRORS];
