/**
 * `GET /api/me/export` (`rules.md` §22): every row that references me, minus
 * the documented secrets. The table set comes from `USER_DATA_TABLES`; it is
 * never a hand-maintained copy of the schema.
 */
import { taipeiDay } from '@bitemap/shared';

import type { DbHandle } from '../db';
import { EXPORT_EXCLUSIONS, EXPORT_LINK_COLUMNS, USER_DATA_TABLES, linkValue } from './user-data';

export interface AccountExport {
  exportedAt: string;
  userId: string;
  tables: Record<string, Record<string, unknown>[]>;
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** Builds the export payload for one user. */
export function buildAccountExport(h: DbHandle, userId: string, now: number): AccountExport {
  const excludedTables = new Set<string>();
  const excludedColumns = new Map<string, Set<string>>();
  for (const exclusion of EXPORT_EXCLUSIONS) {
    if (exclusion.column === null) {
      excludedTables.add(exclusion.table);
      continue;
    }
    const columns = excludedColumns.get(exclusion.table) ?? new Set<string>();
    columns.add(exclusion.column);
    excludedColumns.set(exclusion.table, columns);
  }

  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const [table, registryColumns] of Object.entries(USER_DATA_TABLES)) {
    if (excludedTables.has(table)) continue;
    const columns = EXPORT_LINK_COLUMNS[table] ?? registryColumns;
    const where = columns.map((column) => `${quoted(column)} = ?`).join(' OR ');
    const params = columns.map((column) => linkValue(column, userId));
    const rows = h.sqlite
      .prepare(`SELECT * FROM ${quoted(table)} WHERE ${where}`)
      .all(...params) as Record<string, unknown>[];

    const strip = excludedColumns.get(table);
    tables[table] =
      strip === undefined
        ? rows
        : rows.map((row) => {
            const copy = { ...row };
            for (const column of strip) delete copy[column];
            return copy;
          });
  }

  return { exportedAt: new Date(now).toISOString(), userId, tables };
}

/** `bitemap-export-YYYYMMDD.json` using the Taipei calendar date (§22). */
export function exportFilename(now: number): string {
  return `bitemap-export-${taipeiDay(now).replaceAll('-', '')}.json`;
}
