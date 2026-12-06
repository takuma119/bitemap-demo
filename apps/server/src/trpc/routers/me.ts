import {
  budgetBand as budgetBandSchema,
  colour as colourSchema,
  levelForXp,
  species as speciesSchema,
  tasteTag as tasteTagSchema,
  visibility as visibilitySchema,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { createStarterPack } from '../../mock/starter-pack';
import { items, profileTasteTags, profiles, towns, userItems } from '../../db/schema';
import { publicProcedure, router, userProcedure } from '../init';

/** The profile columns `me.get` needs; the town join fills the rest. */
const displayNameSchema = z.string().trim().min(1).max(10);

function nowMs(clock: { now: () => number }): number {
  return Math.trunc(clock.now());
}

function profileMissing(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'profile not found' });
}

export const meRouter = router({
  whoami: publicProcedure.query(({ ctx }) => (ctx.userId === null ? null : { userId: ctx.userId })),

  get: userProcedure.query(({ ctx }) => {
    const profile = ctx.h.db.select().from(profiles).where(eq(profiles.userId, ctx.userId)).get();
    if (profile === undefined) return profileMissing();

    const progress = levelForXp(profile.totalXp);

    const town =
      profile.townId === null
        ? null
        : (ctx.h.db
            .select({
              id: towns.id,
              slug: towns.slug,
              name: towns.name,
              short: towns.short,
              centerLat: towns.centerLat,
              centerLng: towns.centerLng,
              radiusM: towns.radiusM,
            })
            .from(towns)
            .where(eq(towns.id, profile.townId))
            .get() ?? null);

    const tasteTags = ctx.h.db
      .select({ tagKey: profileTasteTags.tagKey })
      .from(profileTasteTags)
      .where(eq(profileTasteTags.userId, ctx.userId))
      .orderBy(asc(profileTasteTags.position))
      .all()
      .map((row) => row.tagKey);

    return {
      userId: profile.userId,
      displayName: profile.displayName,
      handle: profile.handle,
      species: profile.species,
      colour: profile.colour,
      hat: profile.hat,
      acc: profile.acc,
      budgetBand: profile.budgetBand,
      visibility: profile.visibility,
      townId: profile.townId,
      town,
      tasteTags,
      onboardingDone: profile.onboardingDoneAt !== null,
      totalXp: profile.totalXp,
      level: progress.level,
      xpIntoLevel: progress.xpIntoLevel,
      xpToNext: progress.xpToNext,
      bitesBalance: profile.bitesBalance,
      titleKey: profile.titleKey,
    };
  }),

  setCreature: userProcedure
    .input(
      z.object({
        displayName: displayNameSchema.optional(),
        species: speciesSchema,
        colour: colourSchema,
      }),
    )
    .mutation(({ ctx, input }) => {
      const now = nowMs(ctx.clock);
      const updated = ctx.h.db
        .update(profiles)
        .set({
          ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
          species: input.species,
          colour: input.colour,
          updatedAt: now,
        })
        .where(eq(profiles.userId, ctx.userId))
        .returning({
          displayName: profiles.displayName,
          handle: profiles.handle,
          species: profiles.species,
          colour: profiles.colour,
        })
        .get();
      if (updated === undefined) return profileMissing();

      // Both the picked species and colour are owned free from now on.
      const wanted = [`species:${input.species}`, `colour:${input.colour}`];
      const available = ctx.h.db
        .select({ id: items.id })
        .from(items)
        .where(inArray(items.id, wanted))
        .all()
        .map((row) => row.id);
      if (available.length > 0) {
        ctx.h.db
          .insert(userItems)
          .values(
            available.map((itemId) => ({
              userId: ctx.userId,
              itemId,
              source: 'onboarding' as const,
              acquiredAt: now,
              createdAt: now,
            })),
          )
          .onConflictDoNothing()
          .run();
      }

      return updated;
    }),

  setTaste: userProcedure
    .input(
      z.object({
        tags: z.array(tasteTagSchema).max(3),
        budgetBand: budgetBandSchema,
      }),
    )
    .mutation(({ ctx, input }) => {
      const tags = [...new Set(input.tags)];
      const now = nowMs(ctx.clock);

      ctx.h.db.transaction((tx) => {
        tx.delete(profileTasteTags).where(eq(profileTasteTags.userId, ctx.userId)).run();
        if (tags.length > 0) {
          tx.insert(profileTasteTags)
            .values(
              tags.map((tagKey, position) => ({
                userId: ctx.userId,
                tagKey,
                position,
                createdAt: now,
              })),
            )
            .run();
        }
        const changed = tx
          .update(profiles)
          .set({ budgetBand: input.budgetBand, updatedAt: now })
          .where(eq(profiles.userId, ctx.userId))
          .run().changes;
        if (changed === 0) profileMissing();
      });

      return { tags, budgetBand: input.budgetBand };
    }),

  setVisibility: userProcedure
    .input(z.object({ mode: visibilitySchema }))
    .mutation(({ ctx, input }) => {
      const changed = ctx.h.db
        .update(profiles)
        .set({ visibility: input.mode, updatedAt: nowMs(ctx.clock) })
        .where(eq(profiles.userId, ctx.userId))
        .run().changes;
      if (changed === 0) return profileMissing();
      return { mode: input.mode };
    }),

  joinTown: userProcedure
    .input(z.object({ townId: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      const town = ctx.h.db
        .select({ id: towns.id, slug: towns.slug, name: towns.name, short: towns.short })
        .from(towns)
        .where(eq(towns.id, input.townId))
        .get();
      if (town === undefined) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'town not found' });
      }
      const changed = ctx.h.db
        .update(profiles)
        .set({ townId: town.id, updatedAt: nowMs(ctx.clock) })
        .where(eq(profiles.userId, ctx.userId))
        .run().changes;
      if (changed === 0) return profileMissing();
      return { town };
    }),

  completeOnboarding: userProcedure.mutation(({ ctx }) => {
    const now = nowMs(ctx.clock);
    ctx.h.db
      .update(profiles)
      .set({ onboardingDoneAt: now, updatedAt: now })
      .where(and(eq(profiles.userId, ctx.userId), isNull(profiles.onboardingDoneAt)))
      .run();

    // A base-only test DB has no mock world: skip the starter pack then.
    const personas = ctx.h.sqlite.prepare('SELECT COUNT(*) AS c FROM mock_personas').get() as {
      c: number;
    };
    let starterPackCreated = false;
    if (personas.c > 0) {
      starterPackCreated = createStarterPack(ctx.h, ctx.userId, ctx.clock).created;
    }

    return { onboardingDone: true as const, starterPackCreated };
  }),
});
