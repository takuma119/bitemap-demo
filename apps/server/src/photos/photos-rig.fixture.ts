import { DAY_MS, createFakeClock, taipeiDay, type Clock } from '@bitemap/shared';
import sharp from 'sharp';

import type { DbHandle } from '../db';
import { insertRow } from '../db/test-fixtures';
import { createRuntimeIds } from '../ids';
import type { ServerEvent } from '../realtime/events';
import { EventHub } from '../realtime/hub';
import {
  MON_NOW,
  TOWN_CENTER,
  addFriend,
  addUser,
  closeHandles,
  insertPlace,
  newDb,
} from '../trpc/routers/places-contrib.fixture';
import { MemoryMediaStore } from './media-store';
import type { PhotoDeps } from './upload';

export { MON_NOW, TOWN_CENTER, addFriend, addUser, closeHandles, insertPlace, newDb };

export type PlaceChangedEvent = Extract<ServerEvent, { type: 'place.changed' }>;

export class RecordingEventHub extends EventHub {
  readonly placeChanged: PlaceChangedEvent[] = [];

  override broadcast(event: ServerEvent): void {
    if (event.type === 'place.changed') {
      this.placeChanged.push(event);
    }
    super.broadcast(event);
  }
}

export function makePhotoDeps(
  h: DbHandle,
  opts: { now?: number; clock?: Clock; hub?: RecordingEventHub; media?: MemoryMediaStore } = {},
): PhotoDeps & { hub: RecordingEventHub; media: MemoryMediaStore } {
  const clock = opts.clock ?? createFakeClock(opts.now ?? MON_NOW);
  const hub = opts.hub ?? new RecordingEventHub({ clock });
  const media = opts.media ?? new MemoryMediaStore();
  return { h, hub, clock, media };
}

export function insertVisit(
  h: DbHandle,
  opts: {
    userId: string;
    placeId: string;
    status: 'dwelling' | 'counted' | 'voided';
    now?: number;
  },
): string {
  const now = opts.now ?? MON_NOW;
  const id = createRuntimeIds(createFakeClock(now)).next();
  insertRow(h.sqlite, 'visits', {
    id,
    user_id: opts.userId,
    place_id: opts.placeId,
    visit_day: taipeiDay(now),
    arrived_at: now - 10 * 60_000,
    pressed_at: opts.status === 'counted' ? now : null,
    counted_at: opts.status === 'counted' ? now : null,
    status: opts.status,
    method: opts.status === 'counted' ? 'button' : null,
    meal_id: null,
    comment: null,
    comment_at: null,
    comment_hidden: 0,
    spoofed: 0,
    is_mock: 0,
    created_at: now,
  });
  return id;
}

export function insertPhotoRow(
  h: DbHandle,
  opts: {
    id?: string;
    placeId: string;
    userId: string | null;
    source?: 'user' | 'mock' | 'admin';
    path?: string;
    width?: number;
    height?: number;
    bytes?: number;
    status?: 'visible' | 'hidden' | 'deleted';
    createdAt?: number;
  },
): string {
  const createdAt = opts.createdAt ?? MON_NOW;
  const id = opts.id ?? createRuntimeIds(createFakeClock(createdAt)).next();
  insertRow(h.sqlite, 'place_photos', {
    id,
    place_id: opts.placeId,
    user_id: opts.userId,
    source: opts.source ?? 'user',
    path: opts.path ?? `${id}.webp`,
    width: opts.width ?? 800,
    height: opts.height ?? 600,
    bytes: opts.bytes ?? 12_345,
    status: opts.status ?? 'visible',
    created_at: createdAt,
  });
  return id;
}

export function isWebpMagic(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

export async function inspectStrippedWebp(buf: Buffer): Promise<{
  isWebp: boolean;
  hasExif: boolean;
  hasXmp: boolean;
  hasIptc: boolean;
  hasIcc: boolean;
  hasExifAscii: boolean;
  hasGpsAscii: boolean;
  width: number | undefined;
  height: number | undefined;
}> {
  const meta = await sharp(buf).metadata();
  return {
    isWebp: isWebpMagic(buf),
    hasExif: meta.exif !== undefined,
    hasXmp: meta.xmp !== undefined,
    hasIptc: meta.iptc !== undefined,
    hasIcc: meta.icc !== undefined,
    hasExifAscii: buf.includes(Buffer.from('Exif')),
    hasGpsAscii: buf.includes(Buffer.from('GPS')),
    width: meta.width,
    height: meta.height,
  };
}

let cachedGpsJpeg: Promise<Buffer> | undefined;
export function gpsJpeg(): Promise<Buffer> {
  cachedGpsJpeg ??= sharp({
    create: { width: 2400, height: 1800, channels: 3, background: { r: 201, g: 69, b: 45 } },
  })
    .jpeg({ quality: 80 })
    .withExif({
      IFD0: {
        Make: 'BiteCam',
        Model: 'BiteCam Pro',
        DateTime: '2026:12:07 12:00:00',
      },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '24/1 57/1 25/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '121/1 14/1 24/1',
      },
    })
    .toBuffer();
  return cachedGpsJpeg;
}

let cachedSmallJpeg: Promise<Buffer> | undefined;
export function smallJpeg(): Promise<Buffer> {
  cachedSmallJpeg ??= sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 42, g: 120, b: 190 } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
  return cachedSmallJpeg;
}

let cachedOrientedJpeg: Promise<Buffer> | undefined;
export function orientedJpeg(): Promise<Buffer> {
  cachedOrientedJpeg ??= sharp({
    create: { width: 300, height: 200, channels: 3, background: { r: 90, g: 160, b: 80 } },
  })
    .jpeg({ quality: 80 })
    .withExif({
      IFD0: {
        Orientation: '6',
      },
    })
    .toBuffer();
  return cachedOrientedJpeg;
}

let cachedIccPng: Promise<Buffer> | undefined;
export function iccPng(): Promise<Buffer> {
  cachedIccPng ??= sharp({
    create: { width: 200, height: 150, channels: 3, background: { r: 240, g: 200, b: 60 } },
  })
    .withIccProfile('srgb')
    .png()
    .toBuffer();
  return cachedIccPng;
}

let cachedSmallWebp: Promise<Buffer> | undefined;
export function smallWebp(): Promise<Buffer> {
  cachedSmallWebp ??= sharp({
    create: { width: 200, height: 150, channels: 3, background: { r: 120, g: 60, b: 200 } },
  })
    .webp({ quality: 80 })
    .toBuffer();
  return cachedSmallWebp;
}

let cachedSmallGif: Promise<Buffer> | undefined;
export function smallGif(): Promise<Buffer> {
  cachedSmallGif ??= sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .gif()
    .toBuffer();
  return cachedSmallGif;
}

export function randomBytesBuf(): Buffer {
  return Buffer.from('not-an-image-payload-0123456789abcdef', 'utf8');
}

export const NEXT_DAY_NOW = MON_NOW + DAY_MS;
