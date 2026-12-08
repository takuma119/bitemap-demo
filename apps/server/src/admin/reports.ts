import type {
  AdminReportGroup,
  AdminReportsQueueInput,
  AdminReportsQueueOutput,
  AdminReportsResolveInput,
  AdminReportsResolveOutput,
  AdminTargetKind,
  Clock,
} from '@bitemap/shared';

import type { DbHandle } from '../db';
import { runImmediateTx, writeAuditLog } from './audit';

interface QueueCursor {
  latestAt: number;
  targetKind: string;
  targetId: string;
}

function encodeCursor(c: QueueCursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

function decodeCursor(raw: string | undefined): QueueCursor | null {
  if (raw === undefined || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as QueueCursor).latestAt === 'number' &&
      typeof (parsed as QueueCursor).targetKind === 'string' &&
      typeof (parsed as QueueCursor).targetId === 'string'
    ) {
      return parsed as QueueCursor;
    }
    return null;
  } catch {
    return null;
  }
}

interface RawQueueRow {
  target_kind: AdminTargetKind;
  target_id: string;
  reporters: number;
  reasons_csv: string | null;
  latest_at: number;
}

function enrichGroup(h: DbHandle, row: RawQueueRow): AdminReportGroup {
  const reasons =
    row.reasons_csv !== null && row.reasons_csv.length > 0 ? row.reasons_csv.split(',') : [];
  let label = row.target_id;
  let state = 'unknown';
  let href: string | null = null;

  switch (row.target_kind) {
    case 'place': {
      const p = h.sqlite
        .prepare('SELECT name, status FROM places WHERE id = ?')
        .get(row.target_id) as { name: string; status: string } | undefined;
      if (p !== undefined) {
        label = p.name;
        state = p.status;
      }
      break;
    }
    case 'user': {
      const u = h.sqlite
        .prepare(
          `SELECT u.status, p.display_name
             FROM users u
             LEFT JOIN profiles p ON p.user_id = u.id
            WHERE u.id = ?`,
        )
        .get(row.target_id) as { status: string; display_name: string | null } | undefined;
      if (u !== undefined) {
        label = u.display_name ?? row.target_id;
        state = u.status;
      }
      break;
    }
    case 'comment': {
      const v = h.sqlite
        .prepare('SELECT comment, comment_hidden FROM visits WHERE id = ?')
        .get(row.target_id) as { comment: string | null; comment_hidden: number } | undefined;
      if (v !== undefined) {
        label = v.comment ?? '';
        state = v.comment_hidden === 1 ? 'hidden' : 'visible';
      }
      break;
    }
    case 'message': {
      const m = h.sqlite.prepare('SELECT body FROM messages WHERE id = ?').get(row.target_id) as
        { body: string } | undefined;
      if (m !== undefined) {
        label = m.body;
        state = 'visible';
      }
      break;
    }
    case 'photo': {
      const ph = h.sqlite
        .prepare('SELECT status FROM place_photos WHERE id = ?')
        .get(row.target_id) as { status: string } | undefined;
      label = 'photo';
      href = `/media/${row.target_id}.webp`;
      if (ph !== undefined) {
        state = ph.status;
      }
      break;
    }
    case 'meal': {
      const ml = h.sqlite.prepare('SELECT state FROM meals WHERE id = ?').get(row.target_id) as
        { state: string } | undefined;
      if (ml !== undefined) {
        state = ml.state;
      }
      break;
    }
  }

  return {
    targetKind: row.target_kind,
    targetId: row.target_id,
    label,
    state,
    reasons,
    reporters: row.reporters,
    latestAt: row.latest_at,
    href,
  };
}

export function listReportsQueue(
  h: DbHandle,
  input?: AdminReportsQueueInput,
): AdminReportsQueueOutput {
  const limit = Math.min(Math.max(input?.limit ?? 50, 1), 50);
  const cursor = decodeCursor(input?.cursor);

  const baseSql = `
    SELECT
      target_kind,
      target_id,
      COUNT(DISTINCT reporter) AS reporters,
      GROUP_CONCAT(DISTINCT reason) AS reasons_csv,
      MAX(created_at) AS latest_at
    FROM (
      SELECT 'place' AS target_kind, place_id AS target_id, user_id AS reporter, kind AS reason, created_at
        FROM place_reports
       WHERE status = 'open'
      UNION ALL
      SELECT target_kind, target_id, reporter_id AS reporter, reason, created_at
        FROM reports
       WHERE status = 'open'
    )
    GROUP BY target_kind, target_id
  `;

  let rows: RawQueueRow[];
  if (cursor !== null) {
    rows = h.sqlite
      .prepare(
        `${baseSql}
         HAVING (
           latest_at < ?
           OR (latest_at = ? AND target_kind > ?)
           OR (latest_at = ? AND target_kind = ? AND target_id > ?)
         )
         ORDER BY latest_at DESC, target_kind ASC, target_id ASC
         LIMIT ?`,
      )
      .all(
        cursor.latestAt,
        cursor.latestAt,
        cursor.targetKind,
        cursor.latestAt,
        cursor.targetKind,
        cursor.targetId,
        limit + 1,
      ) as RawQueueRow[];
  } else {
    rows = h.sqlite
      .prepare(
        `${baseSql}
         ORDER BY latest_at DESC, target_kind ASC, target_id ASC
         LIMIT ?`,
      )
      .all(limit + 1) as RawQueueRow[];
  }

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last !== undefined
      ? encodeCursor({
          latestAt: last.latest_at,
          targetKind: last.target_kind,
          targetId: last.target_id,
        })
      : null;

  return {
    items: page.map((row) => enrichGroup(h, row)),
    nextCursor,
  };
}

export function resolveReports(
  h: DbHandle,
  clock: Clock,
  actorId: string,
  input: AdminReportsResolveInput,
): AdminReportsResolveOutput {
  const now = Math.trunc(clock.now());
  return runImmediateTx(h, () => {
    let closed: number;
    if (input.targetKind === 'place') {
      const nextStatus = input.action === 'actioned' ? 'done' : 'dismissed';
      const res = h.sqlite
        .prepare("UPDATE place_reports SET status = ? WHERE place_id = ? AND status = 'open'")
        .run(nextStatus, input.targetId);
      closed = res.changes;
    } else {
      const nextStatus = input.action === 'actioned' ? 'actioned' : 'dismissed';
      const res = h.sqlite
        .prepare(
          `UPDATE reports
              SET status = ?, resolver_id = ?, resolved_at = ?
            WHERE target_kind = ? AND target_id = ? AND status = 'open'`,
        )
        .run(nextStatus, actorId, now, input.targetKind, input.targetId);
      closed = res.changes;
    }

    writeAuditLog(h, clock, {
      actorId,
      action: 'reports.resolve',
      target: `${input.targetKind}:${input.targetId}`,
      detail: {
        targetKind: input.targetKind,
        targetId: input.targetId,
        action: input.action,
        closed,
      },
    });

    return { closed };
  });
}
