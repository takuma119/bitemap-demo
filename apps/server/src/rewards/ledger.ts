import {
  BITES_STAMPS_PER_DAY,
  CHECKIN_BITES,
  CHECKIN_STREAK7_BITES,
  CHECKIN_STREAK_MAX,
  CHECKIN_XP,
  CHENGJU_BITES,
  CHENGJU_XP,
  CONTRIBUTION_BITES,
  CONTRIBUTION_XP,
  DAILY_CAP_BITES,
  FIRST_VISIT_BITES,
  FIRST_VISIT_XP,
  LEVEL_UP_BITES,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
  STAMP_COMMENT_XP,
  STAMP_XP,
  WELCOME_BITES,
  fixedClock,
  taipeiDay,
} from '@bitemap/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { ledger, profiles } from '../db/schema';
import { createRuntimeIds } from '../ids';

export type Tx = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

export type EarnReason =
  | 'stamp'
  | 'first_visit'
  | 'comment'
  | 'chengju'
  | 'checkin'
  | 'contribution'
  | 'levelup'
  | 'welcome';

export const CAPPED_REASONS: readonly EarnReason[] = [
  'stamp',
  'first_visit',
  'comment',
  'chengju',
  'checkin',
  'contribution',
] as const;

const CAPPED_SET = new Set<EarnReason>(CAPPED_REASONS);

export interface EarnInput {
  userId: string;
  reason: EarnReason;
  refType: string;
  refId: string;
  now: number;
  streakIndex?: number;
}

export interface EarnResult {
  bites: number;
  xp: number;
  capped: boolean;
  duplicate: boolean;
  day: string;
}

export interface LedgerCacheMismatch {
  userId: string;
  currency: 'bites' | 'xp';
  cache: number;
  sum: number;
}

function amountsFor(reason: EarnReason, streakIndex?: number): { bites: number; xp: number } {
  switch (reason) {
    case 'stamp':
      return { bites: STAMP_BITES, xp: STAMP_XP };
    case 'first_visit':
      return { bites: FIRST_VISIT_BITES, xp: FIRST_VISIT_XP };
    case 'comment':
      return { bites: STAMP_COMMENT_BITES, xp: STAMP_COMMENT_XP };
    case 'chengju':
      return { bites: CHENGJU_BITES, xp: CHENGJU_XP };
    case 'checkin':
      return {
        bites: streakIndex === CHECKIN_STREAK_MAX ? CHECKIN_STREAK7_BITES : CHECKIN_BITES,
        xp: CHECKIN_XP,
      };
    case 'contribution':
      return { bites: CONTRIBUTION_BITES, xp: CONTRIBUTION_XP };
    case 'levelup':
      return { bites: LEVEL_UP_BITES, xp: 0 };
    case 'welcome':
      return { bites: WELCOME_BITES, xp: 0 };
  }
}

function bitesEarnedOnDay(db: Pick<Tx, 'select'>, userId: string, day: string): number {
  const row = db
    .select({
      total: sql<number>`COALESCE(SUM(${ledger.delta}), 0)`,
    })
    .from(ledger)
    .where(
      and(
        eq(ledger.userId, userId),
        eq(ledger.day, day),
        eq(ledger.currency, 'bites'),
        inArray(ledger.reason, [...CAPPED_REASONS]),
      ),
    )
    .all()[0];
  return row?.total ?? 0;
}

function stampCountOnDay(db: Pick<Tx, 'select'>, userId: string, day: string): number {
  const row = db
    .select({
      count: sql<number>`COUNT(*)`,
    })
    .from(ledger)
    .where(
      and(
        eq(ledger.userId, userId),
        eq(ledger.day, day),
        eq(ledger.currency, 'bites'),
        eq(ledger.reason, 'stamp'),
      ),
    )
    .all()[0];
  return row?.count ?? 0;
}

export function earnInTx(tx: Tx, input: EarnInput): EarnResult {
  const now = Math.trunc(input.now);
  const day = taipeiDay(now);

  const existing = tx
    .select({
      currency: ledger.currency,
      delta: ledger.delta,
      capped: ledger.capped,
      day: ledger.day,
    })
    .from(ledger)
    .where(
      and(
        eq(ledger.userId, input.userId),
        eq(ledger.reason, input.reason),
        eq(ledger.refType, input.refType),
        eq(ledger.refId, input.refId),
      ),
    )
    .all();

  if (existing.length > 0) {
    const existingBites = existing.find((r) => r.currency === 'bites');
    const existingXp = existing.find((r) => r.currency === 'xp');
    return {
      bites: existingBites?.delta ?? 0,
      xp: existingXp?.delta ?? 0,
      capped: existingBites?.capped ?? false,
      duplicate: true,
      day: existingBites?.day ?? existingXp?.day ?? day,
    };
  }

  const { bites: rawBites, xp: rawXp } = amountsFor(input.reason, input.streakIndex);
  let creditedBites = rawBites;
  let capped = false;

  if (CAPPED_SET.has(input.reason) && rawBites > 0) {
    const earnedSoFar = bitesEarnedOnDay(tx, input.userId, day);
    const remaining = Math.max(0, DAILY_CAP_BITES - earnedSoFar);
    if (input.reason === 'stamp') {
      const stampsSoFar = stampCountOnDay(tx, input.userId, day);
      creditedBites = stampsSoFar >= BITES_STAMPS_PER_DAY ? 0 : Math.min(rawBites, remaining);
    } else {
      creditedBites = Math.min(rawBites, remaining);
    }
    capped = creditedBites < rawBites;
  }

  const ids = createRuntimeIds(fixedClock(now));
  let appliedBites = 0;
  let appliedXp = 0;
  let inserted = false;

  if (rawBites > 0) {
    const res = tx
      .insert(ledger)
      .values({
        id: ids.next(),
        userId: input.userId,
        currency: 'bites',
        delta: creditedBites,
        reason: input.reason,
        refType: input.refType,
        refId: input.refId,
        day,
        capped,
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();
    if (res.changes > 0) {
      appliedBites = creditedBites;
      inserted = true;
    }
  }

  if (rawXp > 0) {
    const res = tx
      .insert(ledger)
      .values({
        id: ids.next(),
        userId: input.userId,
        currency: 'xp',
        delta: rawXp,
        reason: input.reason,
        refType: input.refType,
        refId: input.refId,
        day,
        capped: false,
        createdAt: now,
      })
      .onConflictDoNothing()
      .run();
    if (res.changes > 0) {
      appliedXp = rawXp;
      inserted = true;
    }
  }

  if (appliedBites !== 0 || appliedXp !== 0) {
    tx.update(profiles)
      .set({
        bitesBalance: sql`${profiles.bitesBalance} + ${appliedBites}`,
        totalXp: sql`${profiles.totalXp} + ${appliedXp}`,
      })
      .where(eq(profiles.userId, input.userId))
      .run();
  }

  return {
    bites: creditedBites,
    xp: rawXp,
    capped,
    duplicate: !inserted,
    day,
  };
}

export function earn(h: DbHandle, input: EarnInput): EarnResult {
  return h.db.transaction((tx) => earnInTx(tx, input), { behavior: 'immediate' });
}

export function bitesEarnedToday(h: DbHandle, userId: string, now: number): number {
  return bitesEarnedOnDay(h.db, userId, taipeiDay(now));
}

export function auditLedgerCaches(h: DbHandle): LedgerCacheMismatch[] {
  const rows = h.sqlite
    .prepare(
      `SELECT p.user_id AS userId,
              p.bites_balance AS bitesCache,
              p.total_xp AS xpCache,
              COALESCE(SUM(CASE WHEN l.currency = 'bites' THEN l.delta ELSE 0 END), 0) AS bitesSum,
              COALESCE(SUM(CASE WHEN l.currency = 'xp' THEN l.delta ELSE 0 END), 0) AS xpSum
         FROM profiles p
         LEFT JOIN ledger l ON l.user_id = p.user_id
        GROUP BY p.user_id`,
    )
    .all() as Array<{
    userId: string;
    bitesCache: number;
    xpCache: number;
    bitesSum: number;
    xpSum: number;
  }>;

  const mismatches: LedgerCacheMismatch[] = [];
  for (const row of rows) {
    if (row.bitesCache !== row.bitesSum) {
      mismatches.push({
        userId: row.userId,
        currency: 'bites',
        cache: row.bitesCache,
        sum: row.bitesSum,
      });
    }
    if (row.xpCache !== row.xpSum) {
      mismatches.push({
        userId: row.userId,
        currency: 'xp',
        cache: row.xpCache,
        sum: row.xpSum,
      });
    }
  }
  return mismatches;
}

export class InsufficientBitesError extends Error {
  constructor(message = 'insufficient bites') {
    super(message);
    this.name = 'InsufficientBitesError';
  }
}

export interface SpendInput {
  userId: string;
  amount: number;
  reason: 'purchase';
  refType: string;
  refId: string;
  now: number;
}

export function spendInTx(tx: Tx, input: SpendInput): { balance: number } {
  const now = Math.trunc(input.now);
  const amount = Math.trunc(input.amount);
  if (amount <= 0) {
    throw new InsufficientBitesError('spend amount must be positive');
  }

  const profile = tx
    .select({ bitesBalance: profiles.bitesBalance })
    .from(profiles)
    .where(eq(profiles.userId, input.userId))
    .all()[0];

  if (!profile || profile.bitesBalance < amount) {
    throw new InsufficientBitesError();
  }

  const ids = createRuntimeIds(fixedClock(now));
  const day = taipeiDay(now);

  tx.insert(ledger)
    .values({
      id: ids.next(),
      userId: input.userId,
      currency: 'bites',
      delta: -amount,
      reason: input.reason,
      refType: input.refType,
      refId: input.refId,
      day,
      capped: false,
      createdAt: now,
    })
    .run();

  tx.update(profiles)
    .set({
      bitesBalance: sql`${profiles.bitesBalance} - ${amount}`,
    })
    .where(eq(profiles.userId, input.userId))
    .run();

  return { balance: profile.bitesBalance - amount };
}
