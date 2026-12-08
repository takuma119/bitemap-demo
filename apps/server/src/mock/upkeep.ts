import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';

export const MOCK_UPKEEP_JOB_KIND = 'mock.upkeep';

/** Adds counted history visits for each missing Taipei day up to yesterday (§20.3). */
export function runMockUpkeep(
  _h: DbHandle,
  _opts: { now: number; seed?: number },
): { days: string[]; visits: number } {
  void _h;
  void _opts;
  throw new Error('not implemented: WP5.7');
}

export function scheduleNextMockUpkeep(_runner: JobRunner, _now: number): string {
  void _runner;
  void _now;
  throw new Error('not implemented: WP5.7');
}
