import type { Clock, PlacePhoto } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { EventHub } from '../realtime/hub';
import type { MediaStore } from './media-store';

export interface PhotoDeps {
  h: DbHandle;
  hub: EventHub;
  clock: Clock;
  media: MediaStore;
}

export function uploadPhoto(
  deps: PhotoDeps,
  input: { userId: string; placeId: string; body: Buffer; contentType: string; now: number },
): Promise<PlacePhoto> {
  void deps;
  void input;
  return Promise.reject(new Error('not implemented: uploadPhoto'));
}

export function listPhotos(h: DbHandle, viewerId: string | null, placeId: string): PlacePhoto[] {
  void h;
  void viewerId;
  void placeId;
  throw new Error('not implemented: listPhotos');
}

export function removePhoto(
  deps: PhotoDeps,
  input: { userId: string; photoId: string; now: number },
): Promise<void> {
  void deps;
  void input;
  return Promise.reject(new Error('not implemented: removePhoto'));
}

export function applyPhotoReport(
  h: DbHandle,
  hub: EventHub,
  photoId: string,
  now: number,
): { hidden: boolean } {
  void h;
  void hub;
  void photoId;
  void now;
  throw new Error('not implemented: applyPhotoReport');
}
