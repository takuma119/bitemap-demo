/**
 * Pure acceptance tests for `personaDeckLikes` (`rules.md` §20.3):
 * compares against a brute-force reference implementation over 10,000
 * deterministic random cases (n = 0..6, ties, random tastes, shuffled order)
 * and checks every invariant.
 */
import { CUISINE_KEYS, mulberry32 } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import { personaDeckLikes, type PersonaDeckCandidate } from './meal-reactions';

function referencePersonaDeckLikes(
  candidates: readonly PersonaDeckCandidate[],
  tasteCuisines: ReadonlySet<string>,
): Set<string> {
  const n = candidates.length;
  if (n === 0) return new Set();
  const rank = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.position - b.position;
  });
  const liked = new Set<string>();
  for (const c of rank) {
    if (tasteCuisines.has(c.cuisine)) liked.add(c.placeId);
  }
  const topCount = Math.ceil(n / 2);
  for (let i = 0; i < topCount; i += 1) {
    const item = rank[i];
    if (item !== undefined) liked.add(item.placeId);
  }
  if (n >= 2 && liked.size === n) {
    const last = rank[n - 1];
    if (last !== undefined) liked.delete(last.placeId);
  }
  return liked;
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

describe('personaDeckLikes (§20.3)', () => {
  it('matches the reference rule and invariants across 10,000 random cases', () => {
    const rng = mulberry32(0x706c696b);
    // Small discrete score pool so ties happen frequently.
    const scorePool = [0, 1, 2, 2.5, 3, 5, 10];

    for (let trial = 0; trial < 10_000; trial += 1) {
      const n = Math.floor(rng() * 7); // 0..6
      const positions = shuffle([0, 1, 2, 3, 4, 5].slice(0, n), rng);
      const candidates: PersonaDeckCandidate[] = positions.map((position, idx) => ({
        placeId: `place-${trial}-${idx}`,
        position,
        cuisine: CUISINE_KEYS[Math.floor(rng() * CUISINE_KEYS.length)]!,
        score: scorePool[Math.floor(rng() * scorePool.length)]!,
      }));

      const tasteCount = Math.floor(rng() * (CUISINE_KEYS.length + 1));
      const taste = new Set<string>();
      for (let i = 0; i < tasteCount; i += 1) {
        taste.add(CUISINE_KEYS[Math.floor(rng() * CUISINE_KEYS.length)]!);
      }

      const expected = referencePersonaDeckLikes(candidates, taste);
      const actual = personaDeckLikes(candidates, taste);

      expect(actual).toEqual(expected);
      if (n >= 1) expect(actual.size).toBeGreaterThanOrEqual(1);
      if (n >= 2) expect(actual.size).toBeLessThanOrEqual(n - 1);

      // Deterministic and order-independent.
      const again = personaDeckLikes(candidates, taste);
      expect(again).toEqual(actual);

      const permuted = shuffle(candidates, rng);
      const fromPermuted = personaDeckLikes(permuted, taste);
      expect(fromPermuted).toEqual(actual);
    }
  });

  it('handles n = 0, n = 1, all-tied scores, and all-taste-matched decks', () => {
    expect(personaDeckLikes([], new Set(['ramen']))).toEqual(new Set());

    const single: PersonaDeckCandidate[] = [
      { placeId: 'p1', position: 0, cuisine: 'ramen', score: 1 },
    ];
    expect(personaDeckLikes(single, new Set())).toEqual(new Set(['p1']));
    expect(personaDeckLikes(single, new Set(['ramen']))).toEqual(new Set(['p1']));

    // All tied scores and all cuisines in taste: must drop the highest position (last of rank).
    const tied: PersonaDeckCandidate[] = [
      { placeId: 'p2', position: 2, cuisine: 'ramen', score: 5 },
      { placeId: 'p0', position: 0, cuisine: 'ramen', score: 5 },
      { placeId: 'p1', position: 1, cuisine: 'ramen', score: 5 },
    ];
    expect(personaDeckLikes(tied, new Set(['ramen']))).toEqual(new Set(['p0', 'p1']));
  });
});
