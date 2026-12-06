/**
 * People procedures (`data-and-api.md` §2 `people`): the stranger card resolved
 * by today's ghost id.
 */
import { ghostCardSchema, peopleGhostInput, taipeiDay } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { assembleEntries, loadViewer } from '../../privacy/assemble';
import { ghostIdFor } from '../../privacy/alias';
import { viewFor } from '../../privacy/engine';
import { router, userProcedure } from '../init';

export const peopleRouter = router({
  ghost: userProcedure
    .input(peopleGhostInput)
    .output(ghostCardSchema)
    .query(({ ctx, input }) => {
      const keys = ctx.keys;
      if (keys === undefined) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'social keys unavailable',
        });
      }
      const now = ctx.clock.now();
      const viewer = loadViewer(ctx.h, ctx.presence, ctx.userId, now);
      const engineKeys = { alias: keys.alias, ghost: keys.ghost, jitter: keys.jitter };
      const day = taipeiDay(now);
      const entries = assembleEntries({
        h: ctx.h,
        presence: ctx.presence,
        viewer,
        now,
        keys: engineKeys,
        mockWorld: ctx.mockWorld,
      });

      for (const entry of entries) {
        if (ghostIdFor(entry.subject.userId, day, keys.ghost) !== input.ghostId) continue;
        const view = viewFor(viewer, entry, now, engineKeys);
        if (view !== null && view.kind === 'ghost') {
          const ghost = view.ghost;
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
        }
      }

      throw new TRPCError({ code: 'NOT_FOUND', message: 'ghost not found' });
    }),
});
