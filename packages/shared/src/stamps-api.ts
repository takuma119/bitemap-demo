import { z } from 'zod';

import { cuisineKey, id } from './schemas';

export const visitStatusSchema = z.enum(['dwelling', 'counted', 'voided', 'skipped']);
export type VisitStatus = z.infer<typeof visitStatusSchema>;

export const visitMethodSchema = z.enum(['auto', 'manual']);
export type VisitMethod = z.infer<typeof visitMethodSchema>;

export const voidReasonSchema = z.enum(['gap', 'out']);
export type VoidReason = z.infer<typeof voidReasonSchema>;

export const visitSummarySchema = z.object({
  visitId: id,
  placeId: id,
  placeName: z.string(),
  category: cuisineKey,
  status: visitStatusSchema,
  arrivedAt: z.number().int(),
  dwellMs: z.number().int().min(0),
  pressed: z.boolean(),
  countedAt: z.number().int().nullable(),
  method: visitMethodSchema.nullable(),
  nav: z.boolean(),
  voidReason: voidReasonSchema.nullable(),
});
export type VisitSummary = z.infer<typeof visitSummarySchema>;

export const stampsVisitInput = z.object({ visitId: id });
export type StampsVisitInput = z.infer<typeof stampsVisitInput>;

export const stampsVisitRewardsSchema = z.object({
  stampBites: z.number().int(),
  stampCapped: z.boolean(),
  firstVisitBites: z.number().int(),
  xp: z.number().int(),
});
export type StampsVisitRewards = z.infer<typeof stampsVisitRewardsSchema>;

export const stampsVisitGearSchema = z.object({
  cuisine: cuisineKey,
  count: z.number().int(),
  need: z.number().int(),
  hatItemId: z.string(),
  hatZh: z.string(),
  unlocked: z.boolean(),
});
export type StampsVisitGear = z.infer<typeof stampsVisitGearSchema>;

export const stampsVisitOutput = visitSummarySchema.extend({
  visitNumber: z.number().int().min(1),
  firstVisit: z.boolean(),
  distinctPlaces: z.number().int().min(0),
  rewards: stampsVisitRewardsSchema.nullable(),
  gear: stampsVisitGearSchema.nullable(),
  comment: z.string().nullable(),
});
export type StampsVisitOutput = z.infer<typeof stampsVisitOutput>;

export const stampsPressInput = z.object({ visitId: id });
export type StampsPressInput = z.infer<typeof stampsPressInput>;

export const stampsSkipInput = z.object({ visitId: id });
export type StampsSkipInput = z.infer<typeof stampsSkipInput>;

export const stampsNotifyInput = z.object({ visitId: id });
export type StampsNotifyInput = z.infer<typeof stampsNotifyInput>;

export const stampsSwitchPlaceInput = z.object({ visitId: id, placeId: id });
export type StampsSwitchPlaceInput = z.infer<typeof stampsSwitchPlaceInput>;

export const stampsSwitchCandidatesInput = z.object({ visitId: id });
export type StampsSwitchCandidatesInput = z.infer<typeof stampsSwitchCandidatesInput>;

export const stampsSwitchCandidateSchema = z.object({
  id,
  name: z.string(),
  category: cuisineKey,
  distanceM: z.number().int(),
});
export type StampsSwitchCandidate = z.infer<typeof stampsSwitchCandidateSchema>;

export const stampsSwitchCandidatesOutput = z.array(stampsSwitchCandidateSchema);
export type StampsSwitchCandidatesOutput = z.infer<typeof stampsSwitchCandidatesOutput>;

export const stampsCommentInput = z.object({
  visitId: id,
  text: z.string().trim().min(1).max(30),
});
export type StampsCommentInput = z.infer<typeof stampsCommentInput>;

export const stampsCommentOutput = z.object({
  bites: z.number().int(),
  xp: z.number().int(),
});
export type StampsCommentOutput = z.infer<typeof stampsCommentOutput>;

export const presenceUpdateOutput = z.object({
  townId: id.nullable(),
  inTown: z.boolean(),
  visit: visitSummarySchema.nullable(),
});
export type PresenceUpdateOutput = z.infer<typeof presenceUpdateOutput>;

export const STAMP_ERRORS = {
  notFound: 'not-found',
  notActive: 'not-active',
  tooFar: 'too-far',
  notCounted: 'not-counted',
  alreadyCommented: 'already-commented',
} as const;
export type StampError = (typeof STAMP_ERRORS)[keyof typeof STAMP_ERRORS];
