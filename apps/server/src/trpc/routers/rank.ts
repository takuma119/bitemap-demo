import {
  rankFriendsOutputSchema,
  rankPlacesInputSchema,
  rankPlacesOutputSchema,
} from '@bitemap/shared';

import { publicProcedure, router, userProcedure } from '../init';

export const rankRouter = router({
  places: publicProcedure
    .input(rankPlacesInputSchema)
    .output(rankPlacesOutputSchema)
    .query(() => {
      throw new Error('not implemented: WP5.7');
    }),
  friends: userProcedure.output(rankFriendsOutputSchema).query(() => {
    throw new Error('not implemented: WP5.7');
  }),
});
