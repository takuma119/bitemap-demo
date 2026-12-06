/**
 * §4 acceptance tests: the daily alias and ghost id. Aliases are stable per
 * user per Taipei day, spread roughly uniformly over the word lists, and ghost
 * ids are 16-character base64url values that never contain the user id.
 */
import {
  ALIAS_ADJECTIVES,
  ALIAS_NOUNS,
  addDays,
  mulberry32,
  taipeiDay,
  taipeiTimeAt,
} from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { dailyAlias, dailyAliasIndices, ghostIdFor } from './alias';

const DAY = taipeiDay(taipeiTimeAt('2026-12-07', 12 * 60));
const NEXT_DAY = addDays(DAY, 1);

function testKey(fill: number): Buffer {
  return Buffer.alloc(32, fill);
}

const ALIAS_KEY = testKey(0x11);
const GHOST_KEY = testKey(0x22);
const OTHER_ALIAS_KEY = testKey(0x33);

/** Deterministic hex-ish user ids (32 characters), unrelated to the alias. */
function makeUserIds(count: number, seed: number): string[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, () => {
    let id = '';
    for (let i = 0; i < 32; i += 1) id += Math.floor(rng() * 16).toString(16);
    return id;
  });
}

function pick(words: readonly string[], index: number): string {
  const word = words[index];
  if (word === undefined) throw new Error(`word index ${index} is out of range`);
  return word;
}

/** Acklam's rational approximation of the standard-normal quantile. */
function inverseNormal(p: number): number {
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2,
    -3.066479806614716e1, 2.506628277459239,
  ] as const;
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1,
  ] as const;
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ] as const;
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416,
  ] as const;
  const lower = 0.02425;
  const upper = 1 - lower;

  if (p < lower) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > upper) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return (
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

/** Wilson–Hilferty approximation of the upper-tail chi-square quantile. */
function chiSquareCritical(dof: number, alpha: number): number {
  const z = inverseNormal(1 - alpha);
  const term = 1 - 2 / (9 * dof) + z * Math.sqrt(2 / (9 * dof));
  return dof * term ** 3;
}

function chiSquare(counts: readonly number[]): number {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const expected = total / counts.length;
  return counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
}

describe('daily alias', () => {
  it('is stable for one user and day, and follows the catalog words', () => {
    const userId = makeUserIds(1, 0x51)[0] ?? '';
    const first = dailyAlias(userId, DAY, ALIAS_KEY);
    expect(dailyAlias(userId, DAY, ALIAS_KEY)).toBe(first);

    const indices = dailyAliasIndices(userId, DAY, ALIAS_KEY);
    expect(indices.adj).toBeGreaterThanOrEqual(0);
    expect(indices.adj).toBeLessThan(ALIAS_ADJECTIVES.length);
    expect(indices.noun).toBeGreaterThanOrEqual(0);
    expect(indices.noun).toBeLessThan(ALIAS_NOUNS.length);
    expect(first).toBe(pick(ALIAS_ADJECTIVES, indices.adj) + pick(ALIAS_NOUNS, indices.noun));
  });

  it('changes for at least 95% of 1,000 users on the next Taipei day', () => {
    const users = makeUserIds(1_000, 0x52);
    const changed = users.filter(
      (userId) => dailyAlias(userId, DAY, ALIAS_KEY) !== dailyAlias(userId, NEXT_DAY, ALIAS_KEY),
    ).length;
    expect(changed).toBeGreaterThanOrEqual(950);
  });

  it('spreads the adjective and noun indices uniformly (chi-square)', () => {
    const users = makeUserIds(40_000, 0x53);
    const adjectiveCounts = new Array<number>(ALIAS_ADJECTIVES.length).fill(0);
    const nounCounts = new Array<number>(ALIAS_NOUNS.length).fill(0);
    for (const userId of users) {
      const { adj, noun } = dailyAliasIndices(userId, DAY, ALIAS_KEY);
      adjectiveCounts[adj] = (adjectiveCounts[adj] ?? 0) + 1;
      nounCounts[noun] = (nounCounts[noun] ?? 0) + 1;
    }

    const adjectiveCritical = chiSquareCritical(ALIAS_ADJECTIVES.length - 1, 0.001);
    const nounCritical = chiSquareCritical(ALIAS_NOUNS.length - 1, 0.001);
    expect(chiSquare(adjectiveCounts)).toBeLessThan(adjectiveCritical);
    expect(chiSquare(nounCounts)).toBeLessThan(nounCritical);
  });

  it('uses a different word for most users when the key changes', () => {
    const users = makeUserIds(1_000, 0x54);
    const changed = users.filter(
      (userId) => dailyAlias(userId, DAY, ALIAS_KEY) !== dailyAlias(userId, DAY, OTHER_ALIAS_KEY),
    ).length;
    expect(changed).toBeGreaterThanOrEqual(950);
  });
});

describe('ghost id', () => {
  it('is stable within a day, 16 base64url characters, and differs the next day', () => {
    const userIds = makeUserIds(1_000, 0x55);
    const today = userIds.map((userId) => ghostIdFor(userId, DAY, GHOST_KEY));
    for (const [index, userId] of userIds.entries()) {
      const id = today[index] ?? '';
      expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
      expect(ghostIdFor(userId, DAY, GHOST_KEY)).toBe(id);
      expect(ghostIdFor(userId, NEXT_DAY, GHOST_KEY)).not.toBe(id);
    }
  });

  it('never collides across 10,000 users in one day', () => {
    const users = makeUserIds(10_000, 0x56);
    const ids = new Set(users.map((userId) => ghostIdFor(userId, DAY, GHOST_KEY)));
    expect(ids.size).toBe(users.length);
  });

  it('never contains the user id or any 8-character substring of it', () => {
    for (const userId of makeUserIds(1_000, 0x57)) {
      const id = ghostIdFor(userId, DAY, GHOST_KEY);
      expect(id).not.toContain(userId);
      for (let start = 0; start + 8 <= userId.length; start += 1) {
        expect(id).not.toContain(userId.slice(start, start + 8));
      }
    }
  });
});
