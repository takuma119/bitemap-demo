import { describe, expect, it } from 'vitest';

import {
  wardrobeBuyInput,
  wardrobeBuyOutput,
  wardrobeCatalogOutput,
  wardrobeEquipInput,
  wardrobeEquippedSchema,
} from './wardrobe-api';

describe('wardrobe-api schemas', () => {
  it('parses valid samples and rejects invalid ones', () => {
    const equipped = { species: 'pig' as const, colour: 'orig' as const, hat: null, acc: null };
    expect(wardrobeEquippedSchema.parse(equipped).species).toBe('pig');
    expect(() => wardrobeEquippedSchema.parse({ ...equipped, species: 'dragon' })).toThrow();

    expect(
      wardrobeCatalogOutput.parse({
        balance: 500,
        level: 3,
        accSlotUnlocked: false,
        equipped,
        items: [
          {
            id: 'hat:ramen',
            kind: 'hat',
            key: 'ramen',
            zh: '拉麵碗',
            price: 450,
            owned: false,
            equipped: false,
            buyable: true,
            affordable: true,
            unlock: { kind: 'cuisine_stamps', have: 1, need: 3 },
          },
        ],
      }).items,
    ).toHaveLength(1);
    expect(() =>
      wardrobeCatalogOutput.parse({
        balance: 500.5,
        level: 3,
        accSlotUnlocked: false,
        equipped,
        items: [],
      }),
    ).toThrow();

    expect(wardrobeBuyInput.parse({ itemId: 'hat:ramen' }).itemId).toBe('hat:ramen');
    expect(() => wardrobeBuyInput.parse({ itemId: 'x'.repeat(41) })).toThrow();

    expect(wardrobeBuyOutput.parse({ itemId: 'hat:ramen', balance: 50 }).balance).toBe(50);
    expect(() => wardrobeBuyOutput.parse({ itemId: 'hat:ramen', balance: '50' })).toThrow();

    expect(wardrobeEquipInput.parse({ hat: null }).hat).toBeNull();
    expect(() => wardrobeEquipInput.parse({ colour: 'neon' })).toThrow();
  });
});
