import { PHOTO_ERRORS, PHOTOS_PER_DAY } from '@bitemap/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { PhotoError } from './errors';
import {
  MON_NOW,
  TOWN_CENTER,
  addUser,
  closeHandles,
  insertPlace,
  insertVisit,
  makePhotoDeps,
  newDb,
  smallJpeg,
} from './photos-rig.fixture';
import { uploadPhoto } from './upload';

afterEach(closeHandles);

describe('uploadPhoto concurrency', () => {
  it('enforces daily limit across parallel uploads and cleans up rejected files', async () => {
    const h = newDb();
    const creator = addUser(h);
    const visitor = addUser(h);
    const placeId = insertPlace(h, { ...TOWN_CENTER, createdBy: creator });
    insertVisit(h, { userId: visitor, placeId, status: 'counted' });

    const baseDeps = makePhotoDeps(h);
    const storedFiles = new Set<string>();
    const deps = {
      ...baseDeps,
      media: {
        async put(name: string, data: Buffer) {
          await baseDeps.media.put(name, data);
          storedFiles.add(name);
        },
        read: (name: string) => baseDeps.media.read(name),
        async remove(name: string) {
          await baseDeps.media.remove(name);
          storedFiles.delete(name);
        },
      },
    };
    const body = await smallJpeg();

    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        uploadPhoto(deps, {
          userId: visitor,
          placeId,
          body,
          contentType: 'image/jpeg',
          now: MON_NOW + i,
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(PHOTOS_PER_DAY);
    expect(rejected).toHaveLength(12 - PHOTOS_PER_DAY);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(PhotoError);
      expect((r.reason as PhotoError).code).toBe(PHOTO_ERRORS['daily-limit']);
    }

    const rows = h.sqlite.prepare('SELECT id, path FROM place_photos').all() as Array<{
      id: string;
      path: string;
    }>;
    expect(rows).toHaveLength(PHOTOS_PER_DAY);
    expect(storedFiles.size).toBe(PHOTOS_PER_DAY);

    for (const row of rows) {
      expect(await deps.media.read(row.path)).not.toBeNull();
    }
  });
});
