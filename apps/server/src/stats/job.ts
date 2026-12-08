import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';

export const STATS_NIGHTLY_JOB_KIND = 'stats.nightly';

export interface StatsJobDeps {
  h: DbHandle;
  clock: Clock;
  mockWorld: boolean;
  log?: { info?(obj: unknown, msg?: string): void; warn?(obj: unknown, msg?: string): void };
}

/** Full recompute of place_stats for every place of the town (upsert one row per place). */
export function recomputeTownStats(
  _h: DbHandle,
  _townId: string,
  _now: number,
  _opts: { includeMock: boolean },
): { places: number } {
  void _h;
  void _townId;
  void _now;
  void _opts;
  throw new Error('not implemented: WP5.7');
}

export function scheduleNextStatsNightly(_runner: JobRunner, _now: number): string {
  void _runner;
  void _now;
  throw new Error('not implemented: WP5.7');
}

export function registerStatsJobs(_runner: JobRunner, _deps: StatsJobDeps): void {
  void _runner;
  void _deps;
  throw new Error('not implemented: WP5.7');
}
