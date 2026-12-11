import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDb, type DbHandle } from './index';
import {
  attemptInsert,
  parseSpecTables,
  primaryKey,
  sqliteErrorCode,
  tableInfo,
  tableNames,
  validRow,
  type InsertAttempt,
} from './test-fixtures';

const SPEC_TABLES = parseSpecTables();
const TABLE_NAMES = SPEC_TABLES.map((table) => table.name);

let handle: DbHandle | undefined;

function db(): DbHandle {
  if (handle === undefined) throw new Error('database was not created');
  return handle;
}

function expectRejected(result: InsertAttempt, code: string, label: string): void {
  expect(result.ok, label).toBe(false);
  if (result.error === undefined) throw new Error(`${label}: no error was thrown`);
  expect(sqliteErrorCode(result.error), label).toBe(code);
}

beforeAll(() => {
  handle = createTestDb();
});

afterAll(() => {
  handle?.close();
});

describe('data-and-api.md §1 schema', () => {
  it('parses exactly 53 tables from the spec', () => {
    expect(SPEC_TABLES.length, `parsed tables: ${TABLE_NAMES.join(', ')}`).toBe(53);
    expect(new Set(TABLE_NAMES).size).toBe(53);
  });

  it('creates every table the spec lists', () => {
    const existing = new Set(tableNames(db().sqlite));
    for (const table of TABLE_NAMES) {
      expect(existing, `missing table ${table}`).toContain(table);
    }
  });

  it('has every listed column plus created_at', () => {
    for (const table of SPEC_TABLES) {
      const columns = tableInfo(db().sqlite, table.name).map((column) => column.name);
      expect(columns, `${table.name} has no created_at`).toContain('created_at');
      for (const column of table.columns) {
        expect(columns, `${table.name}.${column} is missing`).toContain(column);
      }
    }
  });

  it('matches every composite primary key stated in the spec', () => {
    for (const table of SPEC_TABLES) {
      if (table.compositePk === null) continue;
      expect(primaryKey(db().sqlite, table.name), `${table.name} primary key`).toEqual(
        table.compositePk,
      );
    }
  });

  it('accepts every spec enum value and rejects zzz with a CHECK error', () => {
    const sqlite = db().sqlite;
    sqlite.pragma('foreign_keys = OFF');
    try {
      for (const table of SPEC_TABLES) {
        for (const parsed of table.enums) {
          for (const value of parsed.values) {
            const label = `${table.name}.${parsed.column} = ${value}`;
            const result = attemptInsert(sqlite, table.name, {
              ...validRow(table.name),
              [parsed.column]: value,
            });
            expect(result.ok, `${label}: ${result.error?.message ?? ''}`).toBe(true);
          }
          expectRejected(
            attemptInsert(sqlite, table.name, {
              ...validRow(table.name),
              [parsed.column]: 'zzz',
            }),
            'SQLITE_CONSTRAINT_CHECK',
            `${table.name}.${parsed.column} = zzz`,
          );
        }
      }
    } finally {
      sqlite.pragma('foreign_keys = ON');
    }
  });

  it('parses the enum columns it is meant to test', () => {
    const byTable = new Map(SPEC_TABLES.map((table) => [table.name, table]));
    const users = byTable.get('users');
    expect(users?.enums).toEqual(
      expect.arrayContaining([
        { column: 'role', values: ['user', 'admin'] },
        { column: 'status', values: ['active', 'banned', 'deleted'] },
      ]),
    );
    const tableNamesWithEnums = SPEC_TABLES.filter((table) => table.enums.length > 0).map(
      (table) => table.name,
    );
    // A handful of representative tables; more are covered by the loop above.
    expect(tableNamesWithEnums).toEqual(
      expect.arrayContaining(['users', 'profiles', 'places', 'meals', 'ledger', 'jobs']),
    );
    expect(byTable.get('schools')?.columns).toEqual(['id', 'name', 'email_domain']);
    expect(byTable.get('school_verifications')?.columns).toEqual([
      'user_id',
      'email',
      'code_hash',
      'expires_at',
      'verified_at',
    ]);
  });
});
