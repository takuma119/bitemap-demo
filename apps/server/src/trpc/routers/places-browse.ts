/**
 * Map-browse procedures (WP2.4): nearby list, place detail, today's picks,
 * favourite and report.
 */
import {
  DAY_MS,
  MINUTE_MS,
  NEARBY_SORT_KEYS,
  PHOTO_CARD_COUNT,
  PLACE_REMOVE_WINDOW_MS,
  PLACE_REPORT_HIDE_COUNT,
  REVISIT_MIN_VISITORS,
  TODAY_PICKS_RADIUS_M,
  bboxAround,
  favoriteInput,
  favoritesOutput,
  haversineM,
  nearbyInput,
  nearbyOutput,
  placeDetail,
  placeGetInput,
  placeReportInput,
  picksInput,
  picksOutput,
  taipeiMinute,
  type LatLng,
  type NearbySort,
  type PlaceFilters,
} from '@bitemap/shared';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, gte, inArray, lte, or } from 'drizzle-orm';
import { z } from 'zod';

import { writeAuditLog } from '../../admin/audit';
import type { DbHandle } from '../../db';
import { favorites, placePhotos, placeReports, places, users, visits } from '../../db/schema';
import { createRuntimeIds } from '../../ids';
import { notifyContentHidden } from '../../notifications/notify';
import { canUserAddPhoto } from '../../photos/upload';
import { notifyPlaceChanged } from '../../realtime/place-changes';
import {
  PLACE_COLUMNS,
  loadPlaceExtras,
  loadSocialLines,
  loadViewerSocial,
  openInMinuteRange,
  photoUrl,
  pickHint,
  placeOpenRank,
  placeMatches,
  rankPickCandidates,
  slotForMinute,
  summarisePlace,
  taipeiDaysBetween,
  type PickCandidate,
  type PlaceRow,
  type ViewerSocial,
} from '../../places/browse';
import { loadCommentCard } from '../../places/comments';
import { contributorLabel } from '../../places/labels';
import { crowdTagCounts } from '../../places/tags';
import { publicProcedure, router, userProcedure } from '../init';

const okOutput = z.object({ ok: z.boolean() });

/** Ascending sort keys: a smaller key sorts first; the place id breaks ties. */
type SortKeys = readonly number[];

const SORT_KEY_COUNTS: Record<NearbySort, number> = {
  recommended: 3,
  distance: 2,
  revisit: 2,
  price: 2,
};

/** Above every accepted price, so unknown prices sort last under `price`. */
const UNKNOWN_PRICE_KEY = 1_000_000;

interface RankedPlace {
  row: PlaceRow;
  distanceM: number;
  rank: number;
  score: number;
  /** Revisit rate, or -1 when the summary revisit is null (too few visitors). */
  revisitRate: number;
  revisitVisitors: number;
}

function sortKeysOf(sort: NearbySort, entry: RankedPlace): SortKeys {
  switch (sort) {
    case 'distance':
      return [entry.distanceM, -entry.score];
    case 'revisit':
      return [-entry.revisitRate, -entry.revisitVisitors];
    case 'price':
      return [entry.row.priceMax ?? UNKNOWN_PRICE_KEY, entry.row.priceMin ?? UNKNOWN_PRICE_KEY];
    default:
      return [entry.rank, -entry.score, entry.distanceM];
  }
}

function compareKeys(a: SortKeys, b: SortKeys): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return a.length - b.length;
}

function compareRanked(sort: NearbySort, a: RankedPlace, b: RankedPlace): number {
  const delta = compareKeys(sortKeysOf(sort, a), sortKeysOf(sort, b));
  if (delta !== 0) return delta;
  return a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0;
}

function encodeCursor(sort: NearbySort, keys: SortKeys, id: string): string {
  return Buffer.from(JSON.stringify([sort, ...keys, id]), 'utf8').toString('base64url');
}

function badCursor(): never {
  throw new TRPCError({ code: 'BAD_REQUEST', message: 'invalid cursor' });
}

interface CursorTuple {
  keys: SortKeys;
  id: string;
}

function decodeCursor(raw: string, sort: NearbySort): CursorTuple {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    return badCursor();
  }
  if (!Array.isArray(parsed)) return badCursor();
  const [head, ...rest] = parsed as unknown[];
  // Current cursors carry their sort name first: [sort, ...keys, id].
  if (typeof head === 'string' && (NEARBY_SORT_KEYS as readonly string[]).includes(head)) {
    if (head !== sort) return badCursor();
    const id = rest[rest.length - 1];
    const keys = rest.slice(0, -1);
    if (
      typeof id === 'string' &&
      id.length > 0 &&
      keys.length === SORT_KEY_COUNTS[sort] &&
      keys.every((key) => typeof key === 'number' && Number.isFinite(key))
    ) {
      return { keys: keys as number[], id };
    }
    return badCursor();
  }
  // Legacy recommended cursors: [rank, score, distanceM, id].
  if (sort === 'recommended' && parsed.length === 4) {
    const [rank, score, distanceM, id] = parsed as unknown[];
    if (
      typeof rank === 'number' &&
      typeof score === 'number' &&
      typeof distanceM === 'number' &&
      typeof id === 'string'
    ) {
      return { keys: [rank, -score, distanceM], id };
    }
  }
  return badCursor();
}

/** True when the entry sorts strictly after the cursor tuple. */
function afterCursor(keys: SortKeys, id: string, tuple: CursorTuple): boolean {
  const delta = compareKeys(keys, tuple.keys);
  if (delta !== 0) return delta > 0;
  return id > tuple.id;
}

function splitFilters(input: ReturnType<typeof nearbyInput.parse>): PlaceFilters {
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

/** The viewer's social context, or null when anonymous. */
function socialFor(ctx: { userId: string | null; h: DbHandle }): ViewerSocial | null {
  return ctx.userId === null ? null : loadViewerSocial(ctx.h, ctx.userId);
}

export const placesBrowseRouter = router({
  nearby: publicProcedure
    .input(nearbyInput)
    .output(nearbyOutput)
    .query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const point: LatLng = { lat: input.lat, lng: input.lng };
      const box = bboxAround(point, input.radiusM);
      const latCond = and(gte(places.lat, box.minLat), lte(places.lat, box.maxLat));
      const lngCond =
        box.minLng <= box.maxLng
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
      const sort: NearbySort = input.sort ?? 'recommended';

      const ranked: RankedPlace[] = [];
      for (const row of rows) {
        const distanceM = haversineM(point, { lat: row.lat, lng: row.lng });
        if (distanceM > input.radiusM) continue;
        const entry = extras.get(row.id);
        if (entry === undefined) continue;
        if (!placeMatches(row, entry, filters, now, distanceM)) continue;
        const stats = entry.stats;
        const hasRevisit = stats !== undefined && stats.visitors >= REVISIT_MIN_VISITORS;
        ranked.push({
          row,
          distanceM,
          rank: placeOpenRank(entry, now),
          score: stats?.score ?? 0,
          revisitRate: hasRevisit ? stats.revisitRate : -1,
          revisitVisitors: hasRevisit ? stats.visitors : 0,
        });
      }
      // The sort runs over the whole filtered set before paging, so every
      // page continues the same order and `total` counts every match.
      ranked.sort((a, b) => compareRanked(sort, a, b));

      let start = 0;
      if (input.cursor !== undefined) {
        const tuple = decodeCursor(input.cursor, sort);
        const found = ranked.findIndex((entry) =>
          afterCursor(sortKeysOf(sort, entry), entry.row.id, tuple),
        );
        start = found === -1 ? ranked.length : found;
      }
      const page = ranked.slice(start, start + input.limit);
      const hasMore = start + input.limit < ranked.length;

      const social = socialFor(ctx);
      const lines = loadSocialLines(
        ctx.h,
        social,
        page.map((entry) => ({
          id: entry.row.id,
          category: entry.row.category,
          townId: entry.row.townId,
        })),
        now,
      );

      const items = page.map((entry) => {
        const placeExtras = extras.get(entry.row.id);
        if (placeExtras === undefined) throw new Error('place extras missing');
        return summarisePlace(
          { place: entry.row, extras: placeExtras, distanceM: entry.distanceM },
          now,
          lines.get(entry.row.id) ?? null,
        );
      });

      const last = page[page.length - 1];
      return {
        items,
        nextCursor:
          hasMore && last !== undefined
            ? encodeCursor(sort, sortKeysOf(sort, last), last.row.id)
            : null,
        total: ranked.length,
      };
    }),

  get: publicProcedure
    .input(placeGetInput)
    .output(placeDetail)
    .query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const row = ctx.h.db.select(PLACE_COLUMNS).from(places).where(eq(places.id, input.id)).get();
      if (row === undefined || (row.status !== 'active' && row.status !== 'closed')) {
        throw new TRPCError({ code: 'NOT_FOUND' });
      }
      const extras = loadPlaceExtras(ctx.h, [row.id]).get(row.id);
      if (extras === undefined) throw new Error('place extras missing');

      const origin =
        input.lat !== undefined && input.lng !== undefined
          ? { lat: input.lat, lng: input.lng }
          : null;
      const distanceM = origin === null ? 0 : haversineM(origin, { lat: row.lat, lng: row.lng });

      const social = socialFor(ctx);
      const lines = loadSocialLines(
        ctx.h,
        social,
        [{ id: row.id, category: row.category, townId: row.townId }],
        now,
      );
      const summary = summarisePlace(
        { place: row, extras, distanceM },
        now,
        lines.get(row.id) ?? null,
      );

      let favourite = false;
      let friendsVisited = 0;
      let latestFriendStamp: { name: string; minutesAgo: number } | null = null;
      if (social !== null) {
        const existing = ctx.h.db
          .select({ placeId: favorites.placeId })
          .from(favorites)
          .where(and(eq(favorites.userId, social.viewerId), eq(favorites.placeId, row.id)))
          .get();
        favourite = existing !== undefined;

        const friendIds = [...social.friendIds];
        if (friendIds.length > 0) {
          const friendVisits = ctx.h.db
            .select({ userId: visits.userId, countedAt: visits.countedAt })
            .from(visits)
            .where(
              and(
                eq(visits.placeId, row.id),
                inArray(visits.userId, friendIds),
                eq(visits.status, 'counted'),
                lte(visits.countedAt, now),
              ),
            )
            .all();
          const seen = new Set<string>();
          let latest: { userId: string; countedAt: number } | null = null;
          for (const visit of friendVisits) {
            seen.add(visit.userId);
            if (visit.countedAt === null) continue;
            if (visit.countedAt < now - DAY_MS) continue;
            if (
              latest === null ||
              visit.countedAt > latest.countedAt ||
              (visit.countedAt === latest.countedAt && visit.userId < latest.userId)
            ) {
              latest = { userId: visit.userId, countedAt: visit.countedAt };
            }
          }
          friendsVisited = seen.size;
          if (latest !== null) {
            const name = social.friendNames.get(latest.userId);
            if (name !== undefined) {
              latestFriendStamp = {
                name,
                minutesAgo: Math.max(0, Math.floor((now - latest.countedAt) / MINUTE_MS)),
              };
            }
          }
        }
      }

      const photoRows = ctx.h.db
        .select({ id: placePhotos.id, path: placePhotos.path })
        .from(placePhotos)
        .where(and(eq(placePhotos.placeId, row.id), eq(placePhotos.status, 'visible')))
        .orderBy(desc(placePhotos.createdAt), desc(placePhotos.id))
        .limit(PHOTO_CARD_COUNT)
        .all();

      const createdByName =
        row.createdBy === null ? null : contributorLabel(ctx.h, ctx.userId, row.createdBy);

      const tags = crowdTagCounts(ctx.h, row.id, ctx.userId, extras.tagVotes);
      const { comments, commentCount } = loadCommentCard(ctx.h, {
        placeId: row.id,
        viewerId: ctx.userId,
        mockWorld: ctx.mockWorld,
      });

      const isCreator = ctx.userId !== null && ctx.userId === row.createdBy;
      const isAdmin =
        ctx.userId === null
          ? false
          : ctx.h.db.select({ role: users.role }).from(users).where(eq(users.id, ctx.userId)).get()
              ?.role === 'admin';
      const canRemove = isAdmin || (isCreator && now - row.createdAt <= PLACE_REMOVE_WINDOW_MS);
      const canAddPhoto = canUserAddPhoto(ctx.h, ctx.userId, row.id, row.createdBy);

      return {
        ...summary,
        address: row.address,
        source: row.source,
        hoursCheckedDaysAgo:
          row.hoursCheckedAt === null ? null : taipeiDaysBetween(row.hoursCheckedAt, now),
        favourite,
        friendsVisited,
        latestFriendStamp,
        photos: photoRows.map((photo) => ({ id: photo.id, url: photoUrl(photo.path) })),
        createdByName,
        hours: extras.hours === null ? null : extras.hours.map((interval) => ({ ...interval })),
        why: row.why,
        status: row.status,
        isCreator,
        canEdit: ctx.userId !== null,
        canRemove,
        canAddPhoto,
        tags,
        comments,
        commentCount,
      };
    }),

  picks: publicProcedure
    .input(picksInput)
    .output(picksOutput)
    .query(({ ctx, input }) => {
      const now = ctx.clock.now();
      const point: LatLng = { lat: input.lat, lng: input.lng };
      const slot = slotForMinute(taipeiMinute(now));
      const box = bboxAround(point, TODAY_PICKS_RADIUS_M);
      const lngCond =
        box.minLng <= box.maxLng
          ? and(gte(places.lng, box.minLng), lte(places.lng, box.maxLng))
          : or(gte(places.lng, box.minLng), lte(places.lng, box.maxLng));
      const rows = ctx.h.db
        .select(PLACE_COLUMNS)
        .from(places)
        .where(
          and(
            eq(places.status, 'active'),
            gte(places.lat, box.minLat),
            lte(places.lat, box.maxLat),
            lngCond,
          ),
        )
        .all() as PlaceRow[];
      const extras = loadPlaceExtras(
        ctx.h,
        rows.map((row) => row.id),
      );

      const fromMin = taipeiMinute(now);
      const candidates: PickCandidate[] = [];
      for (const row of rows) {
        const entry = extras.get(row.id);
        if (entry === undefined) continue;
        const distanceM = haversineM(point, { lat: row.lat, lng: row.lng });
        if (distanceM > TODAY_PICKS_RADIUS_M) continue;
        if (!openInMinuteRange(entry.hours, now, fromMin, slot.endMin)) continue;
        candidates.push({
          source: { place: row, extras: entry, distanceM },
          rating: row.rating,
          ratingCount: row.ratingCount,
        });
      }

      const { picked, cold } = rankPickCandidates(candidates);
      const social = socialFor(ctx);
      const lines = loadSocialLines(
        ctx.h,
        social,
        picked.map((entry) => ({
          id: entry.candidate.source.place.id,
          category: entry.candidate.source.place.category,
          townId: entry.candidate.source.place.townId,
        })),
        now,
      );

      return {
        slot: slot.slot,
        slotZh: slot.slotZh,
        header: cold ? ('依評分' as const) : ('依再訪率' as const),
        items: picked.map((entry) => ({
          place: summarisePlace(
            entry.candidate.source,
            now,
            lines.get(entry.candidate.source.place.id) ?? null,
          ),
          hint: pickHint(ctx.h, social, entry.candidate, now),
        })),
      };
    }),

  favorite: userProcedure
    .input(favoriteInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const exists = ctx.h.db
        .select({ id: places.id })
        .from(places)
        .where(eq(places.id, input.id))
        .get();
      if (exists === undefined) throw new TRPCError({ code: 'NOT_FOUND' });
      if (input.on) {
        ctx.h.db
          .insert(favorites)
          .values({ userId: ctx.userId, placeId: input.id, createdAt: ctx.clock.now() })
          .onConflictDoNothing()
          .run();
      } else {
        ctx.h.db
          .delete(favorites)
          .where(and(eq(favorites.userId, ctx.userId), eq(favorites.placeId, input.id)))
          .run();
      }
      return { ok: true };
    }),

  favorites: userProcedure.output(favoritesOutput).query(({ ctx }) => {
    const now = ctx.clock.now();
    const rows = ctx.h.db
      .select(PLACE_COLUMNS)
      .from(favorites)
      .innerJoin(places, eq(places.id, favorites.placeId))
      .where(and(eq(favorites.userId, ctx.userId), eq(places.status, 'active')))
      .orderBy(desc(favorites.createdAt))
      .limit(100)
      .all() as PlaceRow[];
    const extras = loadPlaceExtras(
      ctx.h,
      rows.map((row) => row.id),
    );
    const social = socialFor(ctx);
    const lines = loadSocialLines(
      ctx.h,
      social,
      rows.map((row) => ({ id: row.id, category: row.category, townId: row.townId })),
      now,
    );
    return {
      items: rows.map((row) => {
        const entry = extras.get(row.id);
        if (entry === undefined) throw new Error('place extras missing');
        return summarisePlace(
          { place: row, extras: entry, distanceM: 0 },
          now,
          lines.get(row.id) ?? null,
        );
      }),
    };
  }),

  report: userProcedure
    .input(placeReportInput)
    .output(okOutput)
    .mutation(({ ctx, input }) => {
      const place = ctx.h.db
        .select({ id: places.id, status: places.status, createdBy: places.createdBy })
        .from(places)
        .where(eq(places.id, input.id))
        .get();
      if (place === undefined) throw new TRPCError({ code: 'NOT_FOUND' });
      const now = Math.trunc(ctx.clock.now());
      const existing = ctx.h.db
        .select({ id: placeReports.id })
        .from(placeReports)
        .where(
          and(
            eq(placeReports.placeId, input.id),
            eq(placeReports.userId, ctx.userId),
            eq(placeReports.kind, input.kind),
            eq(placeReports.status, 'open'),
          ),
        )
        .get();
      if (existing !== undefined) {
        ctx.h.db
          .update(placeReports)
          .set({ note: input.note ?? null })
          .where(eq(placeReports.id, existing.id))
          .run();
      } else {
        const ids = createRuntimeIds(ctx.clock);
        ctx.h.db
          .insert(placeReports)
          .values({
            id: ids.next(),
            placeId: input.id,
            userId: ctx.userId,
            kind: input.kind,
            note: input.note ?? null,
            status: 'open',
            createdAt: now,
          })
          .run();
      }

      if (
        (input.kind === 'not_exist' || input.kind === 'inappropriate') &&
        place.status !== 'hidden' &&
        place.status !== 'deleted'
      ) {
        const distinctReporters = (
          ctx.h.sqlite
            .prepare(
              `SELECT COUNT(DISTINCT user_id) AS n
                 FROM place_reports
                WHERE place_id = ?
                  AND status = 'open'
                  AND kind IN ('not_exist', 'inappropriate')`,
            )
            .get(input.id) as { n: number }
        ).n;

        if (distinctReporters >= PLACE_REPORT_HIDE_COUNT) {
          ctx.h.sqlite
            .prepare("UPDATE places SET status = 'hidden', updated_at = ? WHERE id = ?")
            .run(now, input.id);
          writeAuditLog(ctx.h, ctx.clock, {
            actorId: null,
            action: 'auto.places.hide',
            target: input.id,
            detail: { previousStatus: place.status },
          });
          notifyPlaceChanged(ctx.hub, input.id, 'status');
          if (place.createdBy !== null) {
            const creator = ctx.h.sqlite
              .prepare('SELECT is_mock FROM users WHERE id = ?')
              .get(place.createdBy) as { is_mock: number } | undefined;
            if (creator !== undefined && creator.is_mock === 0) {
              void notifyContentHidden(
                {
                  h: ctx.h,
                  hub: ctx.hub,
                  clock: ctx.clock,
                  push: ctx.push ?? null,
                  mockWorld: ctx.mockWorld ?? true,
                },
                { userId: place.createdBy, what: 'place', placeId: input.id },
              );
            }
          }
        }
      }

      return { ok: true };
    }),
});
