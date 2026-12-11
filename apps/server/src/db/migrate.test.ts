import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { migrateDb, openDb, resetDb, type DbHandle } from './index';
import { resolveDbPath } from './paths';
import { all, insertRow, num, parseSpecTables, str, tableNames, validRow } from './test-fixtures';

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

/** Runs `fn` with one env var set, restoring the previous value afterwards. */
function withEnv(key: string, value: string, fn: () => void): void {
  const previous = process.env[key];
  process.env[key] = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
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

describe('database CLI entry points (in-process)', () => {
  it('db:migrate creates the tables at the resolved DB_PATH', () => {
    const path = tempDbPath();
    withEnv('DB_PATH', path, () => {
      const handle = openDb(resolveDbPath());
      try {
        migrateDb(handle);
      } finally {
        handle.close();
      }
    });
    const h = openDb(path);
    try {
      expectSpecTables(h);
    } finally {
      h.close();
    }
  });

  it('db:reset seeds the base town', () => {
    const path = tempDbPath();
    resetDb(path, { seed: 'base' });
    const h = openDb(path);
    try {
      const towns = all(h.sqlite, 'SELECT slug FROM towns');
      expect(towns.map((row) => str(row['slug']))).toEqual(['cycu']);
    } finally {
      h.close();
    }
  });

  it('db:reset refuses to wipe a production database', () => {
    const path = tempDbPath();
    resetDb(path, { seed: 'base' });
    const before = readFileSync(path);

    withEnv('NODE_ENV', 'production', () => {
      expect(() => resetDb(path, { seed: 'base' })).toThrow(/refusing to reset/);
    });

    expect(readFileSync(path).equals(before)).toBe(true);
  });
});
