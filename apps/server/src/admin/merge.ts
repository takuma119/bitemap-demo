import { ADMIN_ERRORS, type AdminMergeOutput, type Clock } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import type Database from 'better-sqlite3';

import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';
import { notifyPlaceChanged } from '../realtime/place-changes';
import { computePlaceStats, type StatsVisit } from '../stats/revisit';
import { runImmediateTx, writeAuditLog } from './audit';

const EXEMPT_TABLES = new Set(['place_edits', 'place_reports', 'place_stats']);

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/gu, '""')}"`;
}

function extractPartialWhere(sql: string | null | undefined): string | null {
  if (sql === null || sql === undefined) return null;
  const match = /\)\s+WHERE\s+([\s\S]+)$/iu.exec(sql.trim());
  return match?.[1]?.trim() ?? null;
}

/**
 * Qualifies column references in a SQLite partial-index WHERE predicate with `alias.`
 * while leaving single-quoted string literals untouched.
 */
function qualifyPredicate(predicate: string, columnNames: Set<string>, alias: string): string {
  // Match single-quoted strings, double-quoted idents, backtick idents, or bare words.
  return predicate.replace(
    /'(?:''|[^'])*'|"((?:""|[^"])*)"|`([^`]*)`|\b([A-Za-z_][A-Za-z0-9_]*)\b/gu,
    (
      full,
      dq: string | undefined,
      bt: string | undefined,
      bare: string | undefined,
      offset: number,
    ) => {
      if (dq === undefined && bt === undefined && bare === undefined) {
        return full; // single-quoted string literal
      }
      const prevChar = offset > 0 ? predicate[offset - 1] : '';
      if (prevChar === '.') return full;
      const ident = dq !== undefined ? dq.replace(/""/gu, '"') : bt !== undefined ? bt : bare!;
      if (!columnNames.has(ident)) return full;
      return `${alias}.${quoteIdent(ident)}`;
    },
  );
}

/**
 * Deletes drop-side rows that would violate any UNIQUE index (or PRIMARY KEY)
 * containing `column` once `column` is rewritten from `dropId` to `keepId`,
 * then updates the remaining drop-side rows to `keepId`.
 */
export function resolveUniqueConflictsAndMove(
  sqlite: Database.Database,
  table: string,
  column: string,
  keepId: string,
  dropId: string,
): { moved: number; mergedAway: number } {
  const qTable = quoteIdent(table);
  const qCol = quoteIdent(column);

  // Read table columns up front (for PRIMARY KEY and qualifying partial-index predicates).
  const tableInfo = sqlite.prepare(`PRAGMA table_info(${qTable})`).all() as Array<{
    name: string;
    pk: number;
  }>;
  const tableColSet = new Set(tableInfo.map((c) => c.name));

  // Collect every unique key column-set (and optional partial WHERE predicate) that includes `column`.
  const uniqueConstraints: Array<{ cols: string[]; where: string | null }> = [];
  const seenKeys = new Set<string>();

  const indexes = sqlite.prepare(`PRAGMA index_list(${qTable})`).all() as Array<{
    name: string;
    unique: number;
    partial: number;
  }>;

  for (const idx of indexes) {
    if (idx.unique !== 1) continue;
    const cols = (
      sqlite.prepare(`PRAGMA index_info(${quoteIdent(idx.name)})`).all() as Array<{
        name: string | null;
      }>
    )
      .map((c) => c.name)
      .filter((name): name is string => name !== null);
    if (!cols.includes(column)) continue;

    let where: string | null = null;
    if (idx.partial === 1) {
      const master = sqlite
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?")
        .get(idx.name) as { sql: string | null } | undefined;
      where = extractPartialWhere(master?.sql);
    }

    const key = `${[...cols].sort().join('\0')}\x01${where ?? ''}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueConstraints.push({ cols, where });
    }
  }

  // Also check PRIMARY KEY columns (e.g. INTEGER PRIMARY KEY or composite PK).
  const pkCols = tableInfo
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
  if (pkCols.includes(column)) {
    const key = `${[...pkCols].sort().join('\0')}\x01`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueConstraints.push({ cols: pkCols, where: null });
    }
  }

  let mergedAway = 0;
  for (const { cols, where } of uniqueConstraints) {
    const otherCols = cols.filter((c) => c !== column);
    const dropPredSql =
      where !== null ? ` AND (${qualifyPredicate(where, tableColSet, qTable)})` : '';
    const keepPredSql = where !== null ? ` AND (${qualifyPredicate(where, tableColSet, 'k')})` : '';

    if (otherCols.length === 0) {
      const keepExists = sqlite
        .prepare(`SELECT 1 FROM ${qTable} AS k WHERE k.${qCol} = ?${keepPredSql} LIMIT 1`)
        .get(keepId);
      if (keepExists !== undefined) {
        const del = sqlite
          .prepare(`DELETE FROM ${qTable} WHERE ${qCol} = ?${dropPredSql}`)
          .run(dropId);
        mergedAway += del.changes;
      }
    } else {
      const matchClauses = otherCols
        .map((c) => `k.${quoteIdent(c)} = ${qTable}.${quoteIdent(c)}`)
        .join(' AND ');
      const del = sqlite
        .prepare(
          `DELETE FROM ${qTable}
            WHERE ${qCol} = ?${dropPredSql}
              AND EXISTS (
                SELECT 1 FROM ${qTable} AS k
                 WHERE k.${qCol} = ?${keepPredSql}
                   AND ${matchClauses}
              )`,
        )
        .run(dropId, keepId);
      mergedAway += del.changes;
    }
  }

  const upd = sqlite
    .prepare(`UPDATE ${qTable} SET ${qCol} = ? WHERE ${qCol} = ?`)
    .run(keepId, dropId);

  return { moved: upd.changes, mergedAway };
}

function recomputeSinglePlaceStats(
  h: DbHandle,
  placeId: string,
  now: number,
  includeMock: boolean,
): void {
  const visitSql = includeMock
    ? `SELECT user_id, place_id, visit_day, counted_at, meal_id
         FROM visits
        WHERE place_id = ? AND status = 'counted' AND counted_at IS NOT NULL AND counted_at <= ?`
    : `SELECT user_id, place_id, visit_day, counted_at, meal_id
         FROM visits
        WHERE place_id = ? AND status = 'counted' AND counted_at IS NOT NULL AND counted_at <= ? AND is_mock = 0`;

  const visitRows = h.sqlite.prepare(visitSql).all(placeId, now) as Array<{
    user_id: string;
    place_id: string;
    visit_day: string;
    counted_at: number;
    meal_id: string | null;
  }>;

  const visits: StatsVisit[] = visitRows.map((r) => ({
    userId: r.user_id,
    placeId: r.place_id,
    visitDay: r.visit_day,
    countedAt: r.counted_at,
    mealId: r.meal_id,
  }));

  const statsMap = computePlaceStats(visits, now, [placeId]);
  const row = statsMap.get(placeId);
  if (row === undefined) return;

  h.sqlite
    .prepare(
      `INSERT INTO place_stats (
         place_id, visitors_180d, returners_180d, revisit_rate,
         score, stamps_7d, solo_share, updated_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(place_id) DO UPDATE SET
         visitors_180d = excluded.visitors_180d,
         returners_180d = excluded.returners_180d,
         revisit_rate = excluded.revisit_rate,
         score = excluded.score,
         stamps_7d = excluded.stamps_7d,
         solo_share = excluded.solo_share,
         updated_at = excluded.updated_at`,
    )
    .run(
      row.placeId,
      row.visitors,
      row.returners,
      row.revisitRate ?? 0,
      row.score,
      row.stamps7d,
      row.soloShare ?? 0,
      now,
      now,
    );
}

export function mergePlaces(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  keepId: string,
  dropId: string,
  opts?: { includeMock?: boolean },
): AdminMergeOutput {
  if (keepId === dropId) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['same-place'] });
  }

  const now = Math.trunc(clock.now());
  const includeMock = opts?.includeMock ?? true;

  const moved = runImmediateTx(h, () => {
    const keepRow = h.sqlite.prepare('SELECT id, status FROM places WHERE id = ?').get(keepId) as
      { id: string; status: string } | undefined;
    const dropRow = h.sqlite.prepare('SELECT id, status FROM places WHERE id = ?').get(dropId) as
      { id: string; status: string } | undefined;

    if (keepRow === undefined || dropRow === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (keepRow.status === 'deleted' || dropRow.status === 'deleted') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['place-not-active'] });
    }

    const tables = h.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;

    const movedCounts: Record<string, number> = {};
    const mergedAwayCounts: Record<string, number> = {};

    for (const { name } of tables) {
      if (EXEMPT_TABLES.has(name)) continue;
      const fks = h.sqlite.prepare(`PRAGMA foreign_key_list(${quoteIdent(name)})`).all() as Array<{
        table: string;
        from: string;
      }>;
      for (const fk of fks) {
        if (fk.table !== 'places') continue;
        const res = resolveUniqueConflictsAndMove(h.sqlite, name, fk.from, keepId, dropId);
        movedCounts[name] = (movedCounts[name] ?? 0) + res.moved;
        if (res.mergedAway > 0) {
          mergedAwayCounts[name] = (mergedAwayCounts[name] ?? 0) + res.mergedAway;
        }
      }
    }

    h.sqlite.prepare('DELETE FROM place_stats WHERE place_id = ?').run(dropId);
    h.sqlite
      .prepare("UPDATE places SET status = 'deleted', updated_at = ? WHERE id = ?")
      .run(now, dropId);
    h.sqlite
      .prepare(
        `UPDATE place_reports
            SET status = 'done'
          WHERE place_id IN (?, ?) AND kind = 'duplicate' AND status = 'open'`,
      )
      .run(keepId, dropId);

    recomputeSinglePlaceStats(h, keepId, now, includeMock);

    writeAuditLog(h, clock, {
      actorId,
      action: 'places.merge',
      target: `${keepId}<-${dropId}`,
      detail: { keepId, dropId, moved: movedCounts, mergedAway: mergedAwayCounts },
    });

    return movedCounts;
  });

  notifyPlaceChanged(hub, keepId, 'info');
  notifyPlaceChanged(hub, dropId, 'status');

  return { keepId, moved };
}
