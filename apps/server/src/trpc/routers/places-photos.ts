import {
  placesPhotosInput,
  placesPhotosOutput,
  placesRemovePhotoInput,
  placesRemovePhotoOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router, userProcedure } from '../init';

export const placesPhotosRouter = router({
  photos: publicProcedure
    .input(placesPhotosInput)
    .output(placesPhotosOutput)
    .query(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: places.photos' });
    }),

  removePhoto: userProcedure
    .input(placesRemovePhotoInput)
    .output(placesRemovePhotoOutput)
    .mutation(() => {
      throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: 'not implemented: places.removePhoto',
      });
    }),
});
