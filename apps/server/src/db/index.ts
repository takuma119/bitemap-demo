import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { seedBase } from '../seed/base';
import { seedMock } from '../seed/mock';
import { seedParity } from '../seed/parity';
import * as schema from './schema';

/** A SQLite connection paired with its Drizzle handle. */
export interface DbHandle {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  close(): void;
}

/**
 * `apps/server/drizzle`, resolved from this module. Under `tsx` the module is
 * `src/db/index.ts` (`../../drizzle`); the bundle is `dist/index.js`, with the
 * migrations copied to `dist/drizzle` by `build.mjs` (`../drizzle` also covers
 * running the bundle in place without the copy).
 */
function resolveMigrationsFolder(): string {
  const candidates = [
    fileURLToPath(new URL('../../drizzle', import.meta.url)),
    fileURLToPath(new URL('../drizzle', import.meta.url)),
    fileURLToPath(new URL('drizzle', import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (existsSync(`${candidate}/meta/_journal.json`)) return candidate;
  }
  throw new Error(`drizzle migrations not found (looked in ${candidates.join(', ')})`);
}

/** Opens (and creates) the database at `path`, setting the connection pragmas. */
export function openDb(path: string): DbHandle {
  const sqlite = new Database(path);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  // WAL needs a real file; an in-memory database reports "memory" instead.
  if (path !== ':memory:') sqlite.pragma('journal_mode = WAL');

  const db = drizzle(sqlite, { schema });
  let closed = false;
  return {
    sqlite,
    db,
    close(): void {
      if (closed) return;
      closed = true;
      sqlite.close();
    },
  };
}

/** Applies every migration in `apps/server/drizzle/*` to `h`. */
export function migrateDb(h: DbHandle): void {
  migrate(h.db, { migrationsFolder: resolveMigrationsFolder() });
}

/** Opens an in-memory database and migrates it. */
export function createTestDb(): DbHandle {
  const handle = openDb(':memory:');
  migrateDb(handle);
  return handle;
}

/** Deletes `path` (and its -wal/-shm sidecars), migrates, then seeds. */
export function resetDb(
  path: string,
  opts?: { seed?: 'none' | 'base' | 'parity' | 'parity-friends' | 'mock' },
): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to reset the database while NODE_ENV=production');
  }

  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${path}${suffix}`, { force: true });
  }

  const handle = openDb(path);
  try {
    migrateDb(handle);
    const seed = opts?.seed ?? 'base';
    if (seed === 'base' || seed === 'parity' || seed === 'parity-friends' || seed === 'mock') {
      seedBase(handle);
    }
    if (seed === 'parity' || seed === 'parity-friends') {
      // `parity-friends` adds the WP3.5 friends parity rows on top of the
      // seven-person v5 world the committed seed test reproduces.
      seedParity(handle, { friends: seed === 'parity-friends' });
    }
    if (seed === 'mock') seedMock(handle, { now: Date.now() });
  } finally {
    handle.close();
  }
}
