/**
 * Wire contracts for the `safety` router (`rules.md` §5,
 * `data-and-api.md` §2 `safety`): blocks and reports. The reason and target
 * values mirror the `reports` table's CHECK lists in `apps/server/src/db/enums.ts`.
 */
import { z } from 'zod';

import {
  REPORT_NOTE_MAX_CHARS,
  SAFETY_CONTACT_NAME_MAX_CHARS,
  SAFETY_CONTACTS_MAX,
} from './constants';
import { peopleGhostInput } from './people-api';
import { colour, displayName, id, species, visibility } from './schemas';

/** `reports.reason` values. */
export const reportReason = z.enum(['harass', 'scam', 'inappropriate', 'impersonation', 'other']);

export type ReportReason = z.infer<typeof reportReason>;

/** `reports.target_kind` values. */
export const reportTargetKind = z.enum(['user', 'message', 'meal', 'place', 'comment', 'photo']);

export type ReportTargetKind = z.infer<typeof reportTargetKind>;

/**
 * `safety.reports.create` input: the target, the reason and an optional note.
 * A report may address a stranger by today's ghost id instead of a target id;
 * the server resolves it before storing the report.
 */
export const reportCreateInput = z
  .object({
    targetKind: reportTargetKind,
    targetId: z.string().min(1).optional(),
    /** Today's ghost id of the reported stranger (user reports only). */
    ghostId: peopleGhostInput.shape.ghostId.optional(),
    /** The reported user, when the target is one of their rows. */
    targetUserId: id.optional(),
    reason: reportReason,
    note: z.string().trim().max(REPORT_NOTE_MAX_CHARS).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.ghostId !== undefined) {
      if (value.targetKind !== 'user') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ghostId'],
          message: 'ghost reports are user reports',
        });
      }
      return;
    }
    if (value.targetId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetId'],
        message: 'targetId is required',
      });
    }
  });

export type ReportCreateInput = z.infer<typeof reportCreateInput>;

export const reportCreateOutput = z.object({ ok: z.literal(true) });

export type ReportCreateOutput = z.infer<typeof reportCreateOutput>;

/** `safety.goInvisible` result: the mode the undo returns to. */
export const goInvisibleOutput = z.object({ previousMode: visibility });

export type GoInvisibleOutput = z.infer<typeof goInvisibleOutput>;

/** One safety contact; the phone is stored E.164 but shown as entered. */
export const safetyContactSchema = z
  .object({
    id,
    name: z.string(),
    phone: z.string(),
    notifyAfterMeal: z.boolean(),
  })
  .strict();

export type SafetyContact = z.infer<typeof safetyContactSchema>;

export const safetyContactsListOutput = z.object({ items: z.array(safetyContactSchema) });

export type SafetyContactsListOutput = z.infer<typeof safetyContactsListOutput>;

export const safetyContactAddInput = z.object({
  name: z.string().trim().min(1).max(SAFETY_CONTACT_NAME_MAX_CHARS),
  phone: z.string().trim().min(1).max(32),
});

export type SafetyContactAddInput = z.infer<typeof safetyContactAddInput>;

export const safetyContactAddOutput = safetyContactSchema;

export type SafetyContactAddOutput = z.infer<typeof safetyContactAddOutput>;

export const safetyContactUpdateInput = safetyContactAddInput.partial().extend({ id });

export type SafetyContactUpdateInput = z.infer<typeof safetyContactUpdateInput>;

export const safetyContactUpdateOutput = safetyContactSchema;

export type SafetyContactUpdateOutput = z.infer<typeof safetyContactUpdateOutput>;

export const safetyContactRemoveInput = z.object({ id });

export type SafetyContactRemoveInput = z.infer<typeof safetyContactRemoveInput>;

export const safetyContactRemoveOutput = z.object({ ok: z.literal(true) });

export type SafetyContactRemoveOutput = z.infer<typeof safetyContactRemoveOutput>;

/** One of my reports; the target's identity is never echoed back. */
export const myReportSchema = z
  .object({
    id,
    targetKind: reportTargetKind,
    reason: reportReason,
    note: z.string().nullable(),
    status: z.enum(['open', 'actioned', 'dismissed']),
    createdAt: z.number().int(),
  })
  .strict();

export type MyReport = z.infer<typeof myReportSchema>;

export const myReportsOutput = z.object({ items: z.array(myReportSchema) });

export type MyReportsOutput = z.infer<typeof myReportsOutput>;

/** `TRPCError.message` values the safety contact procedures throw. */
export const SAFETY_ERRORS = {
  contactsFull: `最多 ${SAFETY_CONTACTS_MAX} 位安全聯絡人`,
  phoneInvalid: '電話號碼格式不對',
  contactNotFound: '找不到這位聯絡人',
} as const;

export type SafetyError = (typeof SAFETY_ERRORS)[keyof typeof SAFETY_ERRORS];

/** A block addresses a known user id or a stranger's today ghost id. */
export const blockAddInput = z
  .object({ userId: id.optional(), ghostId: peopleGhostInput.shape.ghostId.optional() })
  .refine((value) => (value.userId === undefined) !== (value.ghostId === undefined), {
    message: 'exactly one of userId or ghostId is required',
  });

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
