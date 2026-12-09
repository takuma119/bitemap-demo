import { z } from 'zod';

import { id } from './schemas';

export const ADMIN_TARGET_KINDS = ['place', 'photo', 'comment', 'user', 'message', 'meal'] as const;

export const adminTargetKindSchema = z.enum(ADMIN_TARGET_KINDS);
export type AdminTargetKind = z.infer<typeof adminTargetKindSchema>;

export const adminReportGroupSchema = z.object({
  targetKind: adminTargetKindSchema,
  targetId: z.string(),
  label: z.string(),
  state: z.string(),
  reasons: z.array(z.string()),
  reporters: z.number().int().min(0),
  latestAt: z.number().int(),
  href: z.string().nullable(),
});
export type AdminReportGroup = z.infer<typeof adminReportGroupSchema>;

export const adminReportsQueueInput = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type AdminReportsQueueInput = z.infer<typeof adminReportsQueueInput>;

export const adminReportsQueueOutput = z.object({
  items: z.array(adminReportGroupSchema),
  nextCursor: z.string().nullable(),
});
export type AdminReportsQueueOutput = z.infer<typeof adminReportsQueueOutput>;

export const adminReportsResolveInput = z.object({
  targetKind: adminTargetKindSchema,
  targetId: z.string().min(1),
  action: z.enum(['dismiss', 'actioned']),
});
export type AdminReportsResolveInput = z.infer<typeof adminReportsResolveInput>;

export const adminReportsResolveOutput = z.object({
  closed: z.number().int().min(0),
});
export type AdminReportsResolveOutput = z.infer<typeof adminReportsResolveOutput>;

export const adminUserSchema = z.object({
  id,
  displayName: z.string(),
  handle: z.string().nullable(),
  status: z.enum(['active', 'banned', 'deleted']),
  role: z.enum(['user', 'admin']),
  isMock: z.boolean(),
  createdAt: z.number().int(),
  openReports: z.number().int().min(0),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUsersListInput = z.object({
  q: z.string().max(40).optional(),
  status: z.enum(['active', 'banned']).optional(),
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type AdminUsersListInput = z.infer<typeof adminUsersListInput>;

export const adminUsersListOutput = z.object({
  items: z.array(adminUserSchema),
  nextCursor: z.string().nullable(),
});
export type AdminUsersListOutput = z.infer<typeof adminUsersListOutput>;

export const adminUserIdInput = z.object({
  userId: id,
});
export type AdminUserIdInput = z.infer<typeof adminUserIdInput>;

export const adminBanUserInput = z.object({
  userId: id,
  reason: z.string().max(200).optional(),
});
export type AdminBanUserInput = z.infer<typeof adminBanUserInput>;

export const adminPlaceIdInput = z.object({
  placeId: id,
});
export type AdminPlaceIdInput = z.infer<typeof adminPlaceIdInput>;

export const adminPlaceStatusOutput = z.object({
  id,
  status: z.string(),
});
export type AdminPlaceStatusOutput = z.infer<typeof adminPlaceStatusOutput>;

export const adminMergeInput = z.object({
  keepId: id,
  dropId: id,
});
export type AdminMergeInput = z.infer<typeof adminMergeInput>;

export const adminMergeOutput = z.object({
  keepId: id,
  moved: z.record(z.string(), z.number().int().min(0)),
});
export type AdminMergeOutput = z.infer<typeof adminMergeOutput>;

export const adminDuplicateCandidateSchema = z.object({
  placeId: id,
  name: z.string(),
  distanceM: z.number().int().min(0),
});
export type AdminDuplicateCandidate = z.infer<typeof adminDuplicateCandidateSchema>;

export const adminDuplicateGroupSchema = z.object({
  placeId: id,
  name: z.string(),
  reports: z.number().int().min(1),
  candidates: z.array(adminDuplicateCandidateSchema),
});
export type AdminDuplicateGroup = z.infer<typeof adminDuplicateGroupSchema>;

export const adminDuplicatesOutput = z.array(adminDuplicateGroupSchema);
export type AdminDuplicatesOutput = z.infer<typeof adminDuplicatesOutput>;

export const adminPhotoIdInput = z.object({
  photoId: id,
});
export type AdminPhotoIdInput = z.infer<typeof adminPhotoIdInput>;

export const adminCommentInput = z.object({
  visitId: id,
});
export type AdminCommentInput = z.infer<typeof adminCommentInput>;

export const adminOkOutput = z.object({
  ok: z.literal(true),
});
export type AdminOkOutput = z.infer<typeof adminOkOutput>;

export const mockCountPairSchema = z.object({
  mock: z.number().int().min(0),
  real: z.number().int().min(0),
});
export type MockCountPair = z.infer<typeof mockCountPairSchema>;

export const mockStatusSchema = z.object({
  mockWorld: z.boolean(),
  driver: z.object({
    mode: z.enum(['off', 'manual', 'auto']),
    running: z.boolean(),
  }),
  counts: z.object({
    users: mockCountPairSchema,
    places: mockCountPairSchema,
    visits: mockCountPairSchema,
    meals: mockCountPairSchema,
    intents: mockCountPairSchema,
    conversations: mockCountPairSchema,
    messages: mockCountPairSchema,
    friendships: mockCountPairSchema,
  }),
});
export type MockStatus = z.infer<typeof mockStatusSchema>;

export const ADMIN_ERRORS = {
  'not-found': 'not-found',
  'cannot-ban-admin': 'cannot-ban-admin',
  'cannot-ban-self': 'cannot-ban-self',
  'not-banned': 'not-banned',
  'same-place': 'same-place',
  'place-not-active': 'place-not-active',
  'not-hidden': 'not-hidden',
} as const;
export type AdminErrorCode = (typeof ADMIN_ERRORS)[keyof typeof ADMIN_ERRORS];
