import {
  PHOTO_CARD_COUNT,
  PHOTO_ERRORS,
  PHOTO_MAX_BYTES,
  PHOTO_STORAGE_LIMIT_BYTES,
  PHOTOS_PER_DAY,
  createFakeClock,
  photoUploadResponse,
} from '@bitemap/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import type { DbHandle } from '../db';
import { createRuntimeIds } from '../ids';
import { contributorLabel } from '../places/labels';
import { PresenceStore } from '../presence/store';
import type { Context } from '../trpc/context';
import { appRouter } from '../trpc/root';
import { MemoryMediaStore } from './media-store';
import {
  MON_NOW,
  RecordingEventHub,
  TOWN_CENTER,
  addFriend,
  addUser,
  closeHandles,
  gpsJpeg,
  insertPhotoRow,
  insertPlace,
  insertVisit,
  inspectStrippedWebp,
  newDb,
  smallGif,
  smallJpeg,
} from './photos-rig.fixture';

const ORIGIN = 'http://127.0.0.1:5181';
const HOST = '127.0.0.1:5181';

interface RestRig {
  app: FastifyInstance;
  h: DbHandle;
  media: MemoryMediaStore;
}

const rigs: RestRig[] = [];

afterEach(async () => {
  for (const rig of rigs) {
    await rig.app.close();
  }
  rigs.length = 0;
  closeHandles();
});

function makeRestRig(now: number = MON_NOW): RestRig {
  const h = newDb();
  const media = new MemoryMediaStore();
  const app = buildApp({
    db: h,
    clock: createFakeClock(now),
    nodeEnv: 'test',
    devAuth: true,
    cookieSecure: false,
    media,
  });
  const rig = { app, h, media };
  rigs.push(rig);
  return rig;
}

async function signIn(rig: RestRig, userId: string): Promise<string> {
  const response = await rig.app.inject({
    method: 'POST',
    url: '/api/dev/session',
    headers: { origin: ORIGIN, host: HOST, 'content-type': 'application/json' },
    payload: { userId },
  });
  const raw = response.headers['set-cookie'];
  const cookies = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const cookie = cookies.find((v) => v.startsWith('bm_sid='));
  if (cookie === undefined) throw new Error('no session cookie');
  return cookie.split(';')[0] ?? '';
}

function makeCaller(
  h: DbHandle,
  userId: string | null,
  media: MemoryMediaStore,
  hub?: RecordingEventHub,
  now: number = MON_NOW,
) {
  const clock = createFakeClock(now);
  const ctx: Context = {
    userId,
    guest: null,
    ip: '127.0.0.1',
    req: {} as Context['req'],
    res: {} as Context['res'],
    hub: hub ?? new RecordingEventHub({ clock }),
    h,
    presence: new PresenceStore({ clock }),
    clock,
    media,
  };
  return appRouter.createCaller(ctx);
}

describe('photo REST endpoints', () => {
  it('POST /api/places/:id/photos uploads stripped WebP and GET /media/:file serves it with immutable cache headers', async () => {
    const rig = makeRestRig();
    const userId = addUser(rig.h, { displayName: '小美' });
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: userId });
    const cookie = await signIn(rig, userId);

    const uploadRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: {
        origin: ORIGIN,
        host: HOST,
        cookie,
        'content-type': 'image/jpeg',
      },
      payload: await gpsJpeg(),
    });

    expect(uploadRes.statusCode).toBe(201);
    const parsed = photoUploadResponse.parse(uploadRes.json());
    expect(parsed.photo.placeId).toBe(placeId);
    expect(parsed.photo.url).toBe(`/media/${parsed.photo.id}.webp`);

    const mediaRes = await rig.app.inject({
      method: 'GET',
      url: parsed.photo.url,
    });
    expect(mediaRes.statusCode).toBe(200);
    expect(mediaRes.headers['content-type']).toContain('image/webp');
    const cacheControl = String(mediaRes.headers['cache-control'] ?? '');
    expect(cacheControl).toContain('max-age=31536000');
    expect(cacheControl).toContain('immutable');

    const inspected = await inspectStrippedWebp(mediaRes.rawPayload);
    expect(inspected.isWebp).toBe(true);
    expect(inspected.hasExif).toBe(false);
    expect(inspected.hasXmp).toBe(false);
    expect(inspected.hasIptc).toBe(false);
    expect(inspected.hasIcc).toBe(false);
    expect(inspected.hasExifAscii).toBe(false);
    expect(inspected.hasGpsAscii).toBe(false);
  });

  it('rejects anonymous (401), unallowed (403), unknown place (404), too-large (413), and unsupported content-type (415/400)', async () => {
    const rig = makeRestRig();
    const creator = addUser(rig.h);
    const stranger = addUser(rig.h);
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: creator });
    const unknownPlaceId = createRuntimeIds(createFakeClock(MON_NOW)).next();
    const creatorCookie = await signIn(rig, creator);
    const strangerCookie = await signIn(rig, stranger);
    const jpeg = await smallJpeg();

    // Anonymous -> 401
    const anonRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(anonRes.statusCode).toBe(401);

    // No stamp -> 403 not-allowed
    const forbidRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie: strangerCookie, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(forbidRes.statusCode).toBe(403);
    expect(forbidRes.json()).toMatchObject({ error: PHOTO_ERRORS['not-allowed'] });

    // Unknown place -> 404
    const notFoundRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${unknownPlaceId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie: creatorCookie, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(notFoundRes.statusCode).toBe(404);

    // Oversized body -> 413
    const bigRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie: creatorCookie, 'content-type': 'image/jpeg' },
      payload: Buffer.alloc(PHOTO_MAX_BYTES + 1, 0xff),
    });
    expect(bigRes.statusCode).toBe(413);

    // Unsupported Content-Type: image/gif -> 415 or 400, nothing stored
    const gifRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie: creatorCookie, 'content-type': 'image/gif' },
      payload: await smallGif(),
    });
    expect([400, 415]).toContain(gifRes.statusCode);
    const storedCount = (
      rig.h.sqlite.prepare('SELECT COUNT(*) AS c FROM place_photos').get() as { c: number }
    ).c;
    expect(storedCount).toBe(0);
  });

  it('returns 429 on daily limit and 507 on storage cap', async () => {
    const rig = makeRestRig();
    const userId = addUser(rig.h);
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: userId });
    const cookie = await signIn(rig, userId);
    const jpeg = await smallJpeg();

    for (let i = 0; i < PHOTOS_PER_DAY; i += 1) {
      insertPhotoRow(rig.h, { placeId, userId, createdAt: MON_NOW - (i + 1) * 1000 });
    }
    const dailyRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(dailyRes.statusCode).toBe(429);
    expect(dailyRes.json()).toMatchObject({ error: PHOTO_ERRORS['daily-limit'] });

    // Storage cap -> 507 storage-full for a different user with a counted visit
    const visitor = addUser(rig.h);
    insertVisit(rig.h, { userId: visitor, placeId, status: 'counted' });
    const visitorCookie = await signIn(rig, visitor);
    insertPhotoRow(rig.h, {
      placeId,
      userId: null,
      source: 'mock',
      bytes: PHOTO_STORAGE_LIMIT_BYTES - 10,
      status: 'visible',
      createdAt: MON_NOW - 86_400_000,
    });
    const fullRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { origin: ORIGIN, host: HOST, cookie: visitorCookie, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(fullRes.statusCode).toBe(507);
    expect(fullRes.json()).toMatchObject({ error: PHOTO_ERRORS['storage-full'] });
  });

  it('GET /media/:file returns 404 for hidden, deleted, unknown, and malformed names', async () => {
    const rig = makeRestRig();
    const userId = addUser(rig.h);
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: userId });

    const hiddenId = insertPhotoRow(rig.h, { placeId, userId, status: 'hidden' });
    const deletedId = insertPhotoRow(rig.h, { placeId, userId, status: 'deleted' });
    const unknownId = createRuntimeIds(createFakeClock(MON_NOW)).next();
    await rig.media.put(`${hiddenId}.webp`, Buffer.from('hidden-bytes'));
    await rig.media.put(`${deletedId}.webp`, Buffer.from('deleted-bytes'));

    for (const url of [
      `/media/${hiddenId}.webp`,
      `/media/${deletedId}.webp`,
      `/media/${unknownId}.webp`,
      '/media/..%2Fx',
      '/media/x.jpg',
    ]) {
      const res = await rig.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
    }
  });
});

describe('photo tRPC procedures and reports auto-hide', () => {
  it('places.photos lists visible newest-first with contributorLabel; places.get caps at PHOTO_CARD_COUNT', async () => {
    const rig = makeRestRig();
    const uploader = addUser(rig.h, { displayName: '小美' });
    const friend = addUser(rig.h, { displayName: '阿哲' });
    const stranger = addUser(rig.h, { displayName: '陌生人' });
    addFriend(rig.h, uploader, friend);

    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: uploader });
    const p1 = insertPhotoRow(rig.h, { placeId, userId: uploader, createdAt: MON_NOW - 4000 });
    const p2 = insertPhotoRow(rig.h, { placeId, userId: uploader, createdAt: MON_NOW - 3000 });
    const p3 = insertPhotoRow(rig.h, { placeId, userId: uploader, createdAt: MON_NOW - 2000 });
    const p4 = insertPhotoRow(rig.h, { placeId, userId: uploader, createdAt: MON_NOW - 1000 });
    insertPhotoRow(rig.h, { placeId, userId: uploader, status: 'hidden', createdAt: MON_NOW });

    const friendCaller = makeCaller(rig.h, friend, rig.media);
    const listForFriend = await friendCaller.places.photos({ id: placeId });
    expect(listForFriend.map((p) => p.id)).toEqual([p4, p3, p2, p1]);
    expect(listForFriend[0]?.uploader.label).toBe(contributorLabel(rig.h, friend, uploader));

    const strangerCaller = makeCaller(rig.h, stranger, rig.media);
    const listForStranger = await strangerCaller.places.photos({ id: placeId });
    expect(listForStranger[0]?.uploader.label).toBe(contributorLabel(rig.h, stranger, uploader));

    const detail = await strangerCaller.places.get({ id: placeId });
    expect(detail.photos.length).toBeLessThanOrEqual(PHOTO_CARD_COUNT);
    expect(detail.photos.map((p) => p.id)).toEqual([p4, p3, p2]);
  });

  it('places.removePhoto allows uploader and admin, refuses another user', async () => {
    const rig = makeRestRig();
    const uploader = addUser(rig.h);
    const other = addUser(rig.h);
    const admin = addUser(rig.h, { role: 'admin' });
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: uploader });

    const photo1 = insertPhotoRow(rig.h, { placeId, userId: uploader });
    await rig.media.put(`${photo1}.webp`, Buffer.from('data-1'));

    const otherCaller = makeCaller(rig.h, other, rig.media);
    await expect(
      otherCaller.places.removePhoto({ photoId: photo1 }).catch((err: unknown) => {
        expect(['FORBIDDEN', 'NOT_FOUND']).toContain((err as { code?: string }).code);
        throw err;
      }),
    ).rejects.toThrow();
    expect(await rig.media.read(`${photo1}.webp`)).not.toBeNull();

    const uploaderCaller = makeCaller(rig.h, uploader, rig.media);
    await expect(uploaderCaller.places.removePhoto({ photoId: photo1 })).resolves.toEqual({
      ok: true,
    });
    expect(await rig.media.read(`${photo1}.webp`)).toBeNull();

    const photo2 = insertPhotoRow(rig.h, { placeId, userId: uploader, createdAt: MON_NOW + 1000 });
    await rig.media.put(`${photo2}.webp`, Buffer.from('data-2'));
    const adminCaller = makeCaller(rig.h, admin, rig.media);
    await expect(adminCaller.places.removePhoto({ photoId: photo2 })).resolves.toEqual({
      ok: true,
    });
    expect(await rig.media.read(`${photo2}.webp`)).toBeNull();
  });

  it('safety.reports.create hides a photo after 3 distinct reporters and rejects unknown photo ids', async () => {
    const rig = makeRestRig();
    const uploader = addUser(rig.h);
    const repA = addUser(rig.h);
    const repB = addUser(rig.h);
    const repC = addUser(rig.h);
    const placeId = insertPlace(rig.h, { ...TOWN_CENTER, createdBy: uploader });
    const photoId = insertPhotoRow(rig.h, { placeId, userId: uploader });
    await rig.media.put(`${photoId}.webp`, Buffer.from('visible-photo'));

    const hub = new RecordingEventHub({ clock: createFakeClock(MON_NOW) });
    const callerA = makeCaller(rig.h, repA, rig.media, hub);
    const callerB = makeCaller(rig.h, repB, rig.media, hub);
    const callerC = makeCaller(rig.h, repC, rig.media, hub);

    await callerA.safety.reports.create({
      targetKind: 'photo',
      targetId: photoId,
      reason: 'inappropriate',
    });
    await callerB.safety.reports.create({
      targetKind: 'photo',
      targetId: photoId,
      reason: 'inappropriate',
    });
    // A reports again -> still only 2 distinct reporters
    await callerA.safety.reports.create({
      targetKind: 'photo',
      targetId: photoId,
      reason: 'other',
    });

    const stillVisible = await callerA.places.photos({ id: placeId });
    expect(stillVisible.map((p) => p.id)).toContain(photoId);

    // 3rd distinct reporter -> hidden
    await callerC.safety.reports.create({
      targetKind: 'photo',
      targetId: photoId,
      reason: 'inappropriate',
    });

    const afterHide = await callerA.places.photos({ id: placeId });
    expect(afterHide.map((p) => p.id)).not.toContain(photoId);

    const detail = await callerA.places.get({ id: placeId });
    expect(detail.photos.map((p) => p.id)).not.toContain(photoId);

    const mediaRes = await rig.app.inject({ method: 'GET', url: `/media/${photoId}.webp` });
    expect(mediaRes.statusCode).toBe(404);

    expect(hub.placeChanged).toContainEqual({
      type: 'place.changed',
      placeId,
      what: 'photos',
    });

    // Reporting an unknown photo id -> NOT_FOUND or BAD_REQUEST, no report row
    const unknownPhotoId = createRuntimeIds(createFakeClock(MON_NOW)).next();
    const beforeCount = (
      rig.h.sqlite
        .prepare("SELECT COUNT(*) AS c FROM reports WHERE target_kind = 'photo'")
        .get() as {
        c: number;
      }
    ).c;
    await expect(
      callerA.safety.reports
        .create({
          targetKind: 'photo',
          targetId: unknownPhotoId,
          reason: 'inappropriate',
        })
        .catch((err: unknown) => {
          expect(['NOT_FOUND', 'BAD_REQUEST']).toContain((err as { code?: string }).code);
          throw err;
        }),
    ).rejects.toThrow();
    const afterCount = (
      rig.h.sqlite
        .prepare("SELECT COUNT(*) AS c FROM reports WHERE target_kind = 'photo'")
        .get() as {
        c: number;
      }
    ).c;
    expect(afterCount).toBe(beforeCount);
  });
});
