import type { Clock } from './clock';

/** A source of roughly uniform numbers in `[0, 1)`. */
export type Rng = () => number;

/**
 * Mulberry32: a small, fast seeded PRNG. The same seed yields the same
 * sequence on every run, which is what deterministic seeds need.
 */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Source of UUIDv7 ids; call `next()` for each new row. */
export interface IdFactory {
  next(): string;
}

const TIME_MASK = (1n << 48n) - 1n;
const RAND_BITS = 74n;
const RAND_MASK = (1n << RAND_BITS) - 1n;
const RAND_B_MASK = (1n << 62n) - 1n;
const RAND_B_REST_MASK = (1n << 60n) - 1n;

function hex(value: bigint, width: number): string {
  return value.toString(16).padStart(width, '0');
}

/**
 * Creates a UUIDv7 factory from an injectable clock and RNG.
 *
 * The 74 random bits are drawn once per millisecond and then incremented for
 * later calls in the same millisecond, so ids are strictly increasing for
 * non-decreasing clock readings. A clock that moves backwards keeps the last
 * timestamp and still yields increasing ids.
 */
export function createIdFactory(clock: Clock, rng: Rng): IdFactory {
  let lastMs = -1n;
  let lastRand = 0n;

  const draw = (): bigint => {
    const hi = BigInt(Math.floor(rng() * 0x1_0000_0000));
    const lo = BigInt(Math.floor(rng() * 0x1_0000_0000));
    return ((hi << 30n) | (lo >> 2n)) & RAND_MASK;
  };

  return {
    next(): string {
      const nowMs = BigInt(Math.trunc(clock.now()));
      if (nowMs > lastMs) {
        lastMs = nowMs;
        lastRand = draw();
      } else {
        lastRand = (lastRand + 1n) & RAND_MASK;
      }

      const timeHex = hex(lastMs & TIME_MASK, 12);
      const randA = lastRand >> 62n;
      const randB = lastRand & RAND_B_MASK;
      const variant = 8n | (randB >> 60n);
      const rest = hex(randB & RAND_B_REST_MASK, 15);

      return (
        `${timeHex.slice(0, 8)}-${timeHex.slice(8, 12)}-` +
        `7${hex(randA, 3)}-${variant.toString(16)}${rest.slice(0, 3)}-${rest.slice(3)}`
      );
    },
  };
}
