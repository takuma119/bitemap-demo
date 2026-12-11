/**
 * §17 dice: a weighted pick among places open now, inside the walk limit,
 * matching the chips and not excluded this session.
 */
import {
  DICE_MAX_WALK_MIN,
  DICE_WEIGHT_BASE,
  DICE_WIDEN_WALK_MIN,
  WALK_DETOUR_FACTOR,
  WALK_SPEED_M_PER_MIN,
  bboxAround,
  diceInput,
  diceOutput,
  haversineM,
  openState,
  walkMinutes,
  type PlaceFilters,
} from '@bitemap/shared';
import { and, eq, gte, lte } from 'drizzle-orm';

import { places } from '../../db/schema';
import {
  PLACE_COLUMNS,
  loadPlaceExtras,
  placeMatches,
  summarisePlace,
  type PlaceRow,
} from '../../places/browse';
import { cryptoUnit, pickWeighted } from '../../places/dice';
import { publicProcedure, router } from '../init';

/** The chip fields of the input as a plain §15.1 filter object. */
function splitFilters(input: {
  cuisines?: PlaceFilters['cuisines'];
  openNow?: boolean;
  priceMax?: number;
  late?: boolean;
  solo?: boolean;
  noQueue?: boolean;
  walkMaxMin?: number;
  tags?: PlaceFilters['tags'];
}): PlaceFilters {
  return {
    cuisines: input.cuisines,
    openNow: input.openNow,
    priceMax: input.priceMax,
    late: input.late,
    solo: input.solo,
    noQueue: input.noQueue,
    walkMaxMin: input.walkMaxMin,
    tags: input.tags,
  };
}

export const placesDiceRouter = router({
  dice: publicProcedure
    .input(diceInput)
    .output(diceOutput)
    .query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const point = { lat: input.lat, lng: input.lng };
      const useViewportBounds = input.bounds !== undefined && input.widen !== true;
      // Without viewport bounds, load the widened radius; filtering decides
      // the active limit. With bounds, the viewport itself is the box.
      const maxRadiusM = (DICE_WIDEN_WALK_MIN * WALK_SPEED_M_PER_MIN) / WALK_DETOUR_FACTOR;
      const box =
        useViewportBounds && input.bounds !== undefined
          ? input.bounds
          : bboxAround(point, maxRadiusM);
      const latCond = and(gte(places.lat, box.minLat), lte(places.lat, box.maxLat));
      const lngCond =
        useViewportBounds || box.minLng <= box.maxLng
          ? and(gte(places.lng, box.minLng), lte(places.lng, box.maxLng))
          : undefined;
      const where =
        lngCond === undefined
          ? and(eq(places.status, 'active'), latCond)
          : and(eq(places.status, 'active'), latCond, lngCond);

      const rows = ctx.h.db.select(PLACE_COLUMNS).from(places).where(where).all() as PlaceRow[];
      const extras = loadPlaceExtras(
        ctx.h,
        rows.map((row) => row.id),
      );
      const filters = splitFilters(input);
      const excluded = new Set(input.exclude);
      const walkLimit = input.widen === true ? DICE_WIDEN_WALK_MIN : DICE_MAX_WALK_MIN;

      const candidates: { row: PlaceRow; distanceM: number; score: number }[] = [];
      for (const row of rows) {
        if (excluded.has(row.id)) continue;
        const distanceM = haversineM(point, { lat: row.lat, lng: row.lng });
        if (!useViewportBounds && walkMinutes(distanceM) > walkLimit) continue;
        const entry = extras.get(row.id);
        if (entry === undefined) continue;
        // §17 keeps unknown hours out of the pool even when the chip is off.
        if (openState(entry.hours, now)?.open !== true) continue;
        if (!placeMatches(row, entry, filters, now, distanceM)) continue;
        candidates.push({ row, distanceM, score: entry.stats?.score ?? 0 });
      }
      // A stable order makes the injected RNG reproduce the same pick.
      candidates.sort((a, b) => (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));

      const poolSize = candidates.length;
      const picked = pickWeighted(
        candidates.map((candidate) => ({
          item: candidate,
          weight: DICE_WEIGHT_BASE + candidate.score,
        })),
        cryptoUnit,
      );
      if (picked === null) return { place: null, poolSize, widened: input.widen === true };

      const entry = extras.get(picked.row.id);
      if (entry === undefined) throw new Error('place extras missing');
      return {
        place: summarisePlace(
          { place: picked.row, extras: entry, distanceM: picked.distanceM },
          now,
          null,
        ),
        poolSize,
        widened: input.widen === true,
      };
    }),
});
