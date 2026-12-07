/**
 * Wire contracts for the `safety` router (`rules.md` §5,
 * `data-and-api.md` §2 `safety`): blocks and reports. The reason and target
 * values mirror the `reports` table's CHECK lists in `apps/server/src/db/enums.ts`.
 */
import { z } from 'zod';

import { REPORT_NOTE_MAX_CHARS } from './constants';
import { colour, displayName, id, species } from './schemas';

/** `reports.reason` values. */
export const reportReason = z.enum(['harass', 'scam', 'inappropriate', 'impersonation', 'other']);

export type ReportReason = z.infer<typeof reportReason>;

/** `reports.target_kind` values. */
export const reportTargetKind = z.enum(['user', 'message', 'meal', 'place', 'comment', 'photo']);

export type ReportTargetKind = z.infer<typeof reportTargetKind>;

/** `safety.reports.create` input: the target, the reason and an optional note. */
export const reportCreateInput = z.object({
  targetKind: reportTargetKind,
  targetId: z.string().min(1),
  /** The reported user, when the target is one of their rows. */
  targetUserId: id.optional(),
  reason: reportReason,
  note: z.string().trim().max(REPORT_NOTE_MAX_CHARS).optional(),
});

export type ReportCreateInput = z.infer<typeof reportCreateInput>;

export const reportCreateOutput = z.object({ ok: z.literal(true) });

export type ReportCreateOutput = z.infer<typeof reportCreateOutput>;

export const blockAddInput = z.object({ userId: id });

export type BlockAddInput = z.infer<typeof blockAddInput>;

export const blockRemoveInput = z.object({ userId: id });

export type BlockRemoveInput = z.infer<typeof blockRemoveInput>;

/** The people I blocked (the blocked person is never told). */
export const blockListOutput = z.object({
  items: z.array(
    z.object({
      userId: id,
      displayName,
      species,
      colour,
      blockedAt: z.number().int(),
    }),
  ),
});

export type BlockListOutput = z.infer<typeof blockListOutput>;
