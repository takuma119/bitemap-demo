import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';

export const LEDGER_AUDIT_JOB_KIND = 'ledger.audit';

export interface LedgerAuditJobDeps {
  h: DbHandle;
  clock: Clock;
  log?: { warn(obj: unknown, msg?: string): void };
}

export function registerLedgerAuditJob(runner: JobRunner, deps: LedgerAuditJobDeps): void {
  void runner;
  void deps;
  throw new Error('not implemented');
}

export function scheduleNextLedgerAudit(runner: JobRunner, now: number): string {
  void runner;
  void now;
  throw new Error('not implemented');
}
