import type { DbHandle } from '../db';
import { computePlaceStats, type StatsVisit } from '../stats/revisit';

export interface WipePlan {
  tables: Record<string, number>;
  total: number;
}

interface FkColPair {
  from: string;
  to: string;
}

interface FkConstraint {
  id: number;
  parentTable: string;
  onDelete: string;
  pairs: FkColPair[];
}

interface TableMeta {
  name: string;
  columns: Set<string>;
  fks: FkConstraint[];
}

const SKIP_TABLES = new Set(['__drizzle_migrations']);

/**
 * Columns with `ON DELETE SET NULL` FKs to `users` whose rows represent
 * persona-owned or persona-targeted records and should be deleted rather than
 * left with a NULL user reference.
 */
const SET_NULL_USER_DELETE_COLUMNS: Record<string, ReadonlySet<string>> = {
  reports: new Set(['target_user_id']),
  place_photos: new Set(['user_id']),
  audit_log: new Set(['actor_id']),
};

function loadSchemaMeta(h: DbHandle): Map<string, TableMeta> {
  const tableRows = h.sqlite
    .prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
        ORDER BY name`,
    )
    .all() as Array<{ name: string }>;

  const meta = new Map<string, TableMeta>();
  for (const { name } of tableRows) {
    if (SKIP_TABLES.has(name)) continue;
    const colRows = h.sqlite.prepare(`PRAGMA table_info("${name}")`).all() as Array<{
      name: string;
    }>;
    const fkRows = h.sqlite.prepare(`PRAGMA foreign_key_list("${name}")`).all() as Array<{
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string;
      on_delete: string;
    }>;

    const byId = new Map<number, FkConstraint>();
    for (const r of fkRows) {
      let fk = byId.get(r.id);
      if (fk === undefined) {
        fk = {
          id: r.id,
          parentTable: r.table,
          onDelete: r.on_delete.toUpperCase(),
          pairs: [],
        };
        byId.set(r.id, fk);
      }
      fk.pairs.push({ from: r.from, to: r.to });
    }

    meta.set(name, {
      name,
      columns: new Set(colRows.map((c) => c.name)),
      fks: [...byId.values()],
    });
  }
  return meta;
}

/**
 * Topological sort of tables so children appear BEFORE parents.
 * If table A has a foreign key referencing table B (A !== B), A comes before B.
 */
function topoSortChildrenFirst(meta: Map<string, TableMeta>): string[] {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const order: string[] = [];

  function visit(name: string): void {
    if (visited.has(name) || visiting.has(name)) return;
    visiting.add(name);
    const t = meta.get(name);
    if (t !== undefined) {
      for (const fk of t.fks) {
        if (fk.parentTable !== name && meta.has(fk.parentTable)) {
          visit(fk.parentTable);
        }
      }
    }
    visiting.delete(name);
    visited.add(name);
    order.push(name);
  }

  for (const name of meta.keys()) {
    visit(name);
  }
  // `order` currently has parents before children; reverse for children-first.
  return order.reverse();
}

function markRowIds(
  marks: Map<string, Set<number>>,
  table: string,
  rowids: Iterable<number>,
): boolean {
  let set = marks.get(table);
  if (set === undefined) {
    set = new Set<number>();
    marks.set(table, set);
  }
  let added = false;
  for (const id of rowids) {
    if (!set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  return added;
}

function queryRowIds(h: DbHandle, sql: string, ...params: unknown[]): number[] {
  const rows = h.sqlite.prepare(sql).all(...params) as Array<{ rid: number }>;
  return rows.map((r) => r.rid);
}

function collectColumnValues(
  h: DbHandle,
  table: string,
  rowids: Set<number> | undefined,
  col: string,
): Set<string> {
  const out = new Set<string>();
  if (rowids === undefined || rowids.size === 0) return out;
  const stmt = h.sqlite.prepare(`SELECT "${col}" AS v FROM "${table}" WHERE rowid = ?`);
  for (const rid of rowids) {
    const row = stmt.get(rid) as { v: unknown } | undefined;
    if (row !== undefined && typeof row.v === 'string') {
      out.add(row.v);
    }
  }
  return out;
}

function collectTupleValues(
  h: DbHandle,
  table: string,
  rowids: Set<number> | undefined,
  cols: string[],
): Set<string> {
  const out = new Set<string>();
  if (rowids === undefined || rowids.size === 0) return out;
  const selectExpr = cols.map((c) => `"${c}"`).join(', ');
  const stmt = h.sqlite.prepare(`SELECT ${selectExpr} FROM "${table}" WHERE rowid = ?`);
  for (const rid of rowids) {
    const row = stmt.get(rid) as Record<string, unknown> | undefined;
    if (row === undefined) continue;
    const vals = cols.map((c) => row[c]);
    if (vals.some((v) => v === null || v === undefined)) continue;
    out.add(JSON.stringify(vals));
  }
  return out;
}

function computeMarks(
  h: DbHandle,
  meta: Map<string, TableMeta>,
  opts: { places: boolean },
): Map<string, Set<number>> {
  const marks = new Map<string, Set<number>>();

  // 1. Seed initial marks from `is_mock = 1` on every table (except `places` when `!opts.places`).
  for (const t of meta.values()) {
    if (t.name === 'places' && !opts.places) continue;
    if (t.columns.has('is_mock')) {
      markRowIds(
        marks,
        t.name,
        queryRowIds(h, `SELECT rowid AS rid FROM "${t.name}" WHERE is_mock = 1`),
      );
    }
  }

  // 2. Fixed-point propagation across FKs and polymorphic columns.
  let changed = true;
  while (changed) {
    changed = false;

    const deletedUserIds = collectColumnValues(h, 'users', marks.get('users'), 'id');
    const deletedMemberKeys = new Set<string>();
    for (const uid of deletedUserIds) {
      deletedMemberKeys.add(`u:${uid}`);
    }

    // 2a. Polymorphic member_key / sender_key columns.
    if (deletedMemberKeys.size > 0) {
      for (const t of meta.values()) {
        if (t.name === 'places' && !opts.places) continue;
        for (const col of ['member_key', 'sender_key'] as const) {
          if (!t.columns.has(col)) continue;
          const rows = h.sqlite
            .prepare(`SELECT rowid AS rid, "${col}" AS v FROM "${t.name}"`)
            .all() as Array<{ rid: number; v: unknown }>;
          const matched: number[] = [];
          for (const r of rows) {
            if (typeof r.v === 'string' && deletedMemberKeys.has(r.v)) {
              matched.push(r.rid);
            }
          }
          if (markRowIds(marks, t.name, matched)) changed = true;
        }
      }
    }

    // 2b. DM conversations with any deleted persona member.
    if (meta.has('conversations') && meta.has('conversation_members')) {
      const markedCm = marks.get('conversation_members');
      if (markedCm !== undefined && markedCm.size > 0) {
        const convIds = collectColumnValues(h, 'conversation_members', markedCm, 'conversation_id');
        if (convIds.size > 0) {
          const rows = h.sqlite
            .prepare(`SELECT rowid AS rid, id FROM conversations WHERE kind = 'dm'`)
            .all() as Array<{ rid: number; id: string }>;
          const matched = rows.filter((r) => convIds.has(r.id)).map((r) => r.rid);
          if (markRowIds(marks, 'conversations', matched)) changed = true;
        }
      }
    }

    // 2c. Polymorphic target/ref columns (`reports.target_id`, `notifications.ref_id`, `audit_log.target`).
    const deletedMealIds = collectColumnValues(h, 'meals', marks.get('meals'), 'id');
    const deletedConvIds = collectColumnValues(
      h,
      'conversations',
      marks.get('conversations'),
      'id',
    );
    const deletedPlaceIds = collectColumnValues(h, 'places', marks.get('places'), 'id');
    const deletedMsgIds = collectColumnValues(h, 'messages', marks.get('messages'), 'id');

    const allDeletedEntityIds = new Set<string>([
      ...deletedUserIds,
      ...deletedMealIds,
      ...deletedConvIds,
      ...deletedPlaceIds,
      ...deletedMsgIds,
    ]);

    if (allDeletedEntityIds.size > 0) {
      if (meta.has('reports')) {
        const rows = h.sqlite
          .prepare(`SELECT rowid AS rid, target_id FROM reports`)
          .all() as Array<{ rid: number; target_id: string }>;
        const matched = rows.filter((r) => allDeletedEntityIds.has(r.target_id)).map((r) => r.rid);
        if (markRowIds(marks, 'reports', matched)) changed = true;
      }

      if (meta.has('notifications')) {
        const rows = h.sqlite
          .prepare(`SELECT rowid AS rid, ref_id FROM notifications WHERE ref_id IS NOT NULL`)
          .all() as Array<{ rid: number; ref_id: string }>;
        const matched = rows.filter((r) => allDeletedEntityIds.has(r.ref_id)).map((r) => r.rid);
        if (markRowIds(marks, 'notifications', matched)) changed = true;
      }

      if (meta.has('audit_log') && deletedUserIds.size > 0) {
        const rows = h.sqlite.prepare(`SELECT rowid AS rid, target FROM audit_log`).all() as Array<{
          rid: number;
          target: string;
        }>;
        const matched: number[] = [];
        for (const r of rows) {
          for (const uid of deletedUserIds) {
            if (r.target.includes(uid)) {
              matched.push(r.rid);
              break;
            }
          }
        }
        if (markRowIds(marks, 'audit_log', matched)) changed = true;
      }
    }

    // 2d. Jobs: `kind LIKE 'mock.%'` or payload/dedupe_key referencing deleted personas/meals/conversations.
    if (meta.has('jobs')) {
      const mockJobIds = queryRowIds(h, `SELECT rowid AS rid FROM jobs WHERE kind LIKE 'mock.%'`);
      if (markRowIds(marks, 'jobs', mockJobIds)) changed = true;

      const jobRefIds = new Set<string>([...deletedUserIds, ...deletedMealIds, ...deletedConvIds]);
      if (jobRefIds.size > 0) {
        const rows = h.sqlite
          .prepare(`SELECT rowid AS rid, payload, dedupe_key FROM jobs`)
          .all() as Array<{ rid: number; payload: string; dedupe_key: string | null }>;
        const matched: number[] = [];
        for (const r of rows) {
          for (const id of jobRefIds) {
            if (r.payload.includes(id) || (r.dedupe_key !== null && r.dedupe_key.includes(id))) {
              matched.push(r.rid);
              break;
            }
          }
        }
        if (markRowIds(marks, 'jobs', matched)) changed = true;
      }
    }

    // 2e. Foreign key propagation (parent -> child).
    for (const t of meta.values()) {
      if (t.name === 'places' && !opts.places) continue;
      for (const fk of t.fks) {
        const parentMarks = marks.get(fk.parentTable);
        if (parentMarks === undefined || parentMarks.size === 0) continue;

        const shouldPropagate =
          fk.onDelete !== 'SET NULL' ||
          (fk.parentTable === 'users' &&
            fk.pairs.length === 1 &&
            (SET_NULL_USER_DELETE_COLUMNS[t.name]?.has(fk.pairs[0]!.from) ?? false));

        if (!shouldPropagate) continue;

        if (fk.pairs.length === 1) {
          const { from, to } = fk.pairs[0]!;
          const parentVals = collectColumnValues(h, fk.parentTable, parentMarks, to);
          if (parentVals.size === 0) continue;
          const rows = h.sqlite
            .prepare(
              `SELECT rowid AS rid, "${from}" AS v FROM "${t.name}" WHERE "${from}" IS NOT NULL`,
            )
            .all() as Array<{ rid: number; v: unknown }>;
          const matched: number[] = [];
          for (const r of rows) {
            if (typeof r.v === 'string' && parentVals.has(r.v)) {
              matched.push(r.rid);
            }
          }
          if (markRowIds(marks, t.name, matched)) changed = true;
        } else {
          const parentCols = fk.pairs.map((p) => p.to);
          const childCols = fk.pairs.map((p) => p.from);
          const parentTuples = collectTupleValues(h, fk.parentTable, parentMarks, parentCols);
          if (parentTuples.size === 0) continue;
          const selectExpr = childCols.map((c) => `"${c}"`).join(', ');
          const rows = h.sqlite
            .prepare(`SELECT rowid AS rid, ${selectExpr} FROM "${t.name}"`)
            .all() as Array<Record<string, unknown>>;
          const matched: number[] = [];
          for (const r of rows) {
            const vals = childCols.map((c) => r[c]);
            if (vals.some((v) => v === null || v === undefined)) continue;
            if (parentTuples.has(JSON.stringify(vals))) {
              matched.push(Number(r['rid']));
            }
          }
          if (markRowIds(marks, t.name, matched)) changed = true;
        }
      }
    }
  }

  return marks;
}

function executeWipe(h: DbHandle, opts: { places: boolean }, dryRun: boolean): WipePlan {
  h.sqlite.exec('BEGIN IMMEDIATE');
  try {
    const meta = loadSchemaMeta(h);
    const deleteOrder = topoSortChildrenFirst(meta);
    const marks = computeMarks(h, meta, opts);

    const tables: Record<string, number> = {};
    let total = 0;

    for (const table of deleteOrder) {
      const rowids = marks.get(table);
      if (rowids === undefined || rowids.size === 0) continue;
      const stmt = h.sqlite.prepare(`DELETE FROM "${table}" WHERE rowid = ?`);
      let deleted = 0;
      for (const rid of rowids) {
        deleted += stmt.run(rid).changes;
      }
      if (deleted > 0) {
        tables[table] = deleted;
        total += deleted;
      }
    }

    if (dryRun) {
      h.sqlite.exec('ROLLBACK');
      return { tables, total };
    }

    // Recompute derived place_stats inside the same transaction for existing place_stats rows.
    if (meta.has('place_stats') && meta.has('visits')) {
      const existingStatRows = h.sqlite.prepare('SELECT place_id FROM place_stats').all() as Array<{
        place_id: string;
      }>;
      if (existingStatRows.length > 0) {
        const placeIds = existingStatRows.map((r) => r.place_id);
        const maxRow = h.sqlite
          .prepare('SELECT COALESCE(MAX(counted_at), 0) AS m FROM visits')
          .get() as { m: number } | undefined;
        const now = Number(maxRow?.m ?? 0);
        const visitRows = h.sqlite
          .prepare(
            `SELECT user_id, place_id, visit_day, counted_at, meal_id
               FROM visits
              WHERE status = 'counted' AND counted_at IS NOT NULL AND counted_at <= ? AND is_mock = 0`,
          )
          .all(now) as Array<{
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
        const stats = computePlaceStats(visits, now, placeIds);
        const update = h.sqlite.prepare(
          `UPDATE place_stats
              SET visitors_180d = ?,
                  returners_180d = ?,
                  revisit_rate = ?,
                  score = ?,
                  stamps_7d = ?,
                  solo_share = ?,
                  updated_at = ?
            WHERE place_id = ?`,
        );
        for (const row of stats.values()) {
          update.run(
            row.visitors,
            row.returners,
            row.revisitRate ?? 0,
            row.score,
            row.stamps7d,
            row.soloShare ?? 0,
            now,
            row.placeId,
          );
        }
      }
    }

    h.sqlite.exec('COMMIT');
    return { tables, total };
  } catch (err) {
    if (h.sqlite.inTransaction) {
      h.sqlite.exec('ROLLBACK');
    }
    throw err;
  }
}

export function planWipe(h: DbHandle, opts: { places: boolean }): WipePlan {
  return executeWipe(h, opts, true);
}

export function runWipe(h: DbHandle, opts: { places: boolean }): WipePlan {
  return executeWipe(h, opts, false);
}
