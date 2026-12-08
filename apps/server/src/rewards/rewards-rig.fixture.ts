import { fixedClock, type Clock } from '@bitemap/shared';

import { createTestDb, type DbHandle } from '../db';
import { createUserWithProfile } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';

export const BASE_NOW = Date.parse('2026-12-07T12:00:00+08:00');

export interface MutableClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

export function createMutableClock(initial = BASE_NOW): MutableClock {
  let current = initial;
  return {
    now: () => current,
    set(ms: number) {
      current = ms;
    },
    advance(ms: number) {
      current += ms;
    },
  };
}

/** Deterministic PRNG (Mulberry32) for property tests. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RewardsRig {
  makeDb(): DbHandle;
  closeAll(): void;
}

export function createRewardsRig(): RewardsRig {
  const handles: DbHandle[] = [];
  return {
    makeDb(): DbHandle {
      const h = createTestDb();
      handles.push(h);
      return h;
    },
    closeAll(): void {
      for (const h of handles) {
        if (h.sqlite.open) h.close();
      }
      handles.length = 0;
    },
  };
}

let userSeq = 0;

export function createRewardsUser(h: DbHandle, clock: Clock = fixedClock(BASE_NOW)): string {
  const ids = createRuntimeIds(clock);
  const id = ids.next();
  userSeq += 1;
  const phone = `+8869${String(10_000_000 + userSeq).slice(-8)}`;
  createUserWithProfile(h.sqlite, { id, phone_e164: phone });
  h.sqlite.prepare('UPDATE profiles SET bites_balance = 0, total_xp = 0 WHERE user_id = ?').run(id);
  return id;
}

export interface ProfileCaches {
  bitesBalance: number;
  totalXp: number;
}

export function readCaches(h: DbHandle, userId: string): ProfileCaches {
  const row = h.sqlite
    .prepare('SELECT bites_balance, total_xp FROM profiles WHERE user_id = ?')
    .get(userId) as { bites_balance: number; total_xp: number } | undefined;
  if (row === undefined) throw new Error(`profile not found: ${userId}`);
  return { bitesBalance: row.bites_balance, totalXp: row.total_xp };
}

export interface RawLedgerRow {
  id: string;
  user_id: string;
  currency: 'bites' | 'xp';
  delta: number;
  reason: string;
  ref_type: string;
  ref_id: string;
  day: string;
  capped: number;
  created_at: number;
}

export function readLedgerRows(h: DbHandle, userId: string): RawLedgerRow[] {
  return h.sqlite
    .prepare(
      `SELECT id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at
         FROM ledger
        WHERE user_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as RawLedgerRow[];
}

export interface RawCheckinRow {
  user_id: string;
  day: string;
  streak_index: number;
  created_at: number;
}

export function readCheckinRows(h: DbHandle, userId: string): RawCheckinRow[] {
  return h.sqlite
    .prepare(
      `SELECT user_id, day, streak_index, created_at
         FROM checkins
        WHERE user_id = ?
        ORDER BY day ASC`,
    )
    .all(userId) as RawCheckinRow[];
}

export function createCaller(
  h: DbHandle,
  opts: {
    userId: string | null;
    guest?: Context['guest'];
    clock?: Clock;
  },
) {
  const clock = opts.clock ?? fixedClock(BASE_NOW);
  const ctx: Context = {
    userId: opts.userId,
    guest: opts.guest ?? null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: new EventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
  };
  return appRouter.createCaller(ctx);
}
