/**
 * The generic in-process job runner (`jobs` table). It owns scheduling,
 * dedupe, retries and polling for every job kind except the mock driver's
 * own `mock.react` loop, whose rows it never touches.
 *
 * Scheduling is synchronous (better-sqlite3), so it joins any open
 * transaction on the same connection. Polling uses an injectable timer and the
 * injected clock; nothing here calls `Date.now()`.
 */
import { JOB_MAX_ATTEMPTS, JOB_POLL_MS, JOB_RETRY_DELAY_MS, type Clock } from '@bitemap/shared';

import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';

export type JobHandler = (
  payload: unknown,
  info: { jobId: string; runAt: number; now: number },
) => void | Promise<void>;

export interface JobRunner {
  register(kind: string, handler: JobHandler): void;
  /**
   * Inserts a pending job; with `dedupeKey`, an existing pending job of the
   * same kind+key is updated (`run_at`, payload) instead. Returns the job id.
   */
  schedule(
    kind: string,
    runAt: number,
    payload: Record<string, unknown>,
    opts?: { dedupeKey?: string },
  ): string;
  /** Marks the pending job of kind+dedupeKey as done without running it. */
  cancel(kind: string, dedupeKey: string): void;
  /** Registers a hook `boot()` runs once, in registration order. */
  onBoot(hook: () => void | Promise<void>): void;
  boot(): Promise<void>;
  /** Runs every due pending job of a registered kind, one at a time. */
  runDue(): Promise<number>;
  /** Boots, runs due jobs once, then polls every `JOB_POLL_MS`. Idempotent. */
  start(): void;
  /** Stops polling. Never throws; idempotent. */
  stop(): void;
}

export interface JobRunnerDeps {
  h: DbHandle;
  clock: Clock;
  log?: { warn(obj: unknown, msg?: string): void };
  timers?: {
    setInterval: typeof setInterval;
    clearInterval: typeof clearInterval;
  };
}

interface JobRow {
  id: string;
  kind: string;
  runAt: number;
  payload: string;
  attempts: number;
}

interface PendingRow {
  status: string;
  runAt: number;
}

export function createJobRunner(deps: JobRunnerDeps): JobRunner {
  const { h, clock } = deps;
  const log = deps.log;
  const timers = deps.timers ?? { setInterval, clearInterval };
  const ids = createRuntimeIds(clock);
  const handlers = new Map<string, JobHandler>();
  const bootHooks: Array<() => void | Promise<void>> = [];

  let inFlight: Promise<number> | null = null;
  let started = false;
  let timer: ReturnType<typeof timers.setInterval> | null = null;

  function schedule(
    kind: string,
    runAt: number,
    payload: Record<string, unknown>,
    opts?: { dedupeKey?: string },
  ): string {
    const now = Math.trunc(clock.now());
    const dedupeKey = opts?.dedupeKey;
    if (dedupeKey !== undefined) {
      const pending = h.sqlite
        .prepare(
          `SELECT id FROM jobs
            WHERE kind = ? AND dedupe_key = ? AND status = 'pending'
            LIMIT 1`,
        )
        .get(kind, dedupeKey) as { id: string } | undefined;
      if (pending !== undefined) {
        h.sqlite
          .prepare('UPDATE jobs SET run_at = ?, payload = ? WHERE id = ?')
          .run(runAt, JSON.stringify(payload), pending.id);
        return pending.id;
      }
    }

    const id = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO jobs (id, kind, run_at, payload, dedupe_key, status, attempts, last_error, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, NULL, ?)`,
      )
      .run(id, kind, runAt, JSON.stringify(payload), dedupeKey ?? null, now);
    return id;
  }

  function cancel(kind: string, dedupeKey: string): void {
    h.sqlite
      .prepare(
        `UPDATE jobs SET status = 'done'
          WHERE kind = ? AND dedupe_key = ? AND status = 'pending'`,
      )
      .run(kind, dedupeKey);
  }

  function onBoot(hook: () => void | Promise<void>): void {
    bootHooks.push(hook);
  }

  async function boot(): Promise<void> {
    for (const hook of bootHooks) await hook();
  }

  function fail(row: JobRow, error: unknown, now: number): void {
    const attempts = row.attempts + 1;
    const message = error instanceof Error ? error.message : String(error);
    if (attempts < JOB_MAX_ATTEMPTS) {
      h.sqlite
        .prepare('UPDATE jobs SET attempts = ?, last_error = ?, run_at = ? WHERE id = ?')
        .run(attempts, message, now + JOB_RETRY_DELAY_MS, row.id);
    } else {
      h.sqlite
        .prepare(`UPDATE jobs SET attempts = ?, last_error = ?, status = 'failed' WHERE id = ?`)
        .run(attempts, message, row.id);
    }
    log?.warn({ jobId: row.id, kind: row.kind, attempts, reason: message }, 'job failed');
  }

  async function runOne(row: JobRow, handler: JobHandler, now: number): Promise<void> {
    let payload: unknown;
    try {
      payload = JSON.parse(row.payload) as unknown;
    } catch (error) {
      fail(row, error, now);
      return;
    }
    try {
      await handler(payload, { jobId: row.id, runAt: row.runAt, now });
      h.sqlite.prepare(`UPDATE jobs SET status = 'done' WHERE id = ?`).run(row.id);
    } catch (error) {
      fail(row, error, now);
    }
  }

  async function runPending(): Promise<number> {
    const now = Math.trunc(clock.now());
    const rows = h.sqlite
      .prepare(
        `SELECT id, kind, run_at AS runAt, payload, attempts
           FROM jobs
          WHERE status = 'pending' AND run_at <= ?
          ORDER BY run_at, id`,
      )
      .all(now) as JobRow[];

    let ran = 0;
    for (const row of rows) {
      const handler = handlers.get(row.kind);
      if (handler === undefined) continue;
      // Another trigger may have consumed the row before we got to it.
      const current = h.sqlite
        .prepare('SELECT status, run_at AS runAt FROM jobs WHERE id = ?')
        .get(row.id) as PendingRow | undefined;
      if (current === undefined || current.status !== 'pending' || current.runAt > now) continue;
      ran += 1;
      await runOne(row, handler, now);
    }
    return ran;
  }

  function runDue(): Promise<number> {
    const previous = inFlight;
    const run = (async (): Promise<number> => {
      if (previous !== null) {
        try {
          await previous;
        } catch {
          // runPending never rejects; stay defensive all the same.
        }
      }
      return runPending();
    })();
    inFlight = run;
    void run.then(
      () => {
        if (inFlight === run) inFlight = null;
      },
      () => {
        if (inFlight === run) inFlight = null;
      },
    );
    return run;
  }

  function start(): void {
    if (started) return;
    started = true;
    void (async () => {
      try {
        await boot();
      } catch (error) {
        log?.warn(
          { reason: error instanceof Error ? error.message : String(error) },
          'job boot hook failed',
        );
      }
      if (!started) return;
      await runDue();
      if (!started) return;
      timer = timers.setInterval(() => {
        void runDue();
      }, JOB_POLL_MS);
      const handle = timer as unknown as { unref?: () => void };
      handle.unref?.();
    })();
  }

  function stop(): void {
    started = false;
    const current = timer;
    timer = null;
    if (current === null) return;
    try {
      timers.clearInterval(current);
    } catch {
      // stop() must never throw.
    }
  }

  function register(kind: string, handler: JobHandler): void {
    handlers.set(kind, handler);
  }

  return { register, schedule, cancel, onBoot, boot, runDue, start, stop };
}
