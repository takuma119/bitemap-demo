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
import { TRPCError } from '@trpc/server';

import { adminProcedure, router } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const adminRouter = router({
  reports: router({
    queue: adminProcedure
      .input(adminReportsQueueInput.optional())
      .output(adminReportsQueueOutput)
      .query(() => notImplemented()),
    resolve: adminProcedure
      .input(adminReportsResolveInput)
      .output(adminReportsResolveOutput)
      .mutation(() => notImplemented()),
  }),
  users: router({
    list: adminProcedure
      .input(adminUsersListInput.optional())
      .output(adminUsersListOutput)
      .query(() => notImplemented()),
    ban: adminProcedure
      .input(adminBanUserInput)
      .output(adminUserSchema)
      .mutation(() => notImplemented()),
    unban: adminProcedure
      .input(adminUserIdInput)
      .output(adminUserSchema)
      .mutation(() => notImplemented()),
  }),
  places: router({
    hide: adminProcedure
      .input(adminPlaceIdInput)
      .output(adminPlaceStatusOutput)
      .mutation(() => notImplemented()),
    restore: adminProcedure
      .input(adminPlaceIdInput)
      .output(adminPlaceStatusOutput)
      .mutation(() => notImplemented()),
    merge: adminProcedure
      .input(adminMergeInput)
      .output(adminMergeOutput)
      .mutation(() => notImplemented()),
    duplicates: adminProcedure.output(adminDuplicatesOutput).query(() => notImplemented()),
  }),
  photos: router({
    hide: adminProcedure
      .input(adminPhotoIdInput)
      .output(adminOkOutput)
      .mutation(() => notImplemented()),
    restore: adminProcedure
      .input(adminPhotoIdInput)
      .output(adminOkOutput)
      .mutation(() => notImplemented()),
  }),
  comments: router({
    hide: adminProcedure
      .input(adminCommentInput)
      .output(adminOkOutput)
      .mutation(() => notImplemented()),
    restore: adminProcedure
      .input(adminCommentInput)
      .output(adminOkOutput)
      .mutation(() => notImplemented()),
  }),
  mock: router({
    status: adminProcedure.output(mockStatusSchema).query(() => notImplemented()),
  }),
});
