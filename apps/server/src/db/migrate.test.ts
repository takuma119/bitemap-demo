import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { migrateDb, openDb, resetDb, type DbHandle } from './index';
import {
  all,
  insertRow,
  num,
  parseSpecTables,
  REPO_ROOT,
  str,
  tableNames,
  validRow,
} from './test-fixtures';

const SPEC_TABLE_NAMES = parseSpecTables().map((table) => table.name);

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bitemap-migrate-'));
  return join(dir, 'test.db');
}

function expectSpecTables(h: DbHandle): void {
  const existing = new Set(tableNames(h.sqlite));
  for (const table of SPEC_TABLE_NAMES) {
    expect(existing, `missing table ${table}`).toContain(table);
  }
}

function schemaSnapshot(h: DbHandle): string {
  const objects = all(
    h.sqlite,
    'SELECT type, name, sql FROM sqlite_master ORDER BY type, name',
  ).map((row) => ({ type: str(row['type']), name: str(row['name']), sql: row['sql'] }));
  const version = num(all(h.sqlite, 'PRAGMA user_version')[0]?.['user_version'] ?? 0);
  return JSON.stringify({ objects, version });
}

interface CliResult {
  ok: boolean;
  status: number | null;
}

function runCli(args: string[], dbPath: string, extraEnv: NodeJS.ProcessEnv = {}): CliResult {
  try {
    execFileSync('pnpm', args, {
      cwd: REPO_ROOT,
      env: { ...process.env, DB_PATH: dbPath, ...extraEnv },
      stdio: 'pipe',
    });
    return { ok: true, status: 0 };
  } catch (error) {
    return { ok: false, status: (error as { status?: number | null }).status ?? null };
  }
}

describe('migrations', () => {
  it('migrates an empty database to every spec table', () => {
    const path = tempDbPath();
    const h = openDb(path);
    try {
      migrateDb(h);
      expectSpecTables(h);
    } finally {
      h.close();
    }
  });

  it('migrating twice changes nothing', () => {
    const path = tempDbPath();
    const h = openDb(path);
    try {
      migrateDb(h);
      const before = schemaSnapshot(h);
      migrateDb(h);
      expect(schemaSnapshot(h)).toBe(before);
    } finally {
      h.close();
    }
  });

  it('resetDb drops old data and stale WAL sidecars, leaving the base seed', () => {
    const path = tempDbPath();
    const first = openDb(path);
    try {
      migrateDb(first);
      insertRow(first.sqlite, 'towns', { ...validRow('towns'), slug: 'extra' });
    } finally {
      first.close();
    }
    writeFileSync(`${path}-wal`, 'STALE-SENTINEL');
    writeFileSync(`${path}-shm`, 'STALE-SENTINEL');

    resetDb(path);

    const after = openDb(path);
    try {
      const towns = all(after.sqlite, 'SELECT slug FROM towns ORDER BY slug');
      expect(towns.map((row) => str(row['slug']))).toEqual(['cycu']);
    } finally {
      after.close();
    }
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = `${path}${suffix}`;
      if (existsSync(sidecar)) {
        expect(readFileSync(sidecar, 'utf8')).not.toContain('STALE-SENTINEL');
      }
    }
  });
});

describe('database CLIs', () => {
  it('db:migrate exits 0 and creates the tables', () => {
    const path = tempDbPath();
    expect(runCli(['db:migrate'], path).ok).toBe(true);
    const h = openDb(path);
    try {
      expectSpecTables(h);
    } finally {
      h.close();
    }
  });

  it('db:reset exits 0 and seeds the base town', () => {
    const path = tempDbPath();
    expect(runCli(['db:reset'], path).ok).toBe(true);
    const h = openDb(path);
    try {
      const towns = all(h.sqlite, 'SELECT slug FROM towns');
      expect(towns.map((row) => str(row['slug']))).toEqual(['cycu']);
    } finally {
      h.close();
    }
  });

  it('seed:parity exits 0 and leaves the seven profiles', () => {
    const path = tempDbPath();
    expect(runCli(['db:reset'], path).ok).toBe(true);
    expect(runCli(['seed:parity'], path).ok).toBe(true);
    const h = openDb(path);
    try {
      const row = all(h.sqlite, 'SELECT COUNT(*) AS c FROM profiles')[0];
      expect(num(row?.['c'])).toBe(7);
    } finally {
      h.close();
    }
  });

  it('db:reset refuses to wipe a production database', () => {
    const path = tempDbPath();
    expect(runCli(['db:reset'], path).ok).toBe(true);
    const before = readFileSync(path);

    const result = runCli(['db:reset'], path, { NODE_ENV: 'production' });

    expect(result.ok).toBe(false);
    expect(result.status).not.toBe(0);
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});
