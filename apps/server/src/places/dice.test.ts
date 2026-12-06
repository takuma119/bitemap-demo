/**
 * §17 dice primitives: weighted frequencies are proportional to their weights
 * (Pearson chi-square), and the crypto sampler is in [0, 1).
 */
import { mulberry32 } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { cryptoUnit, pickWeighted, type WeightedItem } from './dice';

/** Hidden values so a `pickWeighted` bug cannot be papered over by labels. */
const ITEMS: readonly WeightedItem<number>[] = [
  { item: 0, weight: 0.2 }, // a zero-score place: DICE_WEIGHT_BASE alone
  { item: 1, weight: 0.7 },
  { item: 2, weight: 1.2 },
  { item: 3, weight: 0.45 },
  { item: 4, weight: 1.9 },
  { item: 5, weight: 0.3 },
];

/**
 * Upper-tail χ² critical values at α = 0.001 from the standard table
 * (e.g. NIST/SEMATECH e-Handbook 1.3.6.7.4); df 5 → 20.515.
 */
const CHI_SQUARE_CRITICAL_001_DF5 = 20.515;

describe('pickWeighted', () => {
  it('returns null for an empty pool', () => {
    expect(pickWeighted([], mulberry32(1))).toBeNull();
  });

  it('never draws a zero-weight item', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 100_000; i += 1) {
      expect(
        pickWeighted(
          [
            { item: 'never', weight: 0 },
            { item: 'always', weight: 1 },
          ],
          rng,
        ),
      ).toBe('always');
    }
  });

  it('draws items in proportion to their weights (chi-square)', () => {
    const rng = mulberry32(0x51c3);
    const draws = 50_000;
    const counts = new Map<number, number>(ITEMS.map((entry) => [entry.item, 0]));
    for (let i = 0; i < draws; i += 1) {
      const picked = pickWeighted(ITEMS, rng);
      expect(picked).not.toBeNull();
      counts.set(picked as number, (counts.get(picked as number) ?? 0) + 1);
    }

    const totalWeight = ITEMS.reduce((sum, entry) => sum + entry.weight, 0);
    let chiSquare = 0;
    for (const entry of ITEMS) {
      const expected = (entry.weight / totalWeight) * draws;
      const observed = counts.get(entry.item) ?? 0;
      chiSquare += (observed - expected) ** 2 / expected;
    }
    expect(chiSquare).toBeLessThan(CHI_SQUARE_CRITICAL_001_DF5);
  });
});

describe('cryptoUnit', () => {
  it('samples uniformly in [0, 1)', () => {
    let sum = 0;
    const samples = 10_000;
    for (let i = 0; i < samples; i += 1) {
      const value = cryptoUnit();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      sum += value;
    }
    // The mean of a uniform [0, 1) sample is 0.5; a wide tolerance only
    // catches a sampler that is not uniform at all.
    expect(sum / samples).toBeGreaterThan(0.47);
    expect(sum / samples).toBeLessThan(0.53);
  });
});
