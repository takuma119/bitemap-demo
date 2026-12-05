/* eslint-disable @typescript-eslint/no-unused-vars -- stubs: parameter names document the contract */
/** Injectable wall clock; domain code takes a Clock instead of calling Date.now(). */
export interface Clock {
  /** Current time in epoch milliseconds. */
  now(): number;
}

/** The real wall clock. */
export const systemClock: Clock = {
  now(): number {
    throw new Error('not implemented');
  },
};

/** A clock that always reads the given instant. */
export function fixedClock(ms: number): Clock {
  throw new Error('not implemented');
}

/** A controllable clock for tests. `advance` never moves time backwards. */
export interface FakeClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

/** Creates a fake clock starting at `startMs`. */
export function createFakeClock(startMs: number): FakeClock {
  throw new Error('not implemented');
}
