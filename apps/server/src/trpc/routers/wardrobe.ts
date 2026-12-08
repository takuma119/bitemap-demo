import {
  wardrobeBuyInput,
  wardrobeBuyOutput,
  wardrobeCatalogOutput,
  wardrobeEquipInput,
  wardrobeEquippedSchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

export const wardrobeRouter = router({
  catalog: userProcedure.output(wardrobeCatalogOutput).query(() => {
    throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: wardrobe.catalog' });
  }),

  buy: userProcedure
    .input(wardrobeBuyInput)
    .output(wardrobeBuyOutput)
    .mutation(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: wardrobe.buy' });
    }),

  equip: userProcedure
    .input(wardrobeEquipInput)
    .output(wardrobeEquippedSchema)
    .mutation(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: wardrobe.equip' });
    }),
});
