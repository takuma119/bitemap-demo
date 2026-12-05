import {
  DAY_MS,
  SESSION_EXTEND_MIN_INTERVAL_MS,
  SESSION_TTL_MS,
  createFakeClock,
  type FakeClock,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from '../db';
import { createUser } from '../db/test-fixtures';
import { DbSessionStore, hashSessionToken, type SessionLookup } from './session';

const NOW = 1_800_000_000_000;

interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  user_agent: string | null;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
}

interface Rig {
  h: DbHandle;
  clock: FakeClock;
  userId: string;
  store: DbSessionStore;
}

const rigs: Rig[] = [];

afterEach(() => {
  for (const rig of rigs) rig.h.close();
  rigs.length = 0;
});

function makeRig(): Rig {
  const h = createTestDb();
  const clock = createFakeClock(NOW);
  const userId = createUser(h.sqlite);
  const store = new DbSessionStore(h, clock);
  const rig: Rig = { h, clock, userId, store };
  rigs.push(rig);
  return rig;
}

function sessionRows(h: DbHandle): SessionRow[] {
  return h.sqlite
    .prepare('SELECT * FROM sessions ORDER BY created_at, rowid')
    .all() as SessionRow[];
}

function lookup(rig: Rig, token: string): SessionLookup | null {
  return rig.store.lookup(token);
}

describe('hashSessionToken', () => {
  it('is the lowercase sha256 hex of the token, deterministically', () => {
    const token = 'abc_DEF-123';
    expect(hashSessionToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(hashSessionToken(token));
    expect(hashSessionToken(token)).not.toBe(hashSessionToken(`${token}x`));
  });
});

describe('DbSessionStore.create', () => {
  it('returns a 43-char token once and stores only its hash with the clock times', () => {
    const rig = makeRig();

    const token = rig.store.create(rig.userId, { userAgent: 'vitest-agent' });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = sessionRows(rig.h);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row?.token_hash).toBe(hashSessionToken(token));
    expect(row?.user_id).toBe(rig.userId);
    expect(row?.created_at).toBe(NOW);
    expect(row?.last_seen_at).toBe(NOW);
    expect(row?.expires_at).toBe(NOW + SESSION_TTL_MS);
    expect(row?.user_agent).toBe('vitest-agent');
    for (const value of Object.values(row ?? {})) expect(String(value)).not.toContain(token);
  });

  it('leaves user_agent null when none is supplied and issues distinct tokens', () => {
    const rig = makeRig();

    const first = rig.store.create(rig.userId);
    const second = rig.store.create(rig.userId);

    expect(first).not.toBe(second);
    expect(sessionRows(rig.h).map((row) => row.user_agent)).toEqual([null, null]);
  });
});

describe('DbSessionStore.lookup', () => {
  it('returns null for an unknown token', () => {
    const rig = makeRig();
    expect(lookup(rig, 'unknown-token')).toBeNull();
  });

  it('returns the user and the stored expiry for a fresh session', () => {
    const rig = makeRig();
    const token = rig.store.create(rig.userId);

    const result = lookup(rig, token);
    expect(result).not.toBeNull();
    expect(result?.userId).toBe(rig.userId);
    expect(typeof result?.sessionId).toBe('string');
    expect(result?.expiresAt).toBe(NOW + SESSION_TTL_MS);
    expect(result?.refreshed).toBe(false);
  });

  it('accepts at expires_at - 1 ms and rejects at expires_at', () => {
    const live = makeRig();
    const liveToken = live.store.create(live.userId);
    live.clock.set(NOW + SESSION_TTL_MS - 1);
    expect(lookup(live, liveToken)).not.toBeNull();

    const dead = makeRig();
    const deadToken = dead.store.create(dead.userId);
    dead.clock.set(NOW + SESSION_TTL_MS);
    expect(lookup(dead, deadToken)).toBeNull();
  });

  it('does not extend at +59:59.999 but extends at +60:00.000', () => {
    const rig = makeRig();
    const token = rig.store.create(rig.userId);

    rig.clock.set(NOW + SESSION_EXTEND_MIN_INTERVAL_MS - 1);
    expect(lookup(rig, token)).toMatchObject({ refreshed: false });
    const untouched = sessionRows(rig.h)[0];
    expect(untouched?.last_seen_at).toBe(NOW);
    expect(untouched?.expires_at).toBe(NOW + SESSION_TTL_MS);

    rig.clock.set(NOW + SESSION_EXTEND_MIN_INTERVAL_MS);
    expect(lookup(rig, token)).toMatchObject({ refreshed: true });
    const rolled = sessionRows(rig.h)[0];
    expect(rolled?.last_seen_at).toBe(NOW + SESSION_EXTEND_MIN_INTERVAL_MS);
    expect(rolled?.expires_at).toBe(NOW + SESSION_EXTEND_MIN_INTERVAL_MS + SESSION_TTL_MS);
  });

  it.each(['banned', 'deleted'] as const)('returns null for a %s user', (status) => {
    const rig = makeRig();
    const token = rig.store.create(rig.userId);
    rig.h.sqlite.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, rig.userId);

    expect(lookup(rig, token)).toBeNull();
  });

  it('keeps a session touched every 29 days alive on day 90', () => {
    const rig = makeRig();
    const token = rig.store.create(rig.userId);

    for (let day = 1; day <= 3; day += 1) {
      rig.clock.advance(29 * DAY_MS);
      expect(lookup(rig, token)).not.toBeNull();
    }
    expect(rig.clock.now()).toBe(NOW + 87 * DAY_MS);
    rig.clock.advance(3 * DAY_MS);
    expect(lookup(rig, token)).not.toBeNull();
  });

  it('kills a session left idle for 30 days', () => {
    const rig = makeRig();
    const token = rig.store.create(rig.userId);
    rig.clock.advance(SESSION_TTL_MS);

    expect(lookup(rig, token)).toBeNull();
  });
});

describe('DbSessionStore.delete', () => {
  it('removes only the given session', () => {
    const rig = makeRig();
    const first = rig.store.create(rig.userId);
    const second = rig.store.create(rig.userId);

    rig.store.delete(first);

    expect(lookup(rig, first)).toBeNull();
    expect(lookup(rig, second)).not.toBeNull();
    expect(sessionRows(rig.h).map((row) => row.token_hash)).toEqual([hashSessionToken(second)]);
  });
});
