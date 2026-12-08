import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { DiskMediaStore, MemoryMediaStore } from './media-store';

const SERVER_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const VALID_NAME = '01950000-0000-7000-8000-000000000001.webp';

describe('MediaStore', () => {
  const createdDirs: string[] = [];

  afterEach(async () => {
    for (const dir of createdDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('MemoryMediaStore round-trips and removes buffers', async () => {
    const store = new MemoryMediaStore();
    const payload = Buffer.from('webp-bytes');
    await store.put(VALID_NAME, payload);
    expect(await store.read(VALID_NAME)).toEqual(payload);
    await store.remove(VALID_NAME);
    expect(await store.read(VALID_NAME)).toBeNull();
  });

  it('DiskMediaStore round-trips, removes, and rejects unsafe filenames', async () => {
    const dir = join(SERVER_ROOT, '.test-media', randomBytes(8).toString('hex'));
    createdDirs.push(dir);
    const store = new DiskMediaStore(dir);

    const payload = Buffer.from('disk-webp-bytes');
    await store.put(VALID_NAME, payload);
    expect(await store.read(VALID_NAME)).toEqual(payload);
    await store.remove(VALID_NAME);
    expect(await store.read(VALID_NAME)).toBeNull();

    await expect(store.put('../x.webp', payload)).rejects.toThrow();
    await expect(store.put('a.jpg', payload)).rejects.toThrow();
    await expect(store.read('../x.webp')).rejects.toThrow();
    await expect(store.remove('a.jpg')).rejects.toThrow();
  });
});
