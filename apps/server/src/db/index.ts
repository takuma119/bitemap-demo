import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { seedBase } from '../seed/base';
import { seedParity } from '../seed/parity';
import * as schema from './schema';

/** A SQLite connection paired with its Drizzle handle. */
export interface DbHandle {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  close(): void;
}

/** `apps/server/drizzle`, resolved relative to this package (not the cwd). */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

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
  migrate(h.db, { migrationsFolder: MIGRATIONS_FOLDER });
}

/** Opens an in-memory database and migrates it. */
export function createTestDb(): DbHandle {
  const handle = openDb(':memory:');
  migrateDb(handle);
  return handle;
}

/** Deletes `path` (and its -wal/-shm sidecars), migrates, then seeds. */
export function resetDb(path: string, opts?: { seed?: 'none' | 'base' | 'parity' }): void {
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
    if (seed === 'base' || seed === 'parity') seedBase(handle);
    if (seed === 'parity') seedParity(handle);
  } finally {
    handle.close();
  }
}
