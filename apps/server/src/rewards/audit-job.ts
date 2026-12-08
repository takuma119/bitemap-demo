import { addDays, taipeiDay, taipeiTimeAt, type Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';
import { auditLedgerCaches } from './ledger';

export const LEDGER_AUDIT_JOB_KIND = 'ledger.audit';

const AUDIT_MINUTE_OF_DAY = 4 * 60;

export interface LedgerAuditJobDeps {
  h: DbHandle;
  clock: Clock;
  log?: { warn(obj: unknown, msg?: string): void };
}

export function scheduleNextLedgerAudit(runner: JobRunner, now: number): string {
  const today = taipeiDay(now);
  const todayAt4 = taipeiTimeAt(today, AUDIT_MINUTE_OF_DAY);
  const targetDay = now < todayAt4 ? today : addDays(today, 1);
  const runAt = taipeiTimeAt(targetDay, AUDIT_MINUTE_OF_DAY);

  return runner.schedule(
    LEDGER_AUDIT_JOB_KIND,
    runAt,
    { day: targetDay },
    { dedupeKey: `${LEDGER_AUDIT_JOB_KIND}:${targetDay}` },
  );
}

export function registerLedgerAuditJob(runner: JobRunner, deps: LedgerAuditJobDeps): void {
  runner.register(LEDGER_AUDIT_JOB_KIND, (_payload, info) => {
    const mismatches = auditLedgerCaches(deps.h);
    for (const m of mismatches) {
      deps.log?.warn(
        {
          userId: m.userId,
          currency: m.currency,
          cache: m.cache,
          sum: m.sum,
        },
        'ledger cache mismatch',
      );
    }
    scheduleNextLedgerAudit(runner, info.now);
  });

  runner.onBoot(() => {
    scheduleNextLedgerAudit(runner, deps.clock.now());
  });
}
