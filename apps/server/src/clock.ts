import { fixedClock, type Clock } from '@bitemap/shared';

/** The real wall clock, injected by `index.ts`. */
export const realClock: Clock = {
  now: () => Date.now(),
};

export interface ServerClockOptions {
  /** `FIXED_NOW_MS`: freeze the clock at this instant when set. */
  fixedNowMs?: number | null;
  /** `DEV_AUTH=1`: the only mode that may freeze the clock. */
  devAuth: boolean;
  nodeEnv: 'development' | 'test' | 'production';
}

/**
 * The clock `index.ts` injects. `FIXED_NOW_MS` is a dev/test-only tool for
 * deterministic parity runs; production refuses it outright, and any other
 * mode without `DEV_AUTH=1` refuses it too rather than silently ignoring it.
 */
export function serverClock(opts: ServerClockOptions): Clock {
  const fixedNowMs = opts.fixedNowMs ?? null;
  if (fixedNowMs === null) return realClock;
  if (opts.nodeEnv === 'production') {
    throw new Error('FIXED_NOW_MS is not allowed with NODE_ENV=production');
  }
  if (!opts.devAuth) {
    throw new Error('FIXED_NOW_MS requires DEV_AUTH=1');
  }
  return fixedClock(fixedNowMs);
}
