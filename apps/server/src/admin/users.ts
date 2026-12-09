import {
  ADMIN_ERRORS,
  type AdminBanUserInput,
  type AdminUser,
  type AdminUsersListInput,
  type AdminUsersListOutput,
  type Clock,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { DbHandle } from '../db';
import type { PresenceStore } from '../presence/store';
import { forgetPreciseFix } from '../privacy/precise';
import type { EventHub } from '../realtime/hub';
import { runImmediateTx, writeAuditLog } from './audit';

interface UserListCursor {
  createdAt: number;
  id: string;
}

function encodeCursor(c: UserListCursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

function decodeCursor(raw: string | undefined): UserListCursor | null {
  if (raw === undefined || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as UserListCursor).createdAt === 'number' &&
      typeof (parsed as UserListCursor).id === 'string'
    ) {
      return parsed as UserListCursor;
    }
    return null;
  } catch {
    return null;
  }
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/gu, (ch) => `\\${ch}`);
}

interface RawAdminUserRow {
  id: string;
  display_name: string | null;
  handle: string | null;
  status: 'active' | 'banned' | 'deleted';
  role: 'user' | 'admin';
  is_mock: number;
  created_at: number;
  open_reports: number;
}

function toAdminUser(row: RawAdminUserRow): AdminUser {
  return {
    id: row.id,
    displayName: row.display_name ?? '',
    handle: row.handle,
    status: row.status,
    role: row.role,
    isMock: row.is_mock === 1,
    createdAt: row.created_at,
    openReports: row.open_reports,
  };
}

function getAdminUserRow(h: DbHandle, userId: string): AdminUser | null {
  const row = h.sqlite
    .prepare(
      `SELECT
         u.id,
         p.display_name,
         p.handle,
         u.status,
         u.role,
         u.is_mock,
         u.created_at,
         (SELECT COUNT(*) FROM reports r WHERE r.target_user_id = u.id AND r.status = 'open') AS open_reports
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.id = ?`,
    )
    .get(userId) as RawAdminUserRow | undefined;
  return row === undefined ? null : toAdminUser(row);
}

export function listUsers(h: DbHandle, input?: AdminUsersListInput): AdminUsersListOutput {
  const limit = Math.min(Math.max(input?.limit ?? 50, 1), 50);
  const cursor = decodeCursor(input?.cursor);
  const where: string[] = [];
  const params: unknown[] = [];

  if (input?.status !== undefined) {
    where.push('u.status = ?');
    params.push(input.status);
  }

  const q = input?.q?.trim();
  if (q !== undefined && q.length > 0) {
    const handlePrefix = q.startsWith('@') ? q.slice(1) : q;
    const escapedHandle = `${escapeLike(handlePrefix)}%`;
    const escapedName = `%${escapeLike(q)}%`;
    where.push(`(u.id = ? OR p.handle LIKE ? ESCAPE '\\' OR p.display_name LIKE ? ESCAPE '\\')`);
    params.push(q, escapedHandle, escapedName);
  }

  if (cursor !== null) {
    where.push('(u.created_at < ? OR (u.created_at = ? AND u.id < ?))');
    params.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = h.sqlite
    .prepare(
      `SELECT
         u.id,
         p.display_name,
         p.handle,
         u.status,
         u.role,
         u.is_mock,
         u.created_at,
         (SELECT COUNT(*) FROM reports r WHERE r.target_user_id = u.id AND r.status = 'open') AS open_reports
       FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       ${whereSql}
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT ?`,
    )
    .all(...params, limit + 1) as RawAdminUserRow[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last !== undefined
      ? encodeCursor({ createdAt: last.created_at, id: last.id })
      : null;

  return {
    items: page.map(toAdminUser),
    nextCursor,
  };
}

export interface BanUserDeps {
  h: DbHandle;
  hub: EventHub;
  presence: PresenceStore;
  clock: Clock;
}

export function banUser(deps: BanUserDeps, actorId: string, input: AdminBanUserInput): AdminUser {
  const { h, hub, presence, clock } = deps;
  if (input.userId === actorId) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['cannot-ban-self'] });
  }

  const now = Math.trunc(clock.now());
  const { user, shareTargets } = runImmediateTx(h, () => {
    const existing = h.sqlite
      .prepare('SELECT id, role, status FROM users WHERE id = ?')
      .get(input.userId) as { id: string; role: string; status: string } | undefined;
    if (existing === undefined || existing.status === 'deleted') {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (existing.role === 'admin') {
      throw new TRPCError({ code: 'FORBIDDEN', message: ADMIN_ERRORS['cannot-ban-admin'] });
    }

    h.sqlite.prepare("UPDATE users SET status = 'banned' WHERE id = ?").run(input.userId);
    h.sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(input.userId);

    // End active intents and stop active precise shares (keep profiles.visibility intact for unban).
    h.sqlite
      .prepare('UPDATE intents SET ended_at = ? WHERE user_id = ? AND ended_at IS NULL')
      .run(now, input.userId);

    const activeShares = h.sqlite
      .prepare(
        'SELECT id FROM precise_shares WHERE user_id = ? AND stopped_at IS NULL AND ends_at > ?',
      )
      .all(input.userId, now) as Array<{ id: string }>;

    const targets = new Set<string>();
    if (activeShares.length > 0) {
      const ids = activeShares.map((s) => s.id);
      const placeholders = ids.map(() => '?').join(', ');
      h.sqlite
        .prepare(`UPDATE precise_shares SET stopped_at = ? WHERE id IN (${placeholders})`)
        .run(now, ...ids);
      const targetRows = h.sqlite
        .prepare(
          `SELECT DISTINCT friend_id FROM precise_share_targets WHERE share_id IN (${placeholders})`,
        )
        .all(...ids) as Array<{ friend_id: string }>;
      for (const r of targetRows) targets.add(r.friend_id);
    }

    writeAuditLog(h, clock, {
      actorId,
      action: 'users.ban',
      target: input.userId,
      detail: { reason: input.reason ?? null, previousStatus: existing.status },
    });

    const updated = getAdminUserRow(h, input.userId);
    if (updated === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    return { user: updated, shareTargets: [...targets] };
  });

  // Post-commit side effects: purge presence, notify share targets, drop live SSE streams.
  presence.remove(input.userId);
  forgetPreciseFix(input.userId);
  for (const target of shareTargets) {
    hub.publishToUser(target, { type: 'precise', sharerId: input.userId, ended: true });
  }
  hub.dropUser(input.userId);

  return user;
}

export function unbanUser(h: DbHandle, clock: Clock, actorId: string, userId: string): AdminUser {
  return runImmediateTx(h, () => {
    const existing = h.sqlite.prepare('SELECT id, status FROM users WHERE id = ?').get(userId) as
      { id: string; status: string } | undefined;
    if (existing === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (existing.status !== 'banned') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['not-banned'] });
    }

    h.sqlite.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(userId);
    writeAuditLog(h, clock, {
      actorId,
      action: 'users.unban',
      target: userId,
      detail: { previousStatus: existing.status },
    });

    const updated = getAdminUserRow(h, userId);
    if (updated === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    return updated;
  });
}
