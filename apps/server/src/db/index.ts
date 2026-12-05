import type Database from 'better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

/** A SQLite connection paired with its Drizzle handle. */
export interface DbHandle {
  sqlite: Database.Database;
  db: BetterSQLite3Database<Record<string, unknown>>;
  close(): void;
}

/** Opens (and creates) the database at `path`, setting the connection pragmas. */
export function openDb(path: string): DbHandle {
  void path;
  throw new Error('not implemented');
}

/** Applies every migration in `apps/server/drizzle/*` to `h`. */
export function migrateDb(h: DbHandle): void {
  void h;
  throw new Error('not implemented');
}

/** Opens an in-memory database and migrates it. */
export function createTestDb(): DbHandle {
  throw new Error('not implemented');
}

/** Deletes `path` (and its -wal/-shm sidecars), migrates, then seeds. */
export function resetDb(path: string, opts?: { seed?: 'none' | 'base' | 'parity' }): void {
  void path;
  void opts;
  throw new Error('not implemented');
}
