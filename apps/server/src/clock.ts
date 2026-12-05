import type { Clock } from '@bitemap/shared';

/** The real wall clock, injected by `index.ts`. */
export const realClock: Clock = {
  now: () => Date.now(),
};
