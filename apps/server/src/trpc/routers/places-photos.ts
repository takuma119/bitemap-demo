import {
  PHOTO_ERRORS,
  placesPhotosInput,
  placesPhotosOutput,
  placesRemovePhotoInput,
  placesRemovePhotoOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { PhotoError } from '../../photos/errors';
import { listPhotos, removePhoto } from '../../photos/upload';
import { publicProcedure, router, userProcedure } from '../init';

export const placesPhotosRouter = router({
  photos: publicProcedure
    .input(placesPhotosInput)
    .output(placesPhotosOutput)
    .query(({ ctx, input }) => {
      return listPhotos(ctx.h, ctx.userId, input.id);
    }),

  removePhoto: userProcedure
    .input(placesRemovePhotoInput)
    .output(placesRemovePhotoOutput)
    .mutation(async ({ ctx, input }) => {
      if (ctx.media === undefined) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'media store not configured',
        });
      }
      try {
        await removePhoto(
          { h: ctx.h, hub: ctx.hub, clock: ctx.clock, media: ctx.media },
          { userId: ctx.userId, photoId: input.photoId, now: ctx.clock.now() },
        );
      } catch (err) {
        if (err instanceof PhotoError) {
          if (err.code === PHOTO_ERRORS['not-found']) {
            throw new TRPCError({ code: 'NOT_FOUND', message: '找不到照片' });
          }
          if (err.code === PHOTO_ERRORS['not-allowed']) {
            throw new TRPCError({ code: 'FORBIDDEN', message: '無法刪除這張照片' });
          }
        }
        throw err;
      }
      return { ok: true as const };
    }),
});
