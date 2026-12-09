import { ADMIN_ERRORS, type Clock } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { insertRow, validRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { PresenceStore } from '../presence/store';
import { EventHub } from '../realtime/hub';
import { banUser, unbanUser } from './users';

const BASE_TIME = Date.parse('2026-10-12T04:00:00Z');

function makeClock(now = BASE_TIME): Clock {
  return { now: () => now };
}

function seedUser(
  h: DbHandle,
  clock: Clock,
  opts: {
    role?: 'user' | 'admin';
    status?: 'active' | 'banned' | 'deleted';
    visibility?: 'anon' | 'count' | 'hidden';
  } = {},
): string {
  const ids = createRuntimeIds(clock);
  const userId = ids.next();
  const now = clock.now();
  insertRow(h.sqlite, 'users', {
    ...validRow('users', { userId }),
    role: opts.role ?? 'user',
    status: opts.status ?? 'active',
    created_at: now,
    adult_confirmed_at: now,
  });
  insertRow(h.sqlite, 'profiles', {
    ...validRow('profiles', { userId }),
    display_name: `User ${userId.slice(-4)}`,
    visibility: opts.visibility ?? 'anon',
    created_at: now,
    updated_at: now,
  });
  return userId;
}

function expectTrpc(fn: () => unknown, code: TRPCError['code'], message: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(TRPCError);
  expect((caught as TRPCError).code).toBe(code);
  expect((caught as TRPCError).message).toBe(message);
}

describe('banUser / unbanUser', () => {
  it('rejects banning a deleted account with NOT_FOUND and keeps status deleted', () => {
    const h = createTestDb();
    try {
      const clock = makeClock();
      const adminId = seedUser(h, clock, { role: 'admin' });
      const deletedId = seedUser(h, clock, { status: 'deleted' });

      expectTrpc(
        () =>
          banUser(
            { h, hub: new EventHub({ clock }), presence: new PresenceStore({ clock }), clock },
            adminId,
            { userId: deletedId },
          ),
        'NOT_FOUND',
        ADMIN_ERRORS['not-found'],
      );

      const row = h.sqlite.prepare('SELECT status FROM users WHERE id = ?').get(deletedId) as {
        status: string;
      };
      expect(row.status).toBe('deleted');
    } finally {
      h.close();
    }
  });

  it('rejects unbanning an active user with not-banned', () => {
    const h = createTestDb();
    try {
      const clock = makeClock();
      const adminId = seedUser(h, clock, { role: 'admin' });
      const activeId = seedUser(h, clock, { status: 'active' });

      expectTrpc(
        () => unbanUser(h, clock, adminId, activeId),
        'BAD_REQUEST',
        ADMIN_ERRORS['not-banned'],
      );

      const row = h.sqlite.prepare('SELECT status FROM users WHERE id = ?').get(activeId) as {
        status: string;
      };
      expect(row.status).toBe('active');
    } finally {
      h.close();
    }
  });

  it('rejects unbanning a deleted account with not-banned and keeps status deleted', () => {
    const h = createTestDb();
    try {
      const clock = makeClock();
      const adminId = seedUser(h, clock, { role: 'admin' });
      const deletedId = seedUser(h, clock, { status: 'deleted' });

      expectTrpc(
        () => unbanUser(h, clock, adminId, deletedId),
        'BAD_REQUEST',
        ADMIN_ERRORS['not-banned'],
      );

      const row = h.sqlite.prepare('SELECT status FROM users WHERE id = ?').get(deletedId) as {
        status: string;
      };
      expect(row.status).toBe('deleted');
    } finally {
      h.close();
    }
  });

  it('ban then unban preserves profiles.visibility', () => {
    const h = createTestDb();
    try {
      const clock = makeClock();
      const adminId = seedUser(h, clock, { role: 'admin' });
      const userId = seedUser(h, clock, { visibility: 'count' });

      banUser(
        { h, hub: new EventHub({ clock }), presence: new PresenceStore({ clock }), clock },
        adminId,
        { userId },
      );

      const duringBan = h.sqlite
        .prepare('SELECT visibility FROM profiles WHERE user_id = ?')
        .get(userId) as { visibility: string };
      expect(duringBan.visibility).toBe('count');

      unbanUser(h, clock, adminId, userId);

      const afterUnban = h.sqlite
        .prepare('SELECT visibility FROM profiles WHERE user_id = ?')
        .get(userId) as { visibility: string };
      expect(afterUnban.visibility).toBe('count');
    } finally {
      h.close();
    }
  });
});
