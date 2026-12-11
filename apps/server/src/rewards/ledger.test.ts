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
  DAY_MS,
  FIRST_VISIT_BITES,
  FIRST_VISIT_XP,
  LEVEL_UP_BITES,
  STAMP_BITES,
  STAMP_COMMENT_BITES,
  STAMP_COMMENT_XP,
  STAMP_XP,
  WELCOME_BITES,
  addDays,
  taipeiDay,
  taipeiTimeAt,
} from '@bitemap/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { migrateDb, openDb } from '../db';
import { createJobRunner } from '../jobs/runner';
import {
  LEDGER_AUDIT_JOB_KIND,
  registerLedgerAuditJob,
  scheduleNextLedgerAudit,
} from './audit-job';
import {
  CAPPED_REASONS,
  auditLedgerCaches,
  bitesEarnedToday,
  earn,
  earnInTx,
  type EarnInput,
  type EarnReason,
  type EarnResult,
} from './ledger';
import {
  BASE_NOW,
  createMutableClock,
  createRewardsRig,
  createRewardsUser,
  mulberry32,
  readCaches,
  readLedgerRows,
} from './rewards-rig.fixture';

const rig = createRewardsRig();
const tempDirs: string[] = [];

afterAll(() => {
  rig.closeAll();
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

const ALL_REASONS: readonly EarnReason[] = [
  'stamp',
  'first_visit',
  'comment',
  'chengju',
  'checkin',
  'contribution',
  'levelup',
  'welcome',
];

const CAPPED_SET = new Set<EarnReason>(CAPPED_REASONS);

function expectedAmounts(reason: EarnReason, streakIndex?: number): { bites: number; xp: number } {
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

describe('rewards ledger (§12.1–§12.3)', () => {
  it('enforces idempotency on (user, currency, reason, refType, refId), including after cap', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    const first = earn(h, {
      userId,
      reason: 'chengju',
      refType: 'meal',
      refId: 'meal-1',
      now: BASE_NOW,
    });
    expect(first).toEqual({
      bites: CHENGJU_BITES,
      xp: CHENGJU_XP,
      capped: false,
      duplicate: false,
      day: taipeiDay(BASE_NOW),
    });

    const dup = earn(h, {
      userId,
      reason: 'chengju',
      refType: 'meal',
      refId: 'meal-1',
      now: BASE_NOW + 1_000,
    });
    expect(dup).toEqual({
      bites: CHENGJU_BITES,
      xp: CHENGJU_XP,
      capped: false,
      duplicate: true,
      day: taipeiDay(BASE_NOW),
    });
    expect(readCaches(h, userId)).toEqual({ bitesBalance: CHENGJU_BITES, totalXp: CHENGJU_XP });
    expect(readLedgerRows(h, userId)).toHaveLength(2);

    // Reach the daily cap with other refs.
    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'meal-2', now: BASE_NOW + 2_000 });
    earn(h, {
      userId,
      reason: 'stamp',
      refType: 'visit',
      refId: 'visit-1',
      now: BASE_NOW + 3_000,
    });
    expect(bitesEarnedToday(h, userId, BASE_NOW + 3_000)).toBe(DAILY_CAP_BITES);

    // Repeating meal-1 after cap is reached is still a duplicate with original amounts.
    const dupAfterCap = earn(h, {
      userId,
      reason: 'chengju',
      refType: 'meal',
      refId: 'meal-1',
      now: BASE_NOW + 4_000,
    });
    expect(dupAfterCap).toEqual({
      bites: CHENGJU_BITES,
      xp: CHENGJU_XP,
      capped: false,
      duplicate: true,
      day: taipeiDay(BASE_NOW),
    });

    // Different refType / reason / refId writes new rows.
    const diffReason = earn(h, {
      userId,
      reason: 'first_visit',
      refType: 'meal',
      refId: 'meal-1',
      now: BASE_NOW + 5_000,
    });
    expect(diffReason.duplicate).toBe(false);
    expect(diffReason.bites).toBe(0);
    expect(diffReason.xp).toBe(FIRST_VISIT_XP);
    expect(diffReason.capped).toBe(true);
  });

  it('credits cap remainder then 0 with capped=1 while keeping XP uncapped', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    const r1 = earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'm1', now: BASE_NOW });
    const r2 = earn(h, {
      userId,
      reason: 'chengju',
      refType: 'meal',
      refId: 'm2',
      now: BASE_NOW + 1,
    });
    const r3 = earn(h, {
      userId,
      reason: 'stamp',
      refType: 'visit',
      refId: 'v1',
      now: BASE_NOW + 2,
    });
    const r4 = earn(h, {
      userId,
      reason: 'comment',
      refType: 'visit',
      refId: 'v1',
      now: BASE_NOW + 3,
    });

    expect(r1).toMatchObject({ bites: 40, xp: 40, capped: false, duplicate: false });
    expect(r2).toMatchObject({ bites: 40, xp: 40, capped: false, duplicate: false });
    expect(r3).toMatchObject({ bites: 20, xp: 30, capped: true, duplicate: false });
    expect(r4).toMatchObject({ bites: 0, xp: 5, capped: true, duplicate: false });

    expect(bitesEarnedToday(h, userId, BASE_NOW + 3)).toBe(DAILY_CAP_BITES);
    expect(readCaches(h, userId)).toEqual({
      bitesBalance: DAILY_CAP_BITES,
      totalXp: CHENGJU_XP * 2 + STAMP_XP + STAMP_COMMENT_XP,
    });

    const rows = readLedgerRows(h, userId);
    const commentBites = rows.find((r) => r.reason === 'comment' && r.currency === 'bites');
    expect(commentBites).toBeDefined();
    expect(commentBites?.delta).toBe(0);
    expect(commentBites?.capped).toBe(1);

    const xpRows = rows.filter((r) => r.currency === 'xp');
    expect(xpRows.every((r) => r.capped === 0)).toBe(true);
  });

  it('keeps levelup and welcome outside the daily cap and writes no XP row for them', () => {
    const h = rig.makeDb();
    const userA = createRewardsUser(h);
    const userB = createRewardsUser(h);

    // User A: hit cap first, then levelup & welcome still pay full.
    earn(h, { userId: userA, reason: 'chengju', refType: 'meal', refId: 'a1', now: BASE_NOW });
    earn(h, { userId: userA, reason: 'chengju', refType: 'meal', refId: 'a2', now: BASE_NOW + 1 });
    earn(h, { userId: userA, reason: 'chengju', refType: 'meal', refId: 'a3', now: BASE_NOW + 2 });
    expect(bitesEarnedToday(h, userA, BASE_NOW + 2)).toBe(DAILY_CAP_BITES);

    const lvl = earn(h, {
      userId: userA,
      reason: 'levelup',
      refType: 'level',
      refId: '2',
      now: BASE_NOW + 3,
    });
    const wel = earn(h, {
      userId: userA,
      reason: 'welcome',
      refType: 'onboarding',
      refId: userA,
      now: BASE_NOW + 4,
    });
    expect(lvl).toMatchObject({ bites: LEVEL_UP_BITES, xp: 0, capped: false, duplicate: false });
    expect(wel).toMatchObject({ bites: WELCOME_BITES, xp: 0, capped: false, duplicate: false });
    expect(bitesEarnedToday(h, userA, BASE_NOW + 4)).toBe(DAILY_CAP_BITES);
    expect(readCaches(h, userA).bitesBalance).toBe(
      DAILY_CAP_BITES + LEVEL_UP_BITES + WELCOME_BITES,
    );

    const aXpReasons = readLedgerRows(h, userA)
      .filter((r) => r.currency === 'xp')
      .map((r) => r.reason);
    expect(aXpReasons).not.toContain('levelup');
    expect(aXpReasons).not.toContain('welcome');

    // User B: welcome first does not shrink today's cap remainder.
    earn(h, {
      userId: userB,
      reason: 'welcome',
      refType: 'onboarding',
      refId: userB,
      now: BASE_NOW,
    });
    expect(bitesEarnedToday(h, userB, BASE_NOW)).toBe(0);
    const afterWelcome = earn(h, {
      userId: userB,
      reason: 'chengju',
      refType: 'meal',
      refId: 'b1',
      now: BASE_NOW + 1,
    });
    expect(afterWelcome).toMatchObject({ bites: CHENGJU_BITES, xp: CHENGJU_XP, capped: false });
    expect(bitesEarnedToday(h, userB, BASE_NOW + 1)).toBe(CHENGJU_BITES);
    expect(readCaches(h, userB).bitesBalance).toBe(WELCOME_BITES + CHENGJU_BITES);
  });

  it('awards 0 bites and full XP on the 5th stamp of a Taipei day', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    const results: EarnResult[] = [];
    for (let i = 1; i <= BITES_STAMPS_PER_DAY + 1; i += 1) {
      results.push(
        earn(h, {
          userId,
          reason: 'stamp',
          refType: 'visit',
          refId: `v-${i}`,
          now: BASE_NOW + i,
        }),
      );
    }

    const fifth = results[BITES_STAMPS_PER_DAY]!;
    expect(fifth.bites).toBe(0);
    expect(fifth.xp).toBe(STAMP_XP);
    expect(fifth.capped).toBe(true);
    expect(fifth.duplicate).toBe(false);
    expect(bitesEarnedToday(h, userId, BASE_NOW + 10)).toBe(DAILY_CAP_BITES);
    expect(readCaches(h, userId).totalXp).toBe(STAMP_XP * (BITES_STAMPS_PER_DAY + 1));
  });

  it('splits days at the Taipei midnight boundary (15:59:59.999Z vs 16:00:00.000Z)', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    const beforeMidnight = Date.parse('2026-12-07T15:59:59.999Z');
    const atMidnight = Date.parse('2026-12-07T16:00:00.000Z');
    expect(taipeiDay(beforeMidnight)).toBe('2026-12-07');
    expect(taipeiDay(atMidnight)).toBe('2026-12-08');

    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'd1-1', now: beforeMidnight });
    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'd1-2', now: beforeMidnight });
    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'd1-3', now: beforeMidnight });
    expect(bitesEarnedToday(h, userId, beforeMidnight)).toBe(DAILY_CAP_BITES);

    const nextDay = earn(h, {
      userId,
      reason: 'chengju',
      refType: 'meal',
      refId: 'd2-1',
      now: atMidnight,
    });
    expect(nextDay).toEqual({
      bites: CHENGJU_BITES,
      xp: CHENGJU_XP,
      capped: false,
      duplicate: false,
      day: '2026-12-08',
    });
    expect(bitesEarnedToday(h, userId, atMidnight)).toBe(CHENGJU_BITES);
    expect(bitesEarnedToday(h, userId, beforeMidnight)).toBe(DAILY_CAP_BITES);
  });

  it('rolls back earnInTx when the surrounding transaction throws', () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    expect(() =>
      h.db.transaction((tx) => {
        earnInTx(tx, {
          userId,
          reason: 'chengju',
          refType: 'meal',
          refId: 'rollback-1',
          now: BASE_NOW,
        });
        throw new Error('boom');
      }),
    ).toThrow('boom');

    expect(readLedgerRows(h, userId)).toHaveLength(0);
    expect(readCaches(h, userId)).toEqual({ bitesBalance: 0, totalXp: 0 });
  });

  it('matches the reference oracle across 250 randomized earn calls', () => {
    const h = rig.makeDb();
    const users = [createRewardsUser(h), createRewardsUser(h), createRewardsUser(h)];
    const rng = mulberry32(0x5eeda11);

    // Reference model state.
    interface RefRow {
      userId: string;
      currency: 'bites' | 'xp';
      delta: number;
      reason: EarnReason;
      refType: string;
      refId: string;
      day: string;
      capped: boolean;
    }
    const refRows = new Map<string, RefRow>();
    const refBitesCache = new Map<string, number>(users.map((u) => [u, 0]));
    const refXpCache = new Map<string, number>(users.map((u) => [u, 0]));
    const refToday = new Map<string, number>(); // `${userId}|${day}` -> capped bites today
    const refStampsToday = new Map<string, number>(); // `${userId}|${day}` -> stamp count today
    const seenInputs: EarnInput[] = [];

    const rowKey = (
      userId: string,
      currency: 'bites' | 'xp',
      reason: EarnReason,
      refType: string,
      refId: string,
    ) => `${userId}|${currency}|${reason}|${refType}|${refId}`;

    function oracleEarn(input: EarnInput): EarnResult {
      const day = taipeiDay(input.now);
      const { bites: rawBites, xp: rawXp } = expectedAmounts(input.reason, input.streakIndex);
      const bitesKey = rowKey(input.userId, 'bites', input.reason, input.refType, input.refId);
      const xpKey = rowKey(input.userId, 'xp', input.reason, input.refType, input.refId);

      const existingBites = refRows.get(bitesKey);
      const existingXp = refRows.get(xpKey);
      if (existingBites !== undefined || existingXp !== undefined) {
        return {
          bites: existingBites?.delta ?? 0,
          xp: existingXp?.delta ?? 0,
          capped: existingBites?.capped ?? false,
          duplicate: true,
          day: existingBites?.day ?? existingXp?.day ?? day,
        };
      }

      const dayKey = `${input.userId}|${day}`;
      let creditedBites = rawBites;
      let capped = false;
      if (CAPPED_SET.has(input.reason)) {
        const earnedSoFar = refToday.get(dayKey) ?? 0;
        const remaining = Math.max(0, DAILY_CAP_BITES - earnedSoFar);
        if (input.reason === 'stamp') {
          const stampsSoFar = refStampsToday.get(dayKey) ?? 0;
          if (stampsSoFar >= BITES_STAMPS_PER_DAY) {
            creditedBites = 0;
          } else {
            creditedBites = Math.min(rawBites, remaining);
          }
          refStampsToday.set(dayKey, stampsSoFar + 1);
        } else {
          creditedBites = Math.min(rawBites, remaining);
        }
        capped = creditedBites < rawBites;
        refToday.set(dayKey, earnedSoFar + creditedBites);
      }

      if (rawBites > 0) {
        refRows.set(bitesKey, {
          userId: input.userId,
          currency: 'bites',
          delta: creditedBites,
          reason: input.reason,
          refType: input.refType,
          refId: input.refId,
          day,
          capped,
        });
        refBitesCache.set(input.userId, (refBitesCache.get(input.userId) ?? 0) + creditedBites);
      }
      if (rawXp > 0) {
        refRows.set(xpKey, {
          userId: input.userId,
          currency: 'xp',
          delta: rawXp,
          reason: input.reason,
          refType: input.refType,
          refId: input.refId,
          day,
          capped: false,
        });
        refXpCache.set(input.userId, (refXpCache.get(input.userId) ?? 0) + rawXp);
      }

      return {
        bites: creditedBites,
        xp: rawXp,
        capped,
        duplicate: false,
        day,
      };
    }

    // Build 250 monotonic timestamps spanning 5 Taipei days including midnight boundaries.
    const CALLS = 250;
    const PER_DAY = CALLS / 5;
    const startTs = Date.parse('2026-12-07T00:00:00+08:00');
    const totalSpanMs = 5 * DAY_MS;
    let cursorTs = startTs;

    for (let i = 0; i < CALLS; i += 1) {
      // Advance monotonically, occasionally snapping right around Taipei midnight.
      if (i % PER_DAY === PER_DAY - 1) {
        const dayIndex = Math.floor(i / PER_DAY);
        const midnight = startTs + (dayIndex + 1) * DAY_MS;
        cursorTs = Math.max(cursorTs, midnight - 1);
      } else if (i % PER_DAY === 0 && i > 0) {
        const dayIndex = Math.floor(i / PER_DAY);
        const midnight = startTs + dayIndex * DAY_MS;
        cursorTs = Math.max(cursorTs, midnight);
      } else {
        const maxStep = Math.max(1, Math.floor((totalSpanMs / CALLS) * 1.6));
        cursorTs += Math.floor(rng() * maxStep);
      }

      let input: EarnInput;
      if (seenInputs.length > 0 && rng() < 0.1) {
        const prev = seenInputs[Math.floor(rng() * seenInputs.length)]!;
        input = { ...prev, now: cursorTs };
      } else {
        const userId = users[Math.floor(rng() * users.length)]!;
        const reason = ALL_REASONS[Math.floor(rng() * ALL_REASONS.length)]!;
        const streakIndex =
          reason === 'checkin' ? Math.floor(rng() * CHECKIN_STREAK_MAX) + 1 : undefined;
        input = {
          userId,
          reason,
          refType: reason,
          refId: `ref-${i}`,
          now: cursorTs,
          ...(streakIndex !== undefined ? { streakIndex } : {}),
        };
        seenInputs.push(input);
      }

      const expected = oracleEarn(input);
      const actual = earn(h, input);
      expect(actual).toEqual(expected);
    }

    // Compare every ledger row, every cache, and bitesEarnedToday per (user, day).
    const allDbRows = users.flatMap((u) => readLedgerRows(h, u));
    expect(allDbRows).toHaveLength(refRows.size);
    for (const row of allDbRows) {
      const key = rowKey(
        row.user_id,
        row.currency,
        row.reason as EarnReason,
        row.ref_type,
        row.ref_id,
      );
      const expected = refRows.get(key);
      expect(expected).toBeDefined();
      expect(row.delta).toBe(expected?.delta);
      expect(row.day).toBe(expected?.day);
      expect(row.capped === 1).toBe(expected?.capped);
    }

    for (const u of users) {
      expect(readCaches(h, u)).toEqual({
        bitesBalance: refBitesCache.get(u),
        totalXp: refXpCache.get(u),
      });
      for (let d = 0; d < 5; d += 1) {
        const dayTs = startTs + d * DAY_MS + 12 * 3_600_000;
        const dayStr = taipeiDay(dayTs);
        expect(bitesEarnedToday(h, u, dayTs)).toBe(refToday.get(`${u}|${dayStr}`) ?? 0);
      }
    }

    expect(auditLedgerCaches(h)).toEqual([]);
  });

  it('keeps cap and idempotency exact under concurrent earns and across two DbHandles', async () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    // 25 parallel distinct chengju earns.
    const distinctResults = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        Promise.resolve().then(() =>
          earn(h, {
            userId,
            reason: 'chengju',
            refType: 'meal',
            refId: `par-${i}`,
            now: BASE_NOW + i,
          }),
        ),
      ),
    );
    expect(bitesEarnedToday(h, userId, BASE_NOW + 30)).toBe(DAILY_CAP_BITES);
    const bitesDeltas = distinctResults.map((r) => r.bites).sort((a, b) => b - a);
    expect(bitesDeltas.slice(0, 3)).toEqual([40, 40, 20]);
    expect(bitesDeltas.slice(3)).toEqual(Array(22).fill(0));
    expect(readCaches(h, userId)).toEqual({
      bitesBalance: DAILY_CAP_BITES,
      totalXp: 25 * CHENGJU_XP,
    });

    // 10 parallel identical refs -> one bites row, one xp row.
    const dupUser = createRewardsUser(h);
    const dupResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        Promise.resolve().then(() =>
          earn(h, {
            userId: dupUser,
            reason: 'chengju',
            refType: 'meal',
            refId: 'same-ref',
            now: BASE_NOW,
          }),
        ),
      ),
    );
    expect(dupResults.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(dupResults.filter((r) => r.duplicate)).toHaveLength(9);
    expect(readLedgerRows(h, dupUser)).toHaveLength(2);
    expect(readCaches(h, dupUser)).toEqual({ bitesBalance: CHENGJU_BITES, totalXp: CHENGJU_XP });

    // Two DbHandles opened on the same SQLite file, alternating calls.
    const dir = mkdtempSync(join(tmpdir(), 'bitemap-ledger-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'ledger.db');
    const h1 = openDb(dbPath);
    migrateDb(h1);
    const h2 = openDb(dbPath);
    try {
      const fileUser = createRewardsUser(h1);
      for (let i = 0; i < 10; i += 1) {
        const handle = i % 2 === 0 ? h1 : h2;
        earn(handle, {
          userId: fileUser,
          reason: 'chengju',
          refType: 'meal',
          refId: `file-${i}`,
          now: BASE_NOW + i,
        });
      }
      expect(bitesEarnedToday(h1, fileUser, BASE_NOW + 20)).toBe(DAILY_CAP_BITES);
      expect(bitesEarnedToday(h2, fileUser, BASE_NOW + 20)).toBe(DAILY_CAP_BITES);
      expect(readCaches(h1, fileUser)).toEqual({
        bitesBalance: DAILY_CAP_BITES,
        totalXp: 10 * CHENGJU_XP,
      });
      expect(auditLedgerCaches(h2)).toEqual([]);
    } finally {
      h1.close();
      h2.close();
    }
  });

  it('audits ledger caches and schedules the nightly 04:00 Taipei audit job with dedupe', async () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);

    earn(h, { userId, reason: 'chengju', refType: 'meal', refId: 'a1', now: BASE_NOW });
    expect(auditLedgerCaches(h)).toEqual([]);

    // Corrupt bites_balance by +7.
    h.sqlite
      .prepare('UPDATE profiles SET bites_balance = bites_balance + 7 WHERE user_id = ?')
      .run(userId);
    expect(auditLedgerCaches(h)).toEqual([
      {
        userId,
        currency: 'bites',
        cache: CHENGJU_BITES + 7,
        sum: CHENGJU_BITES,
      },
    ]);

    // Nightly job queued for next 04:00 Taipei, deduped by ledger.audit:<day>, logs without editing.
    const clock = createMutableClock(Date.parse('2026-12-07T10:00:00+08:00'));
    const warn = vi.fn();
    const runner = createJobRunner({ h, clock, log: { warn } });
    registerLedgerAuditJob(runner, { h, clock, log: { warn } });

    const jobId1 = scheduleNextLedgerAudit(runner, clock.now());
    const jobId2 = scheduleNextLedgerAudit(runner, clock.now() + 60_000);
    expect(jobId2).toBe(jobId1);

    const expectedDay = addDays('2026-12-07', 1);
    const expectedRunAt = taipeiTimeAt(expectedDay, 4 * 60);
    const jobRow = h.sqlite
      .prepare('SELECT kind, run_at, dedupe_key, status FROM jobs WHERE id = ?')
      .get(jobId1) as { kind: string; run_at: number; dedupe_key: string; status: string };
    expect(jobRow).toEqual({
      kind: LEDGER_AUDIT_JOB_KIND,
      run_at: expectedRunAt,
      dedupe_key: `${LEDGER_AUDIT_JOB_KIND}:${expectedDay}`,
      status: 'pending',
    });

    // Advance to 04:00 Taipei and run due jobs -> logs mismatch, never edits balance.
    clock.set(expectedRunAt);
    const ran = await runner.runDue();
    expect(ran).toBe(1);
    expect(warn).toHaveBeenCalled();
    expect(readCaches(h, userId).bitesBalance).toBe(CHENGJU_BITES + 7);
  });
});
