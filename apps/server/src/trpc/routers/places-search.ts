/**
 * Map-search procedures (WP2.5): search and recent searches. Bodies land in
 * WP2.5; the schemas fix the client types now.
 */
import {
  clearRecentSearchInput,
  recentSearchInput,
  searchInput,
  searchOutput,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { publicProcedure, router, userProcedure } from '../init';

function notImplemented(): never {
  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });
}

export const placesSearchRouter = router({
  search: publicProcedure
    .input(searchInput)
    .output(searchOutput)
    .query(() => notImplemented()),

  recentSearches: userProcedure.output(z.array(z.string())).query(() => notImplemented()),

  addRecentSearch: userProcedure
    .input(recentSearchInput)
    .output(z.object({ ok: z.boolean() }))
    .mutation(() => notImplemented()),

  clearRecentSearch: userProcedure
    .input(clearRecentSearchInput)
    .output(z.object({ ok: z.boolean() }))
    .mutation(() => notImplemented()),
});
