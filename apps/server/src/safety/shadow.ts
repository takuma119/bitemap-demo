/**
 * Shadow restriction (`rules.md` §5): a user with `SHADOW_REPORT_THRESHOLD`
 * open reports from distinct reporters within the window has their
 * contributions held for review.
 */
import { SHADOW_REPORT_THRESHOLD, SHADOW_REPORT_WINDOW_MS } from '@bitemap/shared';
import { and, eq, gt } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { reports } from '../db/schema';

/** The distinct reporters with an open report against `userId` in the window. */
export function shadowReporters(h: DbHandle, userId: string, now: number): Set<string> {
  const rows = h.db
    .select({ reporterId: reports.reporterId })
    .from(reports)
    .where(
      and(
        eq(reports.targetUserId, userId),
        eq(reports.status, 'open'),
        gt(reports.createdAt, now - SHADOW_REPORT_WINDOW_MS),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.reporterId));
}

/** True when the user's contributions must be held for review. */
export function isShadowRestricted(h: DbHandle, userId: string, now: number): boolean {
  return shadowReporters(h, userId, now).size >= SHADOW_REPORT_THRESHOLD;
}
