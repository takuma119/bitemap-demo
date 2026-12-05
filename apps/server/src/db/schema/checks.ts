import { sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

function literal(value: string | number): string {
  if (typeof value === 'number') return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/** `column IN (a, b, ...)`, with the values inlined because DDL takes no parameters. */
export function enumCheck(column: AnySQLiteColumn, values: readonly (string | number)[]): SQL {
  return sql`${column} IN (${sql.raw(values.map(literal).join(', '))})`;
}

/** Booleans are stored as integer 0/1 and constrained to exactly those. */
export function boolCheck(column: AnySQLiteColumn): SQL {
  return sql`${column} IN (0, 1)`;
}

/** Inclusive numeric range. */
export function rangeCheck(column: AnySQLiteColumn, min: number, max: number): SQL {
  return sql`${column} BETWEEN ${sql.raw(String(min))} AND ${sql.raw(String(max))}`;
}

/** Strictly greater than another column. */
export function aboveCheck(column: AnySQLiteColumn, floor: AnySQLiteColumn): SQL {
  return sql`${column} > ${floor}`;
}

/** At most `max` characters (SQLite's length() counts characters, not bytes). */
export function maxLengthCheck(column: AnySQLiteColumn, max: number): SQL {
  return sql`length(${column}) <= ${sql.raw(String(max))}`;
}
