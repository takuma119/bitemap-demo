/**
 * The deterministic mock world seed (§20.1): places, personas and 180 days of
 * counted visits. The implementation lands in WP2.1; this module is the
 * interface, and `seedBase` must run first.
 */
import type { DbHandle } from '../db';

/** Default RNG seed for the mock world. */
export const MOCK_SEED: number = 0x6d6f636b; // "mock"

/** Seeds places, personas, history and place stats. */
export function seedMock(h: DbHandle, opts: { now: number; seed?: number }): void {
  void h;
  void opts;
  throw new Error('not implemented');
}
