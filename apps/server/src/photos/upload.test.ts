import {
  PHOTO_ERRORS,
  PHOTO_REPORT_HIDE_COUNT,
  PHOTO_STORAGE_LIMIT_BYTES,
  PHOTOS_PER_DAY,
  PHOTOS_TOTAL,
  createFakeClock,
} from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { insertRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import { contributorLabel } from '../places/labels';
import { PhotoError } from './errors';
import {
  MON_NOW,
  NEXT_DAY_NOW,
  TOWN_CENTER,
  addFriend,
  addUser,
  closeHandles,
  gpsJpeg,
  insertPhotoRow,
  insertPlace,
  insertVisit,
  inspectStrippedWebp,
  makePhotoDeps,
  newDb,
  smallJpeg,
} from './photos-rig.fixture';
import { applyPhotoReport, listPhotos, removePhoto, uploadPhoto } from './upload';

afterEach(closeHandles);

function insertPhotoReportRow(
  h: ReturnType<typeof newDb>,
  reporterId: string,
  photoId: string,
  now: number,
): void {
  const id = createRuntimeIds(createFakeClock(now)).next();
  insertRow(h.sqlite, 'reports', {
    id,
    reporter_id: reporterId,
    target_kind: 'photo',
    target_id: photoId,
    target_user_id: null,
    reason: 'inappropriate',
    note: null,
    status: 'open',
    created_at: now,
  });
}

describe('photo service (upload, list, remove, report)', () => {
  it('enforces upload permissions: no stamp / dwelling / voided -> not-allowed; counted or creator -> ok; unknown/hidden -> not-found', async () => {
    const h = newDb();
    const creator = addUser(h, { displayName: '開店人' });
    const visitor = addUser(h, { displayName: '打卡人' });
    const dweller = addUser(h, { displayName: '路過人' });
    const voider = addUser(h, { displayName: '作廢人' });
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: creator });
    const hiddenPlaceId = insertPlace(h, { ...TOWN_CENTER, createdBy: creator, status: 'hidden' });
    const unknownPlaceId = createRuntimeIds(createFakeClock(MON_NOW)).next();

    insertVisit(h, { userId: visitor, placeId, status: 'counted' });
    insertVisit(h, { userId: dweller, placeId, status: 'dwelling' });
    insertVisit(h, { userId: voider, placeId, status: 'voided' });

    const deps = makePhotoDeps(h);
    const body = await smallJpeg();

    await expect(
      uploadPhoto(deps, {
        userId: addUser(h),
        placeId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['not-allowed'] });

    await expect(
      uploadPhoto(deps, {
        userId: dweller,
        placeId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['not-allowed'] });

    await expect(
      uploadPhoto(deps, { userId: voider, placeId, body, contentType: 'image/jpeg', now: MON_NOW }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['not-allowed'] });

    await expect(
      uploadPhoto(deps, {
        userId: creator,
        placeId: unknownPlaceId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['not-found'] });

    await expect(
      uploadPhoto(deps, {
        userId: creator,
        placeId: hiddenPlaceId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['not-found'] });

    const byVisitor = await uploadPhoto(deps, {
      userId: visitor,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: MON_NOW,
    });
    expect(byVisitor.placeId).toBe(placeId);

    const byCreator = await uploadPhoto(deps, {
      userId: creator,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: MON_NOW + 1000,
    });
    expect(byCreator.placeId).toBe(placeId);
  });

  it('stores stripped WebP in MediaStore, writes place_photos row, and publishes place.changed', async () => {
    const h = newDb();
    const creator = addUser(h, { displayName: '小美' });
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: creator });
    const deps = makePhotoDeps(h);

    const uploaded = await uploadPhoto(deps, {
      userId: creator,
      placeId,
      body: await gpsJpeg(),
      contentType: 'image/jpeg',
      now: MON_NOW,
    });

    const row = h.sqlite.prepare('SELECT * FROM place_photos WHERE id = ?').get(uploaded.id) as
      Record<string, unknown> | undefined;
    expect(row).toBeDefined();
    expect(row?.['place_id']).toBe(placeId);
    expect(row?.['user_id']).toBe(creator);
    expect(row?.['source']).toBe('user');
    expect(row?.['status']).toBe('visible');
    expect(row?.['path']).toBe(`${uploaded.id}.webp`);

    const stored = await deps.media.read(`${uploaded.id}.webp`);
    expect(stored).not.toBeNull();
    expect(row?.['bytes']).toBe(stored!.length);

    const inspected = await inspectStrippedWebp(stored!);
    expect(inspected.isWebp).toBe(true);
    expect(inspected.hasExif).toBe(false);
    expect(inspected.hasExifAscii).toBe(false);
    expect(inspected.hasGpsAscii).toBe(false);
    expect(row?.['width']).toBe(inspected.width);
    expect(row?.['height']).toBe(inspected.height);

    expect(deps.hub.placeChanged).toContainEqual({
      type: 'place.changed',
      placeId,
      what: 'photos',
    });
  });

  it('enforces daily limit (10/day): deleting does not refund, next Taipei day works again', async () => {
    const h = newDb();
    const userId = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: userId });
    const clock = createFakeClock(MON_NOW);
    const deps = makePhotoDeps(h, { clock });
    const body = await smallJpeg();

    for (let i = 0; i < PHOTOS_PER_DAY - 1; i += 1) {
      insertPhotoRow(h, { placeId, userId, createdAt: MON_NOW - (i + 1) * 1000 });
    }

    const tenth = await uploadPhoto(deps, {
      userId,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: MON_NOW,
    });

    await expect(
      uploadPhoto(deps, {
        userId,
        placeId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW + 1000,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['daily-limit'] });

    // Deleting one does not free a slot on the same Taipei day.
    await removePhoto(deps, { userId, photoId: tenth.id, now: MON_NOW + 2000 });
    await expect(
      uploadPhoto(deps, {
        userId,
        placeId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW + 3000,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['daily-limit'] });

    // Next Taipei day works again.
    clock.set(NEXT_DAY_NOW);
    const nextDayPhoto = await uploadPhoto(deps, {
      userId,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: NEXT_DAY_NOW,
    });
    expect(nextDayPhoto.placeId).toBe(placeId);
  });

  it('enforces total limit (100 non-deleted): deleting one frees a slot', async () => {
    const h = newDb();
    const userId = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: userId });
    const deps = makePhotoDeps(h);
    const body = await smallJpeg();

    const oldIds: string[] = [];
    for (let i = 0; i < PHOTOS_TOTAL - 1; i += 1) {
      // Spread across earlier days so the daily limit is not hit.
      const createdAt = MON_NOW - (Math.floor(i / 5) + 2) * 86_400_000 - (i % 5) * 1000;
      oldIds.push(insertPhotoRow(h, { placeId, userId, createdAt }));
    }

    await uploadPhoto(deps, { userId, placeId, body, contentType: 'image/jpeg', now: MON_NOW });

    await expect(
      uploadPhoto(deps, {
        userId,
        placeId,
        body,
        contentType: 'image/jpeg',
        now: MON_NOW + 1000,
      }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['total-limit'] });

    // Marking one deleted frees a slot.
    h.sqlite.prepare("UPDATE place_photos SET status = 'deleted' WHERE id = ?").run(oldIds[0]);
    const afterDelete = await uploadPhoto(deps, {
      userId,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: MON_NOW + 2000,
    });
    expect(afterDelete.placeId).toBe(placeId);
  });

  it('enforces global storage cap: non-deleted bytes count, deleted bytes do not', async () => {
    const h = newDb();
    const userId = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: userId });
    const deps = makePhotoDeps(h);
    const body = await smallJpeg();

    const bigId = insertPhotoRow(h, {
      placeId,
      userId: null,
      source: 'mock',
      bytes: PHOTO_STORAGE_LIMIT_BYTES - 10,
      status: 'visible',
      createdAt: MON_NOW - 86_400_000,
    });

    await expect(
      uploadPhoto(deps, { userId, placeId, body, contentType: 'image/jpeg', now: MON_NOW }),
    ).rejects.toMatchObject({ name: PhotoError.name, code: PHOTO_ERRORS['storage-full'] });

    // No new row or file stored.
    const count = (
      h.sqlite.prepare('SELECT COUNT(*) AS c FROM place_photos').get() as { c: number }
    ).c;
    expect(count).toBe(1);

    // Same bytes but deleted -> upload succeeds.
    h.sqlite.prepare("UPDATE place_photos SET status = 'deleted' WHERE id = ?").run(bigId);
    const uploaded = await uploadPhoto(deps, {
      userId,
      placeId,
      body,
      contentType: 'image/jpeg',
      now: MON_NOW + 1000,
    });
    expect(await deps.media.read(`${uploaded.id}.webp`)).not.toBeNull();
  });

  it('lists visible photos newest-first with contributorLabel, mine, and canDelete', () => {
    const h = newDb();
    const uploader = addUser(h, { displayName: '阿哲' });
    const friend = addUser(h, { displayName: '好友' });
    const stranger = addUser(h, { displayName: '路人' });
    const admin = addUser(h, { displayName: '管理員', role: 'admin' });
    addFriend(h, uploader, friend);

    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: uploader });
    const older = insertPhotoRow(h, { placeId, userId: uploader, createdAt: MON_NOW - 5000 });
    const newer = insertPhotoRow(h, { placeId, userId: uploader, createdAt: MON_NOW - 1000 });
    insertPhotoRow(h, { placeId, userId: uploader, status: 'hidden', createdAt: MON_NOW });
    insertPhotoRow(h, { placeId, userId: uploader, status: 'deleted', createdAt: MON_NOW + 1000 });

    const forFriend = listPhotos(h, friend, placeId);
    expect(forFriend.map((p) => p.id)).toEqual([newer, older]);
    expect(forFriend[0]?.uploader.label).toBe(contributorLabel(h, friend, uploader));
    expect(forFriend[0]?.mine).toBe(false);
    expect(forFriend[0]?.canDelete).toBe(false);

    const forStranger = listPhotos(h, stranger, placeId);
    expect(forStranger[0]?.uploader.label).toBe(contributorLabel(h, stranger, uploader));

    const forUploader = listPhotos(h, uploader, placeId);
    expect(forUploader[0]?.mine).toBe(true);
    expect(forUploader[0]?.canDelete).toBe(true);

    const forAdmin = listPhotos(h, admin, placeId);
    expect(forAdmin[0]?.mine).toBe(false);
    expect(forAdmin[0]?.canDelete).toBe(true);
  });

  it('removes a photo for uploader or admin, removes file, emits event, and refuses others', async () => {
    const h = newDb();
    const uploader = addUser(h);
    const other = addUser(h);
    const admin = addUser(h, { role: 'admin' });
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: uploader });
    const deps = makePhotoDeps(h);

    const photo1 = insertPhotoRow(h, { placeId, userId: uploader });
    await deps.media.put(`${photo1}.webp`, Buffer.from('webp-bytes-1'));

    // Another user is refused; row and file remain.
    await expect(
      removePhoto(deps, { userId: other, photoId: photo1, now: MON_NOW }),
    ).rejects.toThrow();
    expect(
      (
        h.sqlite.prepare('SELECT status FROM place_photos WHERE id = ?').get(photo1) as {
          status: string;
        }
      ).status,
    ).toBe('visible');
    expect(await deps.media.read(`${photo1}.webp`)).not.toBeNull();

    // Uploader succeeds.
    await removePhoto(deps, { userId: uploader, photoId: photo1, now: MON_NOW + 1000 });
    expect(
      (
        h.sqlite.prepare('SELECT status FROM place_photos WHERE id = ?').get(photo1) as {
          status: string;
        }
      ).status,
    ).toBe('deleted');
    expect(await deps.media.read(`${photo1}.webp`)).toBeNull();
    expect(deps.hub.placeChanged).toContainEqual({
      type: 'place.changed',
      placeId,
      what: 'photos',
    });

    // Admin can delete someone else's photo.
    const photo2 = insertPhotoRow(h, { placeId, userId: uploader, createdAt: MON_NOW + 2000 });
    await deps.media.put(`${photo2}.webp`, Buffer.from('webp-bytes-2'));
    await removePhoto(deps, { userId: admin, photoId: photo2, now: MON_NOW + 3000 });
    expect(
      (
        h.sqlite.prepare('SELECT status FROM place_photos WHERE id = ?').get(photo2) as {
          status: string;
        }
      ).status,
    ).toBe('deleted');
    expect(await deps.media.read(`${photo2}.webp`)).toBeNull();
  });

  it('applyPhotoReport auto-hides only after PHOTO_REPORT_HIDE_COUNT distinct reporters', () => {
    expect(PHOTO_REPORT_HIDE_COUNT).toBe(3);
    const h = newDb();
    const uploader = addUser(h);
    const repA = addUser(h);
    const repB = addUser(h);
    const repC = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: uploader });
    const photoId = insertPhotoRow(h, { placeId, userId: uploader });
    const deps = makePhotoDeps(h);

    insertPhotoReportRow(h, repA, photoId, MON_NOW);
    expect(applyPhotoReport(h, deps.hub, photoId, MON_NOW)).toEqual({ hidden: false });

    insertPhotoReportRow(h, repB, photoId, MON_NOW + 1000);
    expect(applyPhotoReport(h, deps.hub, photoId, MON_NOW + 1000)).toEqual({ hidden: false });

    // Same reporter A again -> still only 2 distinct reporters.
    insertPhotoReportRow(h, repA, photoId, MON_NOW + 2000);
    expect(applyPhotoReport(h, deps.hub, photoId, MON_NOW + 2000)).toEqual({ hidden: false });

    // Third distinct reporter C -> hidden + place.changed event.
    insertPhotoReportRow(h, repC, photoId, MON_NOW + 3000);
    expect(applyPhotoReport(h, deps.hub, photoId, MON_NOW + 3000)).toEqual({ hidden: true });
    expect(
      (
        h.sqlite.prepare('SELECT status FROM place_photos WHERE id = ?').get(photoId) as {
          status: string;
        }
      ).status,
    ).toBe('hidden');
    expect(deps.hub.placeChanged).toContainEqual({
      type: 'place.changed',
      placeId,
      what: 'photos',
    });
  });
});
