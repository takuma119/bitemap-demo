import {
  JOB_MAX_ATTEMPTS,
  JOB_POLL_MS,
  JOB_RETRY_DELAY_MS,
  createFakeClock,
} from '@bitemap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createJobRunner, type JobRunnerDeps } from './runner';

const NOW = 1_800_000_000_000;
const MOCK_JOB_ID = '01901234-5678-7abc-8def-0123456789ab';

let h: DbHandle;

beforeEach(() => {
  h = createTestDb();
});

afterEach(() => {
  h.close();
});

interface JobRecord {
  id: string;
  kind: string;
  run_at: number;
  payload: string;
  status: string;
  attempts: number;
  last_error: string | null;
}

function jobs(): JobRecord[] {
  return h.sqlite
    .prepare(
      `SELECT id, kind, run_at, payload, status, attempts, last_error
         FROM jobs ORDER BY run_at, id`,
    )
    .all() as JobRecord[];
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe('job runner', () => {
  it('runs a job at run_at, not one millisecond earlier', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    let calls = 0;
    runner.register('t', () => {
      calls += 1;
    });

    runner.schedule('t', NOW, {});
    expect(await runner.runDue()).toBe(1);
    expect(calls).toBe(1);

    runner.schedule('t', NOW + 1, {});
    expect(await runner.runDue()).toBe(0);
    expect(calls).toBe(1);
    clock.advance(1);
    expect(await runner.runDue()).toBe(1);
    expect(calls).toBe(2);
  });

  it('orders by (run_at, id)', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    const seen: string[] = [];
    runner.register('t', (payload) => {
      seen.push((payload as { n: string }).n);
    });

    runner.schedule('t', NOW, { n: 'b' });
    runner.schedule('t', NOW, { n: 'c' });
    runner.schedule('t', NOW - 1_000, { n: 'a' });
    expect(await runner.runDue()).toBe(3);
    expect(seen).toEqual(['a', 'b', 'c']);
  });

  it('dedupes a pending job by kind + key, moving run_at and payload', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    const seen: number[] = [];
    runner.register('t', (payload) => {
      seen.push((payload as { n: number }).n);
    });

    const first = runner.schedule('t', NOW + 1_000, { n: 1 }, { dedupeKey: 'k' });
    const second = runner.schedule('t', NOW + 2_000, { n: 2 }, { dedupeKey: 'k' });
    expect(second).toBe(first);

    const pending = jobs();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.run_at).toBe(NOW + 2_000);
    expect(JSON.parse(pending[0]?.payload ?? '{}')).toEqual({ n: 2 });

    clock.advance(1_500);
    expect(await runner.runDue()).toBe(0);
    clock.advance(500);
    expect(await runner.runDue()).toBe(1);
    expect(seen).toEqual([2]);

    // A different key (or a different kind) is a separate row.
    runner.schedule('t', NOW, { n: 3 }, { dedupeKey: 'j' });
    runner.schedule('other', NOW, { n: 3 }, { dedupeKey: 'k' });
    expect(jobs().filter((job) => job.status === 'pending')).toHaveLength(2);
  });

  it('cancels a pending job without running it', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    let calls = 0;
    runner.register('t', () => {
      calls += 1;
    });

    runner.schedule('t', NOW, {}, { dedupeKey: 'k' });
    runner.cancel('t', 'k');
    expect(await runner.runDue()).toBe(0);
    expect(calls).toBe(0);
    expect(jobs()[0]?.status).toBe('done');

    // Cancelling an absent key is a no-op.
    expect(() => runner.cancel('t', 'missing')).not.toThrow();
  });

  it('retries a throwing job, then fails it after three attempts', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    let calls = 0;
    runner.register('t', () => {
      calls += 1;
      throw new Error('boom');
    });

    runner.schedule('t', NOW, {});
    expect(await runner.runDue()).toBe(1);
    let [job] = jobs();
    expect(job?.status).toBe('pending');
    expect(job?.attempts).toBe(1);
    expect(job?.last_error).toBe('boom');
    expect(job?.run_at).toBe(NOW + JOB_RETRY_DELAY_MS);

    expect(await runner.runDue()).toBe(0);
    clock.advance(JOB_RETRY_DELAY_MS);
    expect(await runner.runDue()).toBe(1);
    [job] = jobs();
    expect(job?.attempts).toBe(2);
    expect(job?.status).toBe('pending');

    clock.advance(JOB_RETRY_DELAY_MS);
    expect(await runner.runDue()).toBe(1);
    [job] = jobs();
    expect(job?.attempts).toBe(JOB_MAX_ATTEMPTS);
    expect(job?.status).toBe('failed');
    expect(job?.last_error).toBe('boom');
    expect(calls).toBe(3);

    // A failed job never runs again.
    clock.advance(JOB_RETRY_DELAY_MS);
    expect(await runner.runDue()).toBe(0);
    expect(calls).toBe(3);
  });

  it('keeps going when one job throws', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    const seen: string[] = [];
    runner.register('t', (payload) => {
      const n = (payload as { n: string }).n;
      seen.push(n);
      if (n === 'a') throw new Error('nope');
    });

    runner.schedule('t', NOW, { n: 'a' });
    runner.schedule('t', NOW, { n: 'b' });
    expect(await runner.runDue()).toBe(2);
    expect(seen).toEqual(['a', 'b']);
  });

  it('never touches unregistered kinds (mock.react)', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    let calls = 0;
    runner.register('t', () => {
      calls += 1;
    });
    h.sqlite
      .prepare(
        `INSERT INTO jobs (id, kind, run_at, payload, status, attempts, last_error, created_at)
         VALUES (?, 'mock.react', ?, '{}', 'pending', 0, NULL, ?)`,
      )
      .run(MOCK_JOB_ID, NOW, NOW);

    runner.schedule('t', NOW, {});
    expect(await runner.runDue()).toBe(1);
    expect(calls).toBe(1);
    expect(jobs().find((job) => job.id === MOCK_JOB_ID)?.status).toBe('pending');
  });

  it('does not run an awaited job twice under concurrent runDue calls', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    runner.register('slow', async () => {
      calls += 1;
      await gate;
    });
    runner.schedule('slow', NOW, {});

    const first = runner.runDue();
    const second = runner.runDue();
    await Promise.resolve();
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(a + b).toBe(1);
  });

  it('runs every boot hook once per boot(), in order', async () => {
    const clock = createFakeClock(NOW);
    const runner = createJobRunner({ h, clock });
    const order: number[] = [];
    runner.onBoot(() => {
      order.push(1);
    });
    runner.onBoot(async () => {
      await Promise.resolve();
      order.push(2);
    });

    await runner.boot();
    expect(order).toEqual([1, 2]);
    await runner.boot();
    expect(order).toEqual([1, 2, 1, 2]);
  });

  it('polls with the injected timer, and stop is idempotent', async () => {
    const clock = createFakeClock(NOW);
    const timerState: { fn: (() => void) | null; ms: number; cleared: number } = {
      fn: null,
      ms: 0,
      cleared: 0,
    };
    const timers = {
      setInterval: (fn: () => void, ms: number) => {
        timerState.fn = fn;
        timerState.ms = ms;
        return 1 as unknown as NodeJS.Timeout;
      },
      clearInterval: () => {
        timerState.cleared += 1;
      },
    } as unknown as JobRunnerDeps['timers'];

    const runner = createJobRunner({ h, clock, timers });
    let runs = 0;
    let boots = 0;
    runner.register('t', () => {
      runs += 1;
    });
    runner.onBoot(() => {
      boots += 1;
    });
    runner.schedule('t', NOW, {});

    runner.start();
    await flush();
    expect(boots).toBe(1);
    expect(runs).toBe(1);
    expect(timerState.ms).toBe(JOB_POLL_MS);
    expect(timerState.fn).not.toBeNull();

    runner.schedule('t', NOW, {});
    timerState.fn?.();
    await flush();
    expect(runs).toBe(2);

    runner.stop();
    expect(timerState.cleared).toBe(1);
    runner.stop();
    expect(timerState.cleared).toBe(1);

    // A second start after stop polls again.
    runner.start();
    await flush();
    expect(timerState.ms).toBe(JOB_POLL_MS);
    expect(timerState.fn).not.toBeNull();
    runner.stop();
  });
});
