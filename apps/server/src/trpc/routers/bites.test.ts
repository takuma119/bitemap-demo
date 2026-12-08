import { CHECKIN_BITES, CHENGJU_BITES, DAILY_CAP_BITES, taipeiDay } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { afterAll, describe, expect, it } from 'vitest';

import { createRuntimeIds } from '../../ids';
import { earn } from '../../rewards/ledger';
import {
  BASE_NOW,
  createCaller,
  createMutableClock,
  createRewardsRig,
  createRewardsUser,
  readCheckinRows,
  readLedgerRows,
} from '../../rewards/rewards-rig.fixture';

const rig = createRewardsRig();

afterAll(() => {
  rig.closeAll();
});

describe('bites tRPC router', () => {
  it('rejects anonymous and guest callers with UNAUTHORIZED on all three procedures', async () => {
    const h = rig.makeDb();
    const anon = createCaller(h, { userId: null, guest: null });
    const guest = createCaller(h, {
      userId: null,
      guest: { guestId: 'guest-1', mealId: 'meal-1' },
    });

    for (const caller of [anon, guest]) {
      await expect(caller.bites.summary()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
      await expect(caller.bites.checkIn()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
      await expect(caller.bites.ledger()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      } satisfies Partial<TRPCError>);
    }
  });

  it('handles 10 parallel bites.checkIn calls with exactly one credit and one checkins row', async () => {
    const h = rig.makeDb();
    const userId = createRewardsUser(h);
    const caller = createCaller(h, { userId });

    const results = await Promise.all(Array.from({ length: 10 }, () => caller.bites.checkIn()));

    const fresh = results.filter((r) => !r.already);
    const repeats = results.filter((r) => r.already);
    expect(fresh).toHaveLength(1);
    expect(repeats).toHaveLength(9);
    expect(fresh[0]).toEqual({ credited: CHECKIN_BITES, streakIndex: 1, already: false });
    expect(repeats.every((r) => r.credited === 0 && r.streakIndex === 1)).toBe(true);

    expect(readCheckinRows(h, userId)).toHaveLength(1);
    const bitesRows = readLedgerRows(h, userId).filter(
      (r) => r.currency === 'bites' && r.reason === 'checkin',
    );
    expect(bitesRows).toHaveLength(1);
  });

  it('paginates own bites rows (20/20/5) newest first, stable across inserts, excluding other users and XP', async () => {
    const h = rig.makeDb();
    const clock = createMutableClock(BASE_NOW);
    const userA = createRewardsUser(h, clock);
    const userB = createRewardsUser(h, clock);
    const ids = createRuntimeIds(clock);

    // Insert 44 earn events + 1 negative purchase delta = 45 bites rows for userA.
    for (let i = 0; i < 44; i += 1) {
      clock.set(BASE_NOW + i * 1_000);
      earn(h, {
        userId: userA,
        reason: 'chengju',
        refType: 'meal',
        refId: `p-${i}`,
        now: clock.now(),
      });
    }
    clock.set(BASE_NOW + 44 * 1_000);
    const purchaseId = ids.next();
    h.sqlite
      .prepare(
        `INSERT INTO ledger (id, user_id, currency, delta, reason, ref_type, ref_id, day, capped, created_at)
         VALUES (?, ?, 'bites', -50, 'purchase', 'item', 'hat:ramen', ?, 0, ?)`,
      )
      .run(purchaseId, userA, taipeiDay(clock.now()), clock.now());

    // Also insert rows for userB to verify isolation.
    earn(h, {
      userId: userB,
      reason: 'chengju',
      refType: 'meal',
      refId: 'other-user',
      now: clock.now(),
    });

    const callerA = createCaller(h, { userId: userA, clock });

    const page1 = await callerA.bites.ledger({ limit: 20 });
    expect(page1.items).toHaveLength(20);
    expect(page1.nextCursor).not.toBeNull();
    // Newest row is the negative purchase delta.
    expect(page1.items[0]?.id).toBe(purchaseId);
    expect(page1.items[0]?.delta).toBe(-50);

    // Insert a brand-new row between page 1 and page 2: keyset cursor must not shift page 2.
    clock.set(BASE_NOW + 100 * 1_000);
    earn(h, {
      userId: userA,
      reason: 'levelup',
      refType: 'level',
      refId: '99',
      now: clock.now(),
    });

    const page2 = await callerA.bites.ledger({ cursor: page1.nextCursor!, limit: 20 });
    expect(page2.items).toHaveLength(20);
    expect(page2.nextCursor).not.toBeNull();

    const page3 = await callerA.bites.ledger({ cursor: page2.nextCursor!, limit: 20 });
    expect(page3.items).toHaveLength(5);
    expect(page3.nextCursor).toBeNull();

    const collected = [...page1.items, ...page2.items, ...page3.items];
    expect(collected).toHaveLength(45);
    // No duplicates, strictly ordered by (createdAt desc, id desc).
    const seenIds = new Set(collected.map((x) => x.id));
    expect(seenIds.size).toBe(45);
    for (let i = 1; i < collected.length; i += 1) {
      const prev = collected[i - 1]!;
      const curr = collected[i]!;
      const ordered =
        prev.createdAt > curr.createdAt || (prev.createdAt === curr.createdAt && prev.id > curr.id);
      expect(ordered).toBe(true);
    }

    // Verify summary reflects exact daily cap after the 44 chengju earns.
    const summary = await callerA.bites.summary();
    expect(summary.today).toBe(DAILY_CAP_BITES);
    expect(summary.cap).toBe(DAILY_CAP_BITES);
    expect(CHENGJU_BITES).toBeGreaterThan(0);
  });
});
