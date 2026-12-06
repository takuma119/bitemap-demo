import { describe, expect, it } from 'vitest';

import { levelForXp, xpToNext, type LevelProgress } from './levels';

/** Independent reference: a cumulative threshold table built level by level. */
function reference(totalXp: number): LevelProgress {
  const thresholds = [0];
  let cumulative = 0;
  for (let level = 1; thresholds[thresholds.length - 1]! <= totalXp; level += 1) {
    cumulative += xpToNext(level);
    thresholds.push(cumulative);
  }
  let level = 1;
  while (level + 1 < thresholds.length && thresholds[level]! <= totalXp) level += 1;
  return {
    level,
    xpIntoLevel: totalXp - thresholds[level - 1]!,
    xpToNext: xpToNext(level),
  };
}

describe('levelForXp', () => {
  it('agrees with a brute-force threshold table for every XP total to 20000', () => {
    for (let totalXp = 0; totalXp <= 20_000; totalXp += 1) {
      expect(levelForXp(totalXp), `totalXp=${totalXp}`).toEqual(reference(totalXp));
    }
  });

  it('starts at level 1', () => {
    expect(levelForXp(0)).toEqual({ level: 1, xpIntoLevel: 0, xpToNext: 500 });
  });

  it('uses xpToNext(12) = 1050 for the level after the fixture total', () => {
    expect(xpToNext(12)).toBe(1_050);
  });
});
