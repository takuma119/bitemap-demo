import {
  RANK_PLACES_LIMIT,
  REVISIT_MIN_VISITORS,
  rankFriendsOutputSchema,
  rankPlacesInputSchema,
  rankPlacesOutputSchema,
  taipeiDay,
  type CuisineKey,
  type RankFriendItem,
  type WeeklyHours,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';

import { hidesMock } from '../../mock/visibility';
import { blockedEitherWaySet, friendIds } from '../../social/relations';
import { rankDiners, rankPlaces, type RankInput, type StatsVisit } from '../../stats/revisit';
import { publicProcedure, router, userProcedure } from '../init';

interface PlaceRankRow {
  id: string;
  name: string;
  category: CuisineKey;
  price_max: number | null;
  rating: number | null;
  rating_count: number | null;
  visitors_180d: number;
  returners_180d: number;
  revisit_rate: number;
  score: number;
  stamps_7d: number;
  solo_share: number;
}

interface FriendProfileRow {
  user_id: string;
  display_name: string;
  species: RankFriendItem['species'];
  colour: RankFriendItem['colour'];
  hat: RankFriendItem['hat'];
  title_key: string;
  is_mock: number;
}

export const rankRouter = router({
  places: publicProcedure
    .input(rankPlacesInputSchema)
    .output(rankPlacesOutputSchema)
    .query(({ ctx, input }) => {
      const town = ctx.h.sqlite.prepare('SELECT id FROM towns WHERE id = ?').get(input.townId) as
        { id: string } | undefined;
      if (town === undefined) {
        throw new TRPCError({ code: 'NOT_FOUND', message: '找不到這個區域' });
      }

      const placeRows = ctx.h.sqlite
        .prepare(
          `SELECT p.id, p.name, p.category, p.price_max, p.rating, p.rating_count,
                  ps.visitors_180d, ps.returners_180d, ps.revisit_rate,
                  ps.score, ps.stamps_7d, ps.solo_share
             FROM places p
             JOIN place_stats ps ON ps.place_id = p.id
            WHERE p.town_id = ? AND p.status = 'active'`,
        )
        .all(input.townId) as PlaceRankRow[];

      const hoursRows = ctx.h.sqlite
        .prepare(
          `SELECT ph.place_id, ph.weekday, ph.open_min, ph.close_min
             FROM place_hours ph
             JOIN places p ON p.id = ph.place_id
            WHERE p.town_id = ? AND p.status = 'active'`,
        )
        .all(input.townId) as Array<{
        place_id: string;
        weekday: number;
        open_min: number;
        close_min: number;
      }>;

      const hoursByPlace = new Map<
        string,
        Array<{ weekday: number; openMin: number; closeMin: number }>
      >();
      for (const row of hoursRows) {
        const list = hoursByPlace.get(row.place_id) ?? [];
        list.push({ weekday: row.weekday, openMin: row.open_min, closeMin: row.close_min });
        hoursByPlace.set(row.place_id, list);
      }

      const byId = new Map<string, PlaceRankRow>();
      const inputs: RankInput[] = placeRows.map((p) => {
        byId.set(p.id, p);
        const list = hoursByPlace.get(p.id);
        const hours: WeeklyHours = list !== undefined && list.length > 0 ? list : null;
        return {
          placeId: p.id,
          priceMax: p.price_max,
          rating: p.rating,
          ratingCount: p.rating_count,
          hours,
          stats: {
            placeId: p.id,
            visitors: p.visitors_180d,
            returners: p.returners_180d,
            revisitRate: p.visitors_180d === 0 ? null : p.revisit_rate,
            score: p.score,
            stamps7d: p.stamps_7d,
            soloShare: p.visitors_180d === 0 ? null : p.solo_share,
          },
        };
      });

      const ranked = rankPlaces(inputs, input.filter);
      const topIds = ranked.placeIds.slice(0, RANK_PLACES_LIMIT);

      const items = topIds.map((placeId, index) => {
        const p = byId.get(placeId)!;
        return {
          placeId: p.id,
          rank: index + 1,
          name: p.name,
          category: p.category,
          revisitRate: p.visitors_180d < REVISIT_MIN_VISITORS ? null : p.revisit_rate,
          visitors: p.visitors_180d,
          returners: p.returners_180d,
          stamps7d: p.stamps_7d,
          rating: p.rating,
          ratingCount: p.rating_count,
        };
      });

      return { mode: ranked.mode, items };
    }),

  friends: userProcedure.output(rankFriendsOutputSchema).query(({ ctx }) => {
    const me = ctx.userId;
    const now = ctx.clock.now();
    const blocked = blockedEitherWaySet(ctx.h, me);
    const hideMock = hidesMock(ctx.h, me, ctx.mockWorld ?? true);

    const rawCandidates = [me, ...friendIds(ctx.h, me)].filter((id) => !blocked.has(id));
    if (rawCandidates.length === 0) return { items: [] };

    const placeholders = rawCandidates.map(() => '?').join(', ');
    const profileRows = ctx.h.sqlite
      .prepare(
        `SELECT p.user_id, p.display_name, p.species, p.colour, p.hat, p.title_key, u.is_mock
           FROM profiles p
           JOIN users u ON u.id = p.user_id
          WHERE p.user_id IN (${placeholders})`,
      )
      .all(...rawCandidates) as FriendProfileRow[];

    const profileById = new Map<string, FriendProfileRow>();
    const candidateIds: string[] = [];
    for (const row of profileRows) {
      if (hideMock && row.is_mock === 1 && row.user_id !== me) continue;
      profileById.set(row.user_id, row);
      candidateIds.push(row.user_id);
    }
    if (candidateIds.length === 0) return { items: [] };

    const month = taipeiDay(now).slice(0, 7);
    const candPlaceholders = candidateIds.map(() => '?').join(', ');
    const visitRows = ctx.h.sqlite
      .prepare(
        `SELECT user_id, place_id, visit_day, counted_at, meal_id
           FROM visits
          WHERE user_id IN (${candPlaceholders})
            AND status = 'counted'
            AND counted_at IS NOT NULL
            AND counted_at <= ?
            AND visit_day LIKE ?`,
      )
      .all(...candidateIds, now, `${month}-%`) as Array<{
      user_id: string;
      place_id: string;
      visit_day: string;
      counted_at: number;
      meal_id: string | null;
    }>;

    const statsVisits: StatsVisit[] = visitRows.map((v) => ({
      userId: v.user_id,
      placeId: v.place_id,
      visitDay: v.visit_day,
      countedAt: v.counted_at,
      mealId: v.meal_id,
    }));

    const ranked = rankDiners(statsVisits, candidateIds, now);
    const items = ranked.map((entry, index) => {
      const profile = profileById.get(entry.userId)!;
      return {
        userId: entry.userId,
        rank: index + 1,
        isMe: entry.userId === me,
        displayName: profile.display_name,
        species: profile.species,
        colour: profile.colour,
        hat: profile.hat,
        titleKey: profile.title_key,
        places: entry.places,
        lastStampAt: entry.lastStampAt,
      };
    });

    return { items };
  }),
});
