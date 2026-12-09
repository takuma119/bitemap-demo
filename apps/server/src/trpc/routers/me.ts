import {
  CUISINE_KEYS,
  TASTE_TAG_KEYS,
  TITLES,
  budgetBand as budgetBandSchema,
  colour as colourSchema,
  deleteAccountInput,
  levelForXp,
  meCardInput,
  meCardOutput,
  meMonthRecapInput,
  meMonthRecapOutput,
  mePrivacyOutput,
  profileUpdateInput,
  setHomeZoneInput,
  setHomeZoneOutput,
  species as speciesSchema,
  taipeiDay,
  taipeiTimeAt,
  tasteTag as tasteTagSchema,
  unlinkProviderInputSchema,
  unlinkProviderOutputSchema,
  visibility as visibilitySchema,
} from '@bitemap/shared';
import type { AccKey, ColourKey, CuisineKey, HatKey, SpeciesKey, TasteTag } from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { AccountMissingError, deleteAccountData } from '../../account/delete';
import { readCookie, SESSION_COOKIE, sessionCookieOptions } from '../../auth/session';
import { nearestSpotName } from '../../demo/demo';
import { createStarterPack } from '../../mock/starter-pack';
import {
  blocks,
  friendships,
  items,
  mealMembers,
  meals,
  places,
  profileTasteTags,
  profiles,
  schools,
  towns,
  userItems,
  users,
  visits,
} from '../../db/schema';
import { dailyAlias } from '../../privacy/alias';
import { goHidden } from '../../privacy/invisible';
import { publicProcedure, router, userProcedure } from '../init';

/** The profile columns `me.get` needs; the town join fills the rest. */
const displayNameSchema = z.string().trim().min(1).max(10);

function nowMs(clock: { now: () => number }): number {
  return Math.trunc(clock.now());
}

function profileMissing(): never {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'profile not found' });
}

/** 「+886 912 *** 678」 from an E.164 Taiwan mobile, or null otherwise (§22). */
function maskPhone(phoneE164: string | null): string | null {
  if (phoneE164 === null) return null;
  const match = /^\+886(\d{9})$/.exec(phoneE164);
  const digits = match?.[1];
  if (digits === undefined) return null;
  return `+886 ${digits.slice(0, 3)} *** ${digits.slice(6)}`;
}

function countOne(row: { c: number } | undefined): number {
  return row?.c ?? 0;
}

function isUniqueConstraint(error: unknown): boolean {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT');
}

export const meRouter = router({
  whoami: publicProcedure.query(({ ctx }) => (ctx.userId === null ? null : { userId: ctx.userId })),

  get: userProcedure.query(({ ctx }) => {
    const profile = ctx.h.db.select().from(profiles).where(eq(profiles.userId, ctx.userId)).get();
    if (profile === undefined) return profileMissing();

    const progress = levelForXp(profile.totalXp);
    const now = nowMs(ctx.clock);
    const sqlite = ctx.h.sqlite;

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

    const user = sqlite.prepare('SELECT phone_e164 FROM users WHERE id = ?').get(ctx.userId) as
      { phone_e164: string | null } | undefined;

    const title = TITLES.find((entry) => entry.key === profile.titleKey)?.zh ?? null;

    const schoolRow =
      profile.schoolId === null
        ? undefined
        : (sqlite.prepare('SELECT name FROM schools WHERE id = ?').get(profile.schoolId) as
            { name: string } | undefined);
    const school =
      schoolRow === undefined
        ? null
        : { name: schoolRow.name, verified: profile.schoolVerifiedAt !== null };

    const providerRows = sqlite
      .prepare('SELECT provider FROM identities WHERE user_id = ?')
      .all(ctx.userId) as { provider: 'line' | 'google' }[];
    const linkedProviders = (['line', 'google'] as const).filter((provider) =>
      providerRows.some((row) => row.provider === provider),
    );

    let demoSpotName: string | null = null;
    if (profile.demoLocationOn && profile.demoLat !== null && profile.demoLng !== null) {
      demoSpotName = nearestSpotName(ctx.h, { lat: profile.demoLat, lng: profile.demoLng });
    }

    const includeMock = profile.mockVisible ? 1 : 0;

    const friends = countOne(
      sqlite
        .prepare(
          `SELECT COUNT(*) AS c
             FROM friendships f
             JOIN users u
               ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
            WHERE (f.user_low = ? OR f.user_high = ?)
              AND (u.is_mock = 0 OR ? = 1)`,
        )
        .get(ctx.userId, ctx.userId, ctx.userId, includeMock) as { c: number } | undefined,
    );

    const friendFaces = sqlite
      .prepare(
        `SELECT p.species AS species, p.colour AS colour, p.hat AS hat, p.acc AS acc
           FROM friendships f
           JOIN users u
             ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
           JOIN profiles p ON p.user_id = u.id
          WHERE (f.user_low = ? OR f.user_high = ?)
            AND (u.is_mock = 0 OR ? = 1)
          ORDER BY p.display_name ASC, u.id ASC
          LIMIT 2`,
      )
      .all(ctx.userId, ctx.userId, ctx.userId, includeMock) as {
      species: SpeciesKey;
      colour: ColourKey;
      hat: HatKey | null;
      acc: AccKey | null;
    }[];

    const ateWith = countOne(
      sqlite
        .prepare(
          `SELECT COUNT(DISTINCT f.friend_id) AS c
             FROM (
               SELECT CASE WHEN user_low = ? THEN user_high ELSE user_low END AS friend_id
                 FROM friendships
                WHERE user_low = ? OR user_high = ?
             ) f
             JOIN users u ON u.id = f.friend_id
            WHERE (u.is_mock = 0 OR ? = 1)
              AND EXISTS (
                SELECT 1
                  FROM meal_members mine
                  JOIN meal_members theirs
                    ON theirs.meal_id = mine.meal_id AND theirs.user_id = f.friend_id
                  JOIN meals m ON m.id = mine.meal_id
                 WHERE mine.user_id = ?
                   AND m.state = 'done'
                   AND mine.arrived_at IS NOT NULL
                   AND theirs.arrived_at IS NOT NULL
              )`,
        )
        .get(ctx.userId, ctx.userId, ctx.userId, includeMock, ctx.userId) as
        { c: number } | undefined,
    );

    let passportStamped = 0;
    let passportTotal = 0;
    if (profile.townId !== null) {
      passportStamped = countOne(
        sqlite
          .prepare(
            `SELECT COUNT(DISTINCT v.place_id) AS c
               FROM visits v
               JOIN places p ON p.id = v.place_id
              WHERE v.user_id = ? AND v.status = 'counted' AND p.town_id = ?`,
          )
          .get(ctx.userId, profile.townId) as { c: number } | undefined,
      );
      passportTotal = countOne(
        sqlite
          .prepare(
            `SELECT COUNT(*) AS c
               FROM places
              WHERE town_id = ? AND status = 'active'`,
          )
          .get(profile.townId) as { c: number } | undefined,
      );
    }

    const wardrobeUnlockable = countOne(
      sqlite
        .prepare(
          `SELECT COUNT(*) AS c
             FROM items i
            WHERE i.unlock_kind IS NULL
              AND i.price_bites IS NOT NULL
              AND i.price_bites <= ?
              AND NOT EXISTS (
                SELECT 1 FROM user_items ui WHERE ui.user_id = ? AND ui.item_id = i.id
              )`,
        )
        .get(profile.bitesBalance, ctx.userId) as { c: number } | undefined,
    );

    const unreadNotifications = countOne(
      sqlite
        .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL')
        .get(ctx.userId) as { c: number } | undefined,
    );

    const bitesToday = countOne(
      sqlite
        .prepare(
          `SELECT COALESCE(SUM(delta), 0) AS c
             FROM ledger
            WHERE user_id = ? AND currency = 'bites' AND day = ? AND delta > 0`,
        )
        .get(ctx.userId, taipeiDay(now)) as { c: number } | undefined,
    );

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
      title,
      bitesToday,
      school,
      friendFaces,
      gender: profile.gender,
      lineId: profile.lineId,
      phoneMasked: maskPhone(user?.phone_e164 ?? null),
      phoneSearchable: profile.phoneSearchable,
      mockVisible: profile.mockVisible,
      linkedProviders,
      demo: {
        on: profile.demoLocationOn,
        spotName: demoSpotName,
        clockSpeed: profile.clockSpeed,
      },
      counts: {
        friends,
        ateWith,
        passportStamped,
        passportTotal,
        wardrobeUnlockable,
      },
      unread: { notifications: unreadNotifications },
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

  setHomeZone: userProcedure
    .input(setHomeZoneInput)
    .output(setHomeZoneOutput)
    .mutation(({ ctx, input }) => {
      const changed = ctx.h.db
        .update(profiles)
        .set({
          homeLat: input.zone?.lat ?? null,
          homeLng: input.zone?.lng ?? null,
          updatedAt: nowMs(ctx.clock),
        })
        .where(eq(profiles.userId, ctx.userId))
        .run().changes;
      if (changed === 0) return profileMissing();
      return { homeZone: input.zone };
    }),

  privacy: userProcedure.output(mePrivacyOutput).query(({ ctx }) => {
    const keys = ctx.keys;
    if (keys === undefined) {
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'social keys unavailable' });
    }
    const profile = ctx.h.db
      .select({
        visibility: profiles.visibility,
        homeLat: profiles.homeLat,
        homeLng: profiles.homeLng,
      })
      .from(profiles)
      .where(eq(profiles.userId, ctx.userId))
      .get();
    if (profile === undefined) return profileMissing();

    return {
      mode: profile.visibility,
      alias: dailyAlias(ctx.userId, taipeiDay(nowMs(ctx.clock)), keys.alias),
      homeZone:
        profile.homeLat === null || profile.homeLng === null
          ? null
          : { lat: profile.homeLat, lng: profile.homeLng },
    };
  }),

  setVisibility: userProcedure
    .input(z.object({ mode: visibilitySchema }))
    .mutation(({ ctx, input }) => {
      // 隱身 carries 立刻隱身's side effects (`rules.md` §3.7, §7).
      if (input.mode === 'hidden') {
        const previous = goHidden(ctx.h, ctx.hub, ctx.userId, nowMs(ctx.clock));
        if (previous === null) return profileMissing();
        return { mode: input.mode };
      }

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

  update: userProcedure.input(profileUpdateInput).mutation(({ ctx, input }) => {
    if (input.handle !== undefined) {
      const taken = ctx.h.sqlite
        .prepare('SELECT user_id FROM profiles WHERE LOWER(handle) = LOWER(?) AND user_id <> ?')
        .get(input.handle, ctx.userId);
      if (taken !== undefined) {
        throw new TRPCError({ code: 'CONFLICT', message: '這個 ID 已經有人用了' });
      }
    }

    const now = nowMs(ctx.clock);
    try {
      const changed = ctx.h.db
        .update(profiles)
        .set({
          ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
          ...(input.handle === undefined ? {} : { handle: input.handle }),
          ...(input.gender === undefined ? {} : { gender: input.gender }),
          ...(input.lineId === undefined ? {} : { lineId: input.lineId }),
          ...(input.phoneSearchable === undefined
            ? {}
            : { phoneSearchable: input.phoneSearchable }),
          updatedAt: now,
        })
        .where(eq(profiles.userId, ctx.userId))
        .run().changes;
      if (changed === 0) return profileMissing();
    } catch (error) {
      // A concurrent writer can still lose the race between the check and the
      // update; the UNIQUE index is the source of truth.
      if (isUniqueConstraint(error)) {
        throw new TRPCError({ code: 'CONFLICT', message: '這個 ID 已經有人用了' });
      }
      throw error;
    }

    return { ok: true as const };
  }),

  unlinkProvider: userProcedure
    .input(unlinkProviderInputSchema)
    .output(unlinkProviderOutputSchema)
    .mutation(({ ctx, input }) => {
      // Idempotent: removing a provider that is not linked is a no-op.
      ctx.h.sqlite
        .prepare('DELETE FROM identities WHERE user_id = ? AND provider = ?')
        .run(ctx.userId, input.provider);
      const rows = ctx.h.sqlite
        .prepare('SELECT provider FROM identities WHERE user_id = ?')
        .all(ctx.userId) as { provider: 'line' | 'google' }[];
      const linkedProviders = (['line', 'google'] as const).filter((provider) =>
        rows.some((row) => row.provider === provider),
      );
      return { ok: true as const, linkedProviders };
    }),

  setMockVisible: userProcedure.input(z.object({ on: z.boolean() })).mutation(({ ctx, input }) => {
    const changed = ctx.h.db
      .update(profiles)
      .set({ mockVisible: input.on, updatedAt: nowMs(ctx.clock) })
      .where(eq(profiles.userId, ctx.userId))
      .run().changes;
    if (changed === 0) return profileMissing();
    return { ok: true as const };
  }),

  deleteAccount: userProcedure.input(deleteAccountInput).mutation(({ ctx }) => {
    try {
      deleteAccountData(ctx.h, ctx.userId, nowMs(ctx.clock));
    } catch (error) {
      if (error instanceof AccountMissingError) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'account not found' });
      }
      throw error;
    }

    ctx.presence.remove(ctx.userId);
    if (ctx.visits !== undefined) {
      try {
        ctx.visits.forget(ctx.userId);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('not implemented')) {
          ctx.req.log.debug({ err: error }, 'visits.forget stub');
        } else {
          throw error;
        }
      }
    }
    const token = readCookie(ctx.req.headers.cookie, SESSION_COOKIE);
    if (token !== undefined) ctx.sessions?.delete(token);
    ctx.hub.endUser(ctx.userId, { exceptSessionId: ctx.sessionId ?? undefined });
    ctx.res.setCookie(SESSION_COOKIE, '', {
      ...sessionCookieOptions(ctx.cookieSecure ?? false),
      maxAge: 0,
    });
    return { ok: true as const };
  }),

  card: userProcedure
    .input(meCardInput)
    .output(meCardOutput)
    .query(({ ctx, input }) => {
      const targetUserId = input?.userId ?? ctx.userId;
      const isMe = targetUserId === ctx.userId;

      if (!isMe) {
        const targetUser = ctx.h.db
          .select({ id: users.id, isMock: users.isMock })
          .from(users)
          .where(eq(users.id, targetUserId))
          .get();
        if (targetUser === undefined) return profileMissing();

        if (targetUser.isMock) {
          const viewer = ctx.h.db
            .select({ mockVisible: profiles.mockVisible })
            .from(profiles)
            .where(eq(profiles.userId, ctx.userId))
            .get();
          if (viewer === undefined || !viewer.mockVisible || ctx.mockWorld === false) {
            return profileMissing();
          }
        }

        const [userLow, userHigh] =
          ctx.userId < targetUserId ? [ctx.userId, targetUserId] : [targetUserId, ctx.userId];
        const friendship = ctx.h.db
          .select({ userLow: friendships.userLow })
          .from(friendships)
          .where(and(eq(friendships.userLow, userLow), eq(friendships.userHigh, userHigh)))
          .get();
        if (friendship === undefined) return profileMissing();

        const block = ctx.h.db
          .select({ blockerId: blocks.blockerId })
          .from(blocks)
          .where(
            or(
              and(eq(blocks.blockerId, ctx.userId), eq(blocks.blockedId, targetUserId)),
              and(eq(blocks.blockerId, targetUserId), eq(blocks.blockedId, ctx.userId)),
            ),
          )
          .get();
        if (block !== undefined) return profileMissing();
      }

      const profile = ctx.h.db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, targetUserId))
        .get();
      if (profile === undefined) return profileMissing();

      let school: string | null = null;
      if (profile.schoolId !== null && profile.schoolVerifiedAt !== null) {
        const schoolRow = ctx.h.db
          .select({ name: schools.name })
          .from(schools)
          .where(eq(schools.id, profile.schoolId))
          .get();
        school = schoolRow?.name ?? null;
      }

      const validTags = new Set<string>(TASTE_TAG_KEYS);
      const tasteTags = ctx.h.db
        .select({ tagKey: profileTasteTags.tagKey })
        .from(profileTasteTags)
        .where(eq(profileTasteTags.userId, targetUserId))
        .orderBy(asc(profileTasteTags.position))
        .all()
        .map((r) => r.tagKey)
        .filter((k): k is TasteTag => validTags.has(k))
        .slice(0, 3);

      const stampStats = ctx.h.db
        .select({
          stamps: sql<number>`COUNT(*)`,
          cuisines: sql<number>`COUNT(DISTINCT ${places.category})`,
        })
        .from(visits)
        .innerJoin(places, eq(places.id, visits.placeId))
        .where(and(eq(visits.userId, targetUserId), eq(visits.status, 'counted')))
        .get();

      const mealStats = ctx.h.db
        .select({
          meals: sql<number>`COUNT(DISTINCT ${meals.id})`,
        })
        .from(mealMembers)
        .innerJoin(meals, eq(meals.id, mealMembers.mealId))
        .where(
          and(
            eq(mealMembers.userId, targetUserId),
            eq(meals.state, 'done'),
            isNotNull(mealMembers.arrivedAt),
          ),
        )
        .get();

      return {
        userId: profile.userId,
        isMe,
        displayName: profile.displayName,
        handle: profile.handle,
        school,
        species: profile.species,
        colour: profile.colour,
        hat: profile.hat,
        acc: profile.acc,
        level: levelForXp(profile.totalXp).level,
        titleKey: profile.titleKey,
        tasteTags,
        stats: {
          stamps: stampStats?.stamps ?? 0,
          cuisines: stampStats?.cuisines ?? 0,
          meals: mealStats?.meals ?? 0,
        },
      };
    }),

  monthRecap: userProcedure
    .input(meMonthRecapInput)
    .output(meMonthRecapOutput)
    .query(({ ctx, input }) => {
      const month = input?.month ?? taipeiDay(nowMs(ctx.clock)).slice(0, 7);
      const [yStr, mStr] = month.split('-');
      const year = Number(yStr);
      const mon = Number(mStr);
      const firstDay = `${month}-01`;
      const nextMonthFirstDay =
        mon === 12
          ? `${(year + 1).toString().padStart(4, '0')}-01-01`
          : `${year.toString().padStart(4, '0')}-${(mon + 1).toString().padStart(2, '0')}-01`;

      const startMs = taipeiTimeAt(firstDay, 0);
      const endMs = taipeiTimeAt(nextMonthFirstDay, 0);

      const visitTotals = ctx.h.db
        .select({
          stamps: sql<number>`COUNT(*)`,
          places: sql<number>`COUNT(DISTINCT ${visits.placeId})`,
        })
        .from(visits)
        .where(
          and(
            eq(visits.userId, ctx.userId),
            eq(visits.status, 'counted'),
            gte(visits.visitDay, firstDay),
            lt(visits.visitDay, nextMonthFirstDay),
          ),
        )
        .get();

      const newPlacesRow = ctx.h.sqlite
        .prepare(
          `SELECT COUNT(*) AS c
             FROM (
               SELECT place_id, MIN(visit_day) AS first_day
                 FROM visits
                WHERE user_id = ?
                  AND status = 'counted'
                GROUP BY place_id
               HAVING first_day >= ? AND first_day < ?
             )`,
        )
        .get(ctx.userId, firstDay, nextMonthFirstDay) as { c: number } | undefined;

      const cuisineRows = ctx.h.db
        .select({
          category: places.category,
          count: sql<number>`COUNT(*)`,
        })
        .from(visits)
        .innerJoin(places, eq(places.id, visits.placeId))
        .where(
          and(
            eq(visits.userId, ctx.userId),
            eq(visits.status, 'counted'),
            gte(visits.visitDay, firstDay),
            lt(visits.visitDay, nextMonthFirstDay),
          ),
        )
        .groupBy(places.category)
        .all();

      let topCuisine: { category: CuisineKey; count: number } | null = null;
      for (const row of cuisineRows) {
        if (
          topCuisine === null ||
          row.count > topCuisine.count ||
          (row.count === topCuisine.count &&
            CUISINE_KEYS.indexOf(row.category) < CUISINE_KEYS.indexOf(topCuisine.category))
        ) {
          topCuisine = { category: row.category, count: row.count };
        }
      }

      const mealRow = ctx.h.db
        .select({
          meals: sql<number>`COUNT(DISTINCT ${meals.id})`,
        })
        .from(mealMembers)
        .innerJoin(meals, eq(meals.id, mealMembers.mealId))
        .where(
          and(
            eq(mealMembers.userId, ctx.userId),
            eq(meals.state, 'done'),
            isNotNull(mealMembers.arrivedAt),
            gte(meals.meetAt, startMs),
            lt(meals.meetAt, endMs),
          ),
        )
        .get();

      return {
        month,
        stamps: visitTotals?.stamps ?? 0,
        places: visitTotals?.places ?? 0,
        newPlaces: newPlacesRow?.c ?? 0,
        topCuisine,
        meals: mealRow?.meals ?? 0,
      };
    }),
});
