/**
 * §12.5 levels. Level 1 starts at 0 XP; reaching level L+1 needs the cumulative
 * total Σ_{k=1..L} xpToNext(k), where `xpToNext(L) = 50·L + 450`.
 */
import { XP_TO_NEXT_BASE, XP_TO_NEXT_FACTOR } from './constants';

/** XP needed to advance from `level` to the next one. */
export function xpToNext(level: number): number {
  return XP_TO_NEXT_FACTOR * level + XP_TO_NEXT_BASE;
}

export interface LevelProgress {
  /** 1-based level. */
  level: number;
  /** XP earned since reaching this level. */
  xpIntoLevel: number;
  /** Total XP needed to reach the next level. */
  xpToNext: number;
}

/** Resolve a cumulative XP total into a level and its progress. */
export function levelForXp(totalXp: number): LevelProgress {
  let level = 1;
  let remaining = Math.max(0, totalXp);
  while (remaining >= xpToNext(level)) {
    remaining -= xpToNext(level);
    level += 1;
  }
  return { level, xpIntoLevel: remaining, xpToNext: xpToNext(level) };
}
