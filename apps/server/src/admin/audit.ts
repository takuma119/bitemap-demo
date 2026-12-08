import type { Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';

export interface AuditEntry {
  actorId: string | null;
  action: string;
  target: string;
  detail: unknown;
}

/** Runs `fn` inside a `BEGIN IMMEDIATE` SQLite transaction. */
export function runImmediateTx<T>(h: DbHandle, fn: () => T): T {
  const tx = h.sqlite.transaction(fn);
  return tx.immediate();
}

/** Inserts one row into `audit_log` (must be called inside the mutation's transaction). */
export function writeAuditLog(h: DbHandle, clock: Clock, entry: AuditEntry): void {
  const id = createRuntimeIds(clock).next();
  const createdAt = Math.trunc(clock.now());
  h.sqlite
    .prepare(
      `INSERT INTO audit_log (id, actor_id, action, target, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, entry.actorId, entry.action, entry.target, JSON.stringify(entry.detail), createdAt);
}
