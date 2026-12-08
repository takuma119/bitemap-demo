import { navRouteInput, navRouteOutput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { router, userProcedure } from '../init';

export const navRouter = router({
  route: userProcedure
    .input(navRouteInput)
    .output(navRouteOutput)
    .query(() => {
      throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: 'not implemented: nav.route' });
    }),
});
