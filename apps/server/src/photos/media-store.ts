import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface MediaStore {
  put(name: string, data: Buffer): Promise<void>;
  read(name: string): Promise<Buffer | null>;
  remove(name: string): Promise<void>;
}

const VALID_MEDIA_NAME = /^[0-9a-f-]{36}\.webp$/;

function assertValidMediaName(name: string): void {
  if (!VALID_MEDIA_NAME.test(name)) {
    throw new Error(`invalid media filename: ${name}`);
  }
}

export class DiskMediaStore implements MediaStore {
  private readonly dir: string;
  private dirReady = false;

  constructor(dir: string) {
    this.dir = dir;
  }

  async put(name: string, data: Buffer): Promise<void> {
    assertValidMediaName(name);
    if (!this.dirReady) {
      await mkdir(this.dir, { recursive: true });
      this.dirReady = true;
    }
    await writeFile(join(this.dir, name), data);
  }

  async read(name: string): Promise<Buffer | null> {
    assertValidMediaName(name);
    try {
      return await readFile(join(this.dir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async remove(name: string): Promise<void> {
    assertValidMediaName(name);
    try {
      await unlink(join(this.dir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw error;
    }
  }
}

export class MemoryMediaStore implements MediaStore {
  private readonly store = new Map<string, Buffer>();

  put(name: string, data: Buffer): Promise<void> {
    this.store.set(name, Buffer.from(data));
    return Promise.resolve();
  }

  read(name: string): Promise<Buffer | null> {
    const data = this.store.get(name);
    return Promise.resolve(data === undefined ? null : Buffer.from(data));
  }

  remove(name: string): Promise<void> {
    this.store.delete(name);
    return Promise.resolve();
  }
}
