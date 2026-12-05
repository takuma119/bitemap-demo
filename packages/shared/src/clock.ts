/** Injectable wall clock; domain code takes a Clock instead of calling Date.now(). */
export interface Clock {
  /** Current time in epoch milliseconds. */
  now(): number;
}

/** The real wall clock. */
export const systemClock: Clock = {
  now(): number {
    return Date.now();
  },
};

/** A clock that always reads the given instant. */
export function fixedClock(ms: number): Clock {
  return {
    now(): number {
      return ms;
    },
  };
}

/** A controllable clock for tests. `advance` never moves time backwards. */
export interface FakeClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

/** Creates a fake clock starting at `startMs`. */
export function createFakeClock(startMs: number): FakeClock {
  let current = startMs;
  return {
    now(): number {
      return current;
    },
    set(ms: number): void {
      current = ms;
    },
    advance(ms: number): void {
      if (ms < 0) throw new RangeError('advance must not move time backwards');
      current += ms;
    },
  };
}
