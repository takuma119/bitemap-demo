import {
  DAY_MS,
  PHOTO_CONTENT_TYPES,
  PHOTO_ERRORS,
  PHOTO_MAX_BYTES,
  PHOTO_REPORT_HIDE_COUNT,
  PHOTO_STORAGE_LIMIT_BYTES,
  PHOTOS_PER_DAY,
  PHOTOS_TOTAL,
  taipeiDayStart,
  type Clock,
  type PlacePhoto,
} from '@bitemap/shared';
import { and, count, desc, eq, gte, lt, ne, sql } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { placePhotos, places, profiles, reports, users, visits } from '../db/schema';
import { createRuntimeIds } from '../ids';
import { contributorLabel } from '../places/labels';
import { notifyContentHidden, type PushTransport } from '../notifications/notify';
import type { EventHub } from '../realtime/hub';
import { notifyPlaceChanged } from '../realtime/place-changes';
import { PhotoError } from './errors';
import type { MediaStore } from './media-store';
import { processPhoto } from './process';

export interface PhotoDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  media: MediaStore;
}

const ALLOWED_CONTENT_TYPES = new Set<string>(PHOTO_CONTENT_TYPES);

function isAdminUser(h: DbHandle, userId: string | null): boolean {
  if (userId === null) return false;
  return (
    h.db.select({ role: users.role }).from(users).where(eq(users.id, userId)).get()?.role ===
    'admin'
  );
}

/** True when `userId` is the place creator or has a `counted` visit there. */
export function canUserAddPhoto(
  h: DbHandle,
  userId: string | null,
  placeId: string,
  createdBy: string | null,
): boolean {
  if (userId === null) return false;
  if (createdBy === userId) return true;
  const visit = h.db
    .select({ id: visits.id })
    .from(visits)
    .where(
      and(eq(visits.userId, userId), eq(visits.placeId, placeId), eq(visits.status, 'counted')),
    )
    .limit(1)
    .get();
  return visit !== undefined;
}

function buildPlacePhoto(
  h: DbHandle,
  viewerId: string | null,
  viewerIsAdmin: boolean,
  row: {
    id: string;
    placeId: string;
    userId: string | null;
    path: string;
    width: number;
    height: number;
    createdAt: number;
  },
): PlacePhoto {
  const mine = viewerId !== null && row.userId === viewerId;
  const canDelete = mine || viewerIsAdmin;
  let label = 'BiteMap';
  let species: PlacePhoto['uploader']['species'] = null;
  let colour: PlacePhoto['uploader']['colour'] = null;

  if (row.userId !== null) {
    label = contributorLabel(h, viewerId, row.userId);
    const prof = h.db
      .select({ species: profiles.species, colour: profiles.colour })
      .from(profiles)
      .where(eq(profiles.userId, row.userId))
      .get();
    if (prof !== undefined) {
      species = prof.species;
      colour = prof.colour;
    }
  }

  return {
    id: row.id,
    placeId: row.placeId,
    url: `/media/${row.path}`,
    width: row.width,
    height: row.height,
    createdAt: row.createdAt,
    uploader: { label, species, colour },
    mine,
    canDelete,
  };
}

export async function uploadPhoto(
  deps: PhotoDeps,
  input: { userId: string; placeId: string; body: Buffer; contentType: string; now: number },
): Promise<PlacePhoto> {
  const { h, hub, media } = deps;
  const { userId, placeId, body, now } = input;

  const mime = input.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_CONTENT_TYPES.has(mime)) {
    throw new PhotoError(PHOTO_ERRORS['bad-image']);
  }
  if (body.length > PHOTO_MAX_BYTES) {
    throw new PhotoError(PHOTO_ERRORS['too-large']);
  }

  // 1. Place exists and is visible.
  const place = h.db
    .select({ id: places.id, status: places.status, createdBy: places.createdBy })
    .from(places)
    .where(eq(places.id, placeId))
    .get();
  if (place === undefined || place.status === 'hidden' || place.status === 'deleted') {
    throw new PhotoError(PHOTO_ERRORS['not-found']);
  }

  // 2. Permission: creator or counted visit.
  if (!canUserAddPhoto(h, userId, placeId, place.createdBy)) {
    throw new PhotoError(PHOTO_ERRORS['not-allowed']);
  }

  // 3. Daily limit: all of my photos created this Taipei day (any status).
  const dayStart = taipeiDayStart(now);
  const dayEnd = dayStart + DAY_MS;
  const dailyCount =
    h.db
      .select({ n: count() })
      .from(placePhotos)
      .where(
        and(
          eq(placePhotos.userId, userId),
          gte(placePhotos.createdAt, dayStart),
          lt(placePhotos.createdAt, dayEnd),
        ),
      )
      .get()?.n ?? 0;
  if (dailyCount >= PHOTOS_PER_DAY) {
    throw new PhotoError(PHOTO_ERRORS['daily-limit']);
  }

  // 4. Total limit: my non-deleted photos.
  const totalCount =
    h.db
      .select({ n: count() })
      .from(placePhotos)
      .where(and(eq(placePhotos.userId, userId), ne(placePhotos.status, 'deleted')))
      .get()?.n ?? 0;
  if (totalCount >= PHOTOS_TOTAL) {
    throw new PhotoError(PHOTO_ERRORS['total-limit']);
  }

  // 5. Process & strip metadata.
  const processed = await processPhoto(body);

  // 6. Global storage cap with the processed size.
  const usedBytes =
    h.db
      .select({ total: sql<number>`coalesce(sum(${placePhotos.bytes}), 0)` })
      .from(placePhotos)
      .where(ne(placePhotos.status, 'deleted'))
      .get()?.total ?? 0;
  if (usedBytes + processed.data.length > PHOTO_STORAGE_LIMIT_BYTES) {
    throw new PhotoError(PHOTO_ERRORS['storage-full']);
  }

  // 7. Store file, then re-check limits + insert atomically (clean up file on any throw).
  const id = createRuntimeIds(deps.clock).next();
  const path = `${id}.webp`;
  await media.put(path, processed.data);

  try {
    h.db.transaction(
      (tx) => {
        const txDaily =
          tx
            .select({ n: count() })
            .from(placePhotos)
            .where(
              and(
                eq(placePhotos.userId, userId),
                gte(placePhotos.createdAt, dayStart),
                lt(placePhotos.createdAt, dayEnd),
              ),
            )
            .get()?.n ?? 0;
        if (txDaily >= PHOTOS_PER_DAY) {
          throw new PhotoError(PHOTO_ERRORS['daily-limit']);
        }

        const txTotal =
          tx
            .select({ n: count() })
            .from(placePhotos)
            .where(and(eq(placePhotos.userId, userId), ne(placePhotos.status, 'deleted')))
            .get()?.n ?? 0;
        if (txTotal >= PHOTOS_TOTAL) {
          throw new PhotoError(PHOTO_ERRORS['total-limit']);
        }

        const txUsedBytes =
          tx
            .select({ total: sql<number>`coalesce(sum(${placePhotos.bytes}), 0)` })
            .from(placePhotos)
            .where(ne(placePhotos.status, 'deleted'))
            .get()?.total ?? 0;
        if (txUsedBytes + processed.data.length > PHOTO_STORAGE_LIMIT_BYTES) {
          throw new PhotoError(PHOTO_ERRORS['storage-full']);
        }

        tx.insert(placePhotos)
          .values({
            id,
            placeId,
            userId,
            source: 'user',
            path,
            width: processed.width,
            height: processed.height,
            bytes: processed.data.length,
            status: 'visible',
            createdAt: now,
          })
          .run();
      },
      { behavior: 'immediate' },
    );
  } catch (err) {
    await media.remove(path);
    throw err;
  }

  notifyPlaceChanged(hub, placeId, 'photos');

  return buildPlacePhoto(h, userId, isAdminUser(h, userId), {
    id,
    placeId,
    userId,
    path,
    width: processed.width,
    height: processed.height,
    createdAt: now,
  });
}

export function listPhotos(h: DbHandle, viewerId: string | null, placeId: string): PlacePhoto[] {
  const rows = h.db
    .select({
      id: placePhotos.id,
      placeId: placePhotos.placeId,
      userId: placePhotos.userId,
      path: placePhotos.path,
      width: placePhotos.width,
      height: placePhotos.height,
      createdAt: placePhotos.createdAt,
    })
    .from(placePhotos)
    .where(and(eq(placePhotos.placeId, placeId), eq(placePhotos.status, 'visible')))
    .orderBy(desc(placePhotos.createdAt), desc(placePhotos.id))
    .limit(50)
    .all();

  const viewerIsAdmin = isAdminUser(h, viewerId);
  return rows.map((row) => buildPlacePhoto(h, viewerId, viewerIsAdmin, row));
}

export async function removePhoto(
  deps: PhotoDeps,
  input: { userId: string; photoId: string; now: number },
): Promise<void> {
  const { h, hub, media } = deps;
  const { userId, photoId } = input;

  const row = h.db
    .select({
      id: placePhotos.id,
      placeId: placePhotos.placeId,
      userId: placePhotos.userId,
      path: placePhotos.path,
      status: placePhotos.status,
    })
    .from(placePhotos)
    .where(eq(placePhotos.id, photoId))
    .get();

  if (row === undefined || row.status === 'deleted') {
    throw new PhotoError(PHOTO_ERRORS['not-found']);
  }

  const allowed = row.userId === userId || isAdminUser(h, userId);
  if (!allowed) {
    throw new PhotoError(PHOTO_ERRORS['not-allowed']);
  }

  h.db.update(placePhotos).set({ status: 'deleted' }).where(eq(placePhotos.id, photoId)).run();
  await media.remove(row.path);
  notifyPlaceChanged(hub, row.placeId, 'photos');
}

export function applyPhotoReport(
  h: DbHandle,
  hub: EventHub,
  photoId: string,
  now: number,
  opts?: { clock?: Clock; push?: PushTransport | null; mockWorld?: boolean },
): { hidden: boolean } {
  const row = h.db
    .select({
      id: placePhotos.id,
      placeId: placePhotos.placeId,
      userId: placePhotos.userId,
      status: placePhotos.status,
    })
    .from(placePhotos)
    .where(eq(placePhotos.id, photoId))
    .get();

  if (row === undefined || row.status !== 'visible') {
    return { hidden: false };
  }

  const distinctReporters =
    h.db
      .select({ n: sql<number>`count(distinct ${reports.reporterId})` })
      .from(reports)
      .where(
        and(
          eq(reports.targetKind, 'photo'),
          eq(reports.targetId, photoId),
          eq(reports.status, 'open'),
        ),
      )
      .get()?.n ?? 0;

  if (distinctReporters >= PHOTO_REPORT_HIDE_COUNT) {
    h.db.update(placePhotos).set({ status: 'hidden' }).where(eq(placePhotos.id, photoId)).run();
    notifyPlaceChanged(hub, row.placeId, 'photos');
    if (row.userId !== null) {
      void notifyContentHidden(
        {
          h,
          hub,
          clock: opts?.clock ?? { now: () => now },
          push: opts?.push ?? null,
          mockWorld: opts?.mockWorld ?? true,
        },
        { userId: row.userId, what: 'photo', placeId: row.placeId },
      );
    }
    return { hidden: true };
  }

  return { hidden: false };
}
