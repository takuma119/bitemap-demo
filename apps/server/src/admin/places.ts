import {
  ADMIN_ERRORS,
  type AdminDuplicatesOutput,
  type AdminOkOutput,
  type AdminPlaceStatusOutput,
  type Clock,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import type { DbHandle } from '../db';
import { findDuplicates } from '../places/duplicates';
import type { EventHub } from '../realtime/hub';
import { notifyPlaceChanged } from '../realtime/place-changes';
import { runImmediateTx, writeAuditLog } from './audit';

const RESTORABLE_PLACE_STATUSES = new Set(['active', 'closed']);

export function hidePlace(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  placeId: string,
): AdminPlaceStatusOutput {
  const now = Math.trunc(clock.now());
  runImmediateTx(h, () => {
    const row = h.sqlite.prepare('SELECT id, status FROM places WHERE id = ?').get(placeId) as
      { id: string; status: string } | undefined;
    if (row === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (row.status === 'deleted') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['place-not-active'] });
    }

    h.sqlite
      .prepare("UPDATE places SET status = 'hidden', updated_at = ? WHERE id = ?")
      .run(now, placeId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'places.hide',
      target: placeId,
      detail: { previousStatus: row.status },
    });
  });

  notifyPlaceChanged(hub, placeId, 'status');
  return { id: placeId, status: 'hidden' };
}

export function restorePlace(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  placeId: string,
): AdminPlaceStatusOutput {
  const now = Math.trunc(clock.now());
  const restoredStatus = runImmediateTx(h, () => {
    const row = h.sqlite.prepare('SELECT id, status FROM places WHERE id = ?').get(placeId) as
      { id: string; status: string } | undefined;
    if (row === undefined) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (row.status !== 'hidden') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['not-hidden'] });
    }

    const lastHide = h.sqlite
      .prepare(
        `SELECT detail FROM audit_log
          WHERE target = ? AND action IN ('places.hide', 'auto.places.hide')
          ORDER BY rowid DESC
          LIMIT 1`,
      )
      .get(placeId) as { detail: string } | undefined;

    let nextStatus = 'active';
    if (lastHide !== undefined) {
      try {
        const parsed = JSON.parse(lastHide.detail) as { previousStatus?: unknown };
        if (
          typeof parsed.previousStatus === 'string' &&
          RESTORABLE_PLACE_STATUSES.has(parsed.previousStatus)
        ) {
          nextStatus = parsed.previousStatus;
        }
      } catch {
        // Default to active on unparseable detail.
      }
    }

    h.sqlite
      .prepare('UPDATE places SET status = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, now, placeId);

    h.sqlite
      .prepare(
        `UPDATE place_reports
            SET status = 'dismissed'
          WHERE place_id = ? AND status = 'open' AND kind IN ('not_exist', 'inappropriate')`,
      )
      .run(placeId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'places.restore',
      target: placeId,
      detail: { restoredStatus: nextStatus },
    });

    return nextStatus;
  });

  notifyPlaceChanged(hub, placeId, 'status');
  return { id: placeId, status: restoredStatus };
}

export function listDuplicateGroups(h: DbHandle): AdminDuplicatesOutput {
  const reported = h.sqlite
    .prepare(
      `SELECT
         pr.place_id,
         p.name,
         p.lat,
         p.lng,
         COUNT(*) AS reports
       FROM place_reports pr
       JOIN places p ON p.id = pr.place_id
      WHERE pr.kind = 'duplicate'
        AND pr.status = 'open'
        AND p.status != 'deleted'
      GROUP BY pr.place_id
      ORDER BY MAX(pr.created_at) DESC, pr.place_id ASC`,
    )
    .all() as Array<{
    place_id: string;
    name: string;
    lat: number;
    lng: number;
    reports: number;
  }>;

  return reported.map((row) => {
    const matches = findDuplicates(h, row.name, { lat: row.lat, lng: row.lng }, 20)
      .filter((m) => m.id !== row.place_id)
      .map((m) => ({
        placeId: m.id,
        name: m.name,
        distanceM: Math.round(m.distanceM),
      }));
    return {
      placeId: row.place_id,
      name: row.name,
      reports: row.reports,
      candidates: matches,
    };
  });
}

export function hidePhoto(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  photoId: string,
): AdminOkOutput {
  const placeId = runImmediateTx(h, () => {
    const row = h.sqlite
      .prepare('SELECT id, place_id, status FROM place_photos WHERE id = ?')
      .get(photoId) as { id: string; place_id: string; status: string } | undefined;
    if (row === undefined || row.status === 'deleted') {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }

    h.sqlite.prepare("UPDATE place_photos SET status = 'hidden' WHERE id = ?").run(photoId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'photos.hide',
      target: photoId,
      detail: { placeId: row.place_id, previousStatus: row.status },
    });

    return row.place_id;
  });

  notifyPlaceChanged(hub, placeId, 'photos');
  return { ok: true };
}

export function restorePhoto(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  photoId: string,
): AdminOkOutput {
  const now = Math.trunc(clock.now());
  const placeId = runImmediateTx(h, () => {
    const row = h.sqlite
      .prepare('SELECT id, place_id, status FROM place_photos WHERE id = ?')
      .get(photoId) as { id: string; place_id: string; status: string } | undefined;
    if (row === undefined || row.status === 'deleted') {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (row.status !== 'hidden') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['not-hidden'] });
    }

    h.sqlite.prepare("UPDATE place_photos SET status = 'visible' WHERE id = ?").run(photoId);

    h.sqlite
      .prepare(
        `UPDATE reports
            SET status = 'dismissed', resolver_id = ?, resolved_at = ?
          WHERE target_kind = 'photo' AND target_id = ? AND status = 'open'`,
      )
      .run(actorId, now, photoId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'photos.restore',
      target: photoId,
      detail: { placeId: row.place_id },
    });

    return row.place_id;
  });

  notifyPlaceChanged(hub, placeId, 'photos');
  return { ok: true };
}

export function hideComment(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  visitId: string,
): AdminOkOutput {
  const placeId = runImmediateTx(h, () => {
    const row = h.sqlite
      .prepare('SELECT id, place_id, comment, comment_hidden FROM visits WHERE id = ?')
      .get(visitId) as
      { id: string; place_id: string; comment: string | null; comment_hidden: number } | undefined;
    if (row === undefined || row.comment === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }

    h.sqlite.prepare('UPDATE visits SET comment_hidden = 1 WHERE id = ?').run(visitId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'comments.hide',
      target: visitId,
      detail: { placeId: row.place_id, previousHidden: row.comment_hidden === 1 },
    });

    return row.place_id;
  });

  notifyPlaceChanged(hub, placeId, 'comments');
  return { ok: true };
}

export function restoreComment(
  h: DbHandle,
  hub: EventHub,
  clock: Clock,
  actorId: string,
  visitId: string,
): AdminOkOutput {
  const now = Math.trunc(clock.now());
  const placeId = runImmediateTx(h, () => {
    const row = h.sqlite
      .prepare('SELECT id, place_id, comment, comment_hidden FROM visits WHERE id = ?')
      .get(visitId) as
      { id: string; place_id: string; comment: string | null; comment_hidden: number } | undefined;
    if (row === undefined || row.comment === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: ADMIN_ERRORS['not-found'] });
    }
    if (row.comment_hidden === 0) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: ADMIN_ERRORS['not-hidden'] });
    }

    h.sqlite.prepare('UPDATE visits SET comment_hidden = 0 WHERE id = ?').run(visitId);

    h.sqlite
      .prepare(
        `UPDATE reports
            SET status = 'dismissed', resolver_id = ?, resolved_at = ?
          WHERE target_kind = 'comment' AND target_id = ? AND status = 'open'`,
      )
      .run(actorId, now, visitId);

    writeAuditLog(h, clock, {
      actorId,
      action: 'comments.restore',
      target: visitId,
      detail: { placeId: row.place_id },
    });

    return row.place_id;
  });

  notifyPlaceChanged(hub, placeId, 'comments');
  return { ok: true };
}
