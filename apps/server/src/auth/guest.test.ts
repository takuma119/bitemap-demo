import { GUEST_LINK_TTL_AFTER_MEET_MS, GUEST_TOKEN_BYTES, createFakeClock } from '@bitemap/shared';
import { initTRPC } from '@trpc/server';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import type { MealState } from '../db/enums';
import { createMeal, createUser, insertRow, validRow } from '../db/test-fixtures';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import type { Context } from '../trpc/context';
import { guestOrUserProcedure, router } from '../trpc/init';
import { newGuestToken, resolveGuest } from './guest';

const NOW = 1_800_000_000_000;

interface GuestRig {
  h: DbHandle;
  mealId: string;
  guestId: string;
  token: string;
  tokenHash: string;
}

const rigs: GuestRig[] = [];
const callerDbs: DbHandle[] = [];

afterEach(() => {
  for (const rig of rigs) rig.h.close();
  rigs.length = 0;
  for (const h of callerDbs) h.close();
  callerDbs.length = 0;
});

function makeGuest(opts: { state?: MealState; meetAt?: number } = {}): GuestRig {
  const h = createTestDb();
  const hostId = createUser(h.sqlite);
  const mealId = createMeal(h.sqlite, hostId);
  h.sqlite
    .prepare('UPDATE meals SET state = ?, meet_at = ? WHERE id = ?')
    .run(opts.state ?? 'choosing', opts.meetAt ?? NOW, mealId);
  const guestId = randomUUID();
  const { token, tokenHash } = newGuestToken();
  insertRow(h.sqlite, 'meal_guests', {
    ...validRow('meal_guests', { mealId, guestId }),
    token_hash: tokenHash,
  });
  const rig: GuestRig = { h, mealId, guestId, token, tokenHash };
  rigs.push(rig);
  return rig;
}

describe('newGuestToken', () => {
  it('returns GUEST_TOKEN_BYTES of base64url plus its sha256 hex', () => {
    const { token, tokenHash } = newGuestToken();

    expect(GUEST_TOKEN_BYTES).toBe(24);
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(newGuestToken().token).not.toBe(token);
  });
});

describe('resolveGuest', () => {
  it('resolves a live guest token to its guest and meal', () => {
    const rig = makeGuest();

    expect(resolveGuest(rig.h, rig.token, NOW)).toEqual({
      guestId: rig.guestId,
      mealId: rig.mealId,
    });
  });

  it('accepts just before meet_at + TTL and rejects at the exact boundary', () => {
    const rig = makeGuest({ meetAt: NOW });
    const deadline = NOW + GUEST_LINK_TTL_AFTER_MEET_MS;

    expect(resolveGuest(rig.h, rig.token, deadline - 1)).not.toBeNull();
    expect(resolveGuest(rig.h, rig.token, deadline)).toBeNull();
  });

  it.each(['choosing', 'decided'] as const)('works while the meal is %s', (state) => {
    const rig = makeGuest({ state });
    expect(resolveGuest(rig.h, rig.token, NOW)).not.toBeNull();
  });

  it.each(['done', 'expired', 'cancelled'] as const)(
    'returns null while the meal is %s',
    (state) => {
      const rig = makeGuest({ state });
      expect(resolveGuest(rig.h, rig.token, NOW)).toBeNull();
    },
  );

  it('returns null for an unknown token', () => {
    const rig = makeGuest();
    expect(resolveGuest(rig.h, 'not-a-token', NOW)).toBeNull();
  });
});

describe('guestOrUserProcedure', () => {
  const testRouter = router({
    who: guestOrUserProcedure.query(({ ctx }) => ({ userId: ctx.userId, guest: ctx.guest })),
  });
  const callerFactory = initTRPC.context<Context>().create();
  const createCaller = callerFactory.createCallerFactory(testRouter);

  function makeContext(overrides: Partial<Context> = {}): Context {
    const h = createTestDb();
    callerDbs.push(h);
    const clock = createFakeClock(NOW);
    const context: Context = {
      userId: null,
      guest: null,
      ip: '127.0.0.1',
      req: {} as Context['req'],
      res: {} as Context['res'],
      hub: new EventHub({ clock }),
      h,
      presence: new PresenceStore({ clock }),
      clock,
      ...overrides,
    };
    return context;
  }

  it('rejects an anonymous caller with UNAUTHORIZED', async () => {
    const caller = createCaller(makeContext());

    await expect(caller.who()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('lets a guest-only caller through', async () => {
    const guest = { guestId: 'guest-1', mealId: 'meal-1' };
    const caller = createCaller(makeContext({ guest }));

    await expect(caller.who()).resolves.toEqual({ userId: null, guest });
  });

  it('lets a signed-in user through', async () => {
    const caller = createCaller(makeContext({ userId: 'user-1' }));

    await expect(caller.who()).resolves.toEqual({ userId: 'user-1', guest: null });
  });
});
