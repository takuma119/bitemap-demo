/**
 * People procedures (`data-and-api.md` §2 `people`): the stranger card resolved
 * by today's ghost id.
 */
import { ghostCardSchema, peopleGhostInput } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { resolveGhost } from '../../privacy/resolve-ghost';
import { router, userProcedure } from '../init';

export const peopleRouter = router({
  ghost: userProcedure
    .input(peopleGhostInput)
    .output(ghostCardSchema)
    .query(({ ctx, input }) => {
      const resolved = resolveGhost(ctx, input.ghostId);
      if (resolved === null) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'ghost not found' });
      }
      const ghost = resolved.ghost;
      return ghostCardSchema.parse({
        ghostId: ghost.ghostId,
        alias: ghost.alias,
        species: ghost.species,
        colour: ghost.colour,
        hat: ghost.hat,
        state: ghost.state,
        titleKey: ghost.titleKey,
        tasteTags: ghost.tasteTags,
        reliability: ghost.reliability,
        sameSchool: ghost.sameSchool,
        intent: ghost.intent,
      });
    }),
});
