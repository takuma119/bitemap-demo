/**
 * §17 dice primitives: a weighted pick over cumulative weights and a uniform
 * 53-bit sample from the platform crypto RNG.
 */

/** One candidate with its positive selection weight. */
export interface WeightedItem<T> {
  item: T;
  weight: number;
}

/**
 * Picks an item with probability `weight / Σ weight`. Works on cumulative
 * weights with a binary search, so it stays O(log n) for large pools.
 * Returns `null` for an empty list (or when every weight is zero).
 */
export function pickWeighted<T>(items: readonly WeightedItem<T>[], rng: () => number): T | null {
  if (items.length === 0) return null;
  const cumulative: number[] = [];
  let total = 0;
  for (const entry of items) {
    total += entry.weight;
    cumulative.push(total);
  }
  if (!(total > 0)) return null;

  const target = rng() * total;
  let low = 0;
  let high = cumulative.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const bound = cumulative[mid] ?? Number.POSITIVE_INFINITY;
    if (target < bound) high = mid;
    else low = mid + 1;
  }
  return items[low]?.item ?? null;
}

/**
 * A uniform sample in [0, 1) with 53 bits of entropy, the resolution of a
 * double. Uses `crypto.getRandomValues` so the production dice is not
 * predictable; tests inject `mulberry32` instead.
 */
export function cryptoUnit(): number {
  const buffer = new Uint32Array(2);
  globalThis.crypto.getRandomValues(buffer);
  const high = buffer[0] ?? 0;
  const low = buffer[1] ?? 0;
  // 26 high bits + 27 low bits = 53 bits, exactly representable in a double.
  return ((high >>> 6) * 2 ** 27 + (low >>> 5)) / 2 ** 53;
}
