import {
  adminBanUserInput,
  adminCommentInput,
  adminDuplicatesOutput,
  adminMergeInput,
  adminMergeOutput,
  adminOkOutput,
  adminPhotoIdInput,
  adminPlaceIdInput,
  adminPlaceStatusOutput,
  adminReportsQueueInput,
  adminReportsQueueOutput,
  adminReportsResolveInput,
  adminReportsResolveOutput,
  adminUserIdInput,
  adminUserSchema,
  adminUsersListInput,
  adminUsersListOutput,
  mockStatusSchema,
} from '@bitemap/shared';

import { mergePlaces } from '../../admin/merge';
import {
  hideComment,
  hidePhoto,
  hidePlace,
  listDuplicateGroups,
  restoreComment,
  restorePhoto,
  restorePlace,
} from '../../admin/places';
import { listReportsQueue, resolveReports } from '../../admin/reports';
import { banUser, listUsers, unbanUser } from '../../admin/users';
import { mockStatus } from '../../mock/status';
import { adminProcedure, router } from '../init';

export const adminRouter = router({
  reports: router({
    queue: adminProcedure
      .input(adminReportsQueueInput.optional())
      .output(adminReportsQueueOutput)
      .query(({ ctx, input }) => listReportsQueue(ctx.h, input)),
    resolve: adminProcedure
      .input(adminReportsResolveInput)
      .output(adminReportsResolveOutput)
      .mutation(({ ctx, input }) => resolveReports(ctx.h, ctx.clock, ctx.userId, input)),
  }),
  users: router({
    list: adminProcedure
      .input(adminUsersListInput.optional())
      .output(adminUsersListOutput)
      .query(({ ctx, input }) => listUsers(ctx.h, input)),
    ban: adminProcedure
      .input(adminBanUserInput)
      .output(adminUserSchema)
      .mutation(({ ctx, input }) =>
        banUser(
          { h: ctx.h, hub: ctx.hub, presence: ctx.presence, clock: ctx.clock },
          ctx.userId,
          input,
        ),
      ),
    unban: adminProcedure
      .input(adminUserIdInput)
      .output(adminUserSchema)
      .mutation(({ ctx, input }) => unbanUser(ctx.h, ctx.clock, ctx.userId, input.userId)),
  }),
  places: router({
    hide: adminProcedure
      .input(adminPlaceIdInput)
      .output(adminPlaceStatusOutput)
      .mutation(({ ctx, input }) =>
        hidePlace(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.placeId),
      ),
    restore: adminProcedure
      .input(adminPlaceIdInput)
      .output(adminPlaceStatusOutput)
      .mutation(({ ctx, input }) =>
        restorePlace(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.placeId),
      ),
    merge: adminProcedure
      .input(adminMergeInput)
      .output(adminMergeOutput)
      .mutation(({ ctx, input }) =>
        mergePlaces(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.keepId, input.dropId, {
          includeMock: ctx.mockWorld ?? true,
        }),
      ),
    duplicates: adminProcedure
      .output(adminDuplicatesOutput)
      .query(({ ctx }) => listDuplicateGroups(ctx.h)),
  }),
  photos: router({
    hide: adminProcedure
      .input(adminPhotoIdInput)
      .output(adminOkOutput)
      .mutation(({ ctx, input }) =>
        hidePhoto(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.photoId),
      ),
    restore: adminProcedure
      .input(adminPhotoIdInput)
      .output(adminOkOutput)
      .mutation(({ ctx, input }) =>
        restorePhoto(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.photoId),
      ),
  }),
  comments: router({
    hide: adminProcedure
      .input(adminCommentInput)
      .output(adminOkOutput)
      .mutation(({ ctx, input }) =>
        hideComment(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.visitId),
      ),
    restore: adminProcedure
      .input(adminCommentInput)
      .output(adminOkOutput)
      .mutation(({ ctx, input }) =>
        restoreComment(ctx.h, ctx.hub, ctx.clock, ctx.userId, input.visitId),
      ),
  }),
  mock: router({
    status: adminProcedure.output(mockStatusSchema).query(({ ctx }) =>
      mockStatus(ctx.h, {
        mockWorld: ctx.mockWorld ?? true,
        driverMode: ctx.mockDriverMode ?? 'off',
        driverRunning: ctx.mockDriver?.running ?? false,
      }),
    ),
  }),
});
