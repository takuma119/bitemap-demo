import {
  WARDROBE_ERRORS,
  wardrobeBuyInput,
  wardrobeBuyOutput,
  wardrobeCatalogOutput,
  wardrobeEquipInput,
  wardrobeEquippedSchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { WardrobeServiceError, buyItem, equipItems, wardrobeCatalog } from '../../wardrobe/service';
import { router, userProcedure } from '../init';

function mapWardrobeError(err: unknown): never {
  if (err instanceof WardrobeServiceError) {
    switch (err.code) {
      case WARDROBE_ERRORS.notFound:
        throw new TRPCError({ code: 'NOT_FOUND', message: err.code });
      case WARDROBE_ERRORS.owned:
        throw new TRPCError({ code: 'CONFLICT', message: err.code });
      case WARDROBE_ERRORS.unlockOnly:
      case WARDROBE_ERRORS.insufficient:
      case WARDROBE_ERRORS.notOwned:
      case WARDROBE_ERRORS.accSlotLocked:
        throw new TRPCError({ code: 'BAD_REQUEST', message: err.code });
    }
  }
  throw err;
}

export const wardrobeRouter = router({
  catalog: userProcedure.output(wardrobeCatalogOutput).query(({ ctx }) => {
    try {
      return wardrobeCatalog(ctx.h, ctx.userId, ctx.clock.now());
    } catch (err) {
      mapWardrobeError(err);
    }
  }),

  buy: userProcedure
    .input(wardrobeBuyInput)
    .output(wardrobeBuyOutput)
    .mutation(({ ctx, input }) => {
      try {
        return buyItem(ctx.h, ctx.userId, input.itemId, ctx.clock.now());
      } catch (err) {
        mapWardrobeError(err);
      }
    }),

  equip: userProcedure
    .input(wardrobeEquipInput)
    .output(wardrobeEquippedSchema)
    .mutation(({ ctx, input }) => {
      try {
        return equipItems(ctx.h, ctx.userId, input);
      } catch (err) {
        mapWardrobeError(err);
      }
    }),
});
