import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { createTestDb } from '../db';
import { DELETE_ACTIONS, EXPORT_EXCLUSIONS, USER_DATA_TABLES } from './user-data';

interface ColumnInfo {
  name: string;
  type: string;
}

interface ForeignKeyRow {
  table: string;
  to: string | null;
  from: string;
}

const NAMED_USER_COLUMNS = new Set([
  'user_low',
  'user_high',
  'created_by',
  'reverted_by',
  'resolver_id',
  'actor_id',
  'reporter_id',
  'blocker_id',
  'blocked_id',
  'member_key',
  'sender_key',
]);

function tableNames(sqlite: Database.Database): string[] {
  return (
    sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .filter((name) => !name.startsWith('__drizzle'));
}

/** Every live column that links a row to a user, per the §22 test rule. */
function userLinkedColumns(sqlite: Database.Database): { table: string; column: string }[] {
  const linked: { table: string; column: string }[] = [];
  for (const table of tableNames(sqlite)) {
    const columns = sqlite.prepare(`PRAGMA table_info("${table}")`).all() as ColumnInfo[];
    const foreignKeys = sqlite
      .prepare(`PRAGMA foreign_key_list("${table}")`)
      .all() as ForeignKeyRow[];
    const fkColumns = foreignKeys
      .filter((fk) => fk.table === 'users' && fk.to === 'id')
      .map((fk) => fk.from);
    for (const column of columns) {
      const isLinked =
        fkColumns.includes(column.name) ||
        column.name.endsWith('user_id') ||
        NAMED_USER_COLUMNS.has(column.name);
      if (isLinked) linked.push({ table, column: column.name });
    }
  }
  return linked;
}

describe('USER_DATA_TABLES covers the live schema', () => {
  it('lists every column that links a row to users(id)', () => {
    const h = createTestDb();
    try {
      const linked = userLinkedColumns(h.sqlite);
      expect(linked.length).toBeGreaterThan(30);

      for (const { table, column } of linked) {
        const inRegistry = USER_DATA_TABLES[table]?.includes(column) ?? false;
        const excluded = EXPORT_EXCLUSIONS.some(
          (entry) => entry.table === table && (entry.column === null || entry.column === column),
        );
        expect(inRegistry || excluded, `${table}.${column} is unregistered`).toBe(true);
      }
    } finally {
      h.close();
    }
  });

  it('only names tables that exist', () => {
    const h = createTestDb();
    try {
      const live = new Set(tableNames(h.sqlite));
      for (const table of Object.keys(USER_DATA_TABLES)) {
        expect(live.has(table), `${table} does not exist`).toBe(true);
      }
    } finally {
      h.close();
    }
  });

  it('fails the rule for a newly added user-linked table', () => {
    const h = createTestDb();
    try {
      h.sqlite.exec('CREATE TABLE sneaky_user_link (id TEXT PRIMARY KEY, owner_user_id TEXT)');
      const linked = userLinkedColumns(h.sqlite);
      expect(linked).toContainEqual({ table: 'sneaky_user_link', column: 'owner_user_id' });
      expect(USER_DATA_TABLES['sneaky_user_link']).toBeUndefined();
    } finally {
      h.close();
    }
  });
});

describe('DELETE_ACTIONS covers every registry table', () => {
  it('has one action per table', () => {
    for (const table of Object.keys(USER_DATA_TABLES)) {
      expect(DELETE_ACTIONS[table], `${table} has no delete action`).toBeDefined();
    }
  });

  it('uses only delete, anonymise or keep', () => {
    for (const action of Object.values(DELETE_ACTIONS)) {
      expect(['delete', 'anonymise', 'keep']).toContain(action);
    }
  });
});
