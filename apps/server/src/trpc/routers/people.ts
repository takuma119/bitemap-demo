/**
 * People procedures (`data-and-api.md` §2 `people`). WP3.1 implements the
 * stranger card; the body still throws NOT_IMPLEMENTED.
 */
import { ghostCardSchema, peopleGhostInput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

export const peopleRouter = router({
  ghost: userProcedure
    .input(peopleGhostInput)
    .output(ghostCardSchema)
    .query(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
    }),
});
