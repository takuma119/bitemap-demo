import { z } from 'zod';

import { colour, id, species } from './schemas';

export const placePhotoSchema = z.object({
  id,
  placeId: id,
  url: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  createdAt: z.number().int(),
  uploader: z.object({
    label: z.string(),
    species: species.nullable(),
    colour: colour.nullable(),
  }),
  mine: z.boolean(),
  canDelete: z.boolean(),
});
export type PlacePhoto = z.infer<typeof placePhotoSchema>;

export const placesPhotosInput = z.object({ id });
export type PlacesPhotosInput = z.infer<typeof placesPhotosInput>;

export const placesPhotosOutput = z.array(placePhotoSchema).max(50);
export type PlacesPhotosOutput = z.infer<typeof placesPhotosOutput>;

export const placesRemovePhotoInput = z.object({ photoId: id });
export type PlacesRemovePhotoInput = z.infer<typeof placesRemovePhotoInput>;

export const placesRemovePhotoOutput = z.object({ ok: z.literal(true) });
export type PlacesRemovePhotoOutput = z.infer<typeof placesRemovePhotoOutput>;

export const photoUploadResponse = z.object({
  photo: placePhotoSchema,
});
export type PhotoUploadResponse = z.infer<typeof photoUploadResponse>;

export const PHOTO_ERRORS = {
  'not-allowed': 'not-allowed',
  'daily-limit': 'daily-limit',
  'total-limit': 'total-limit',
  'storage-full': 'storage-full',
  'bad-image': 'bad-image',
  'too-large': 'too-large',
  'not-found': 'not-found',
} as const;
export type PhotoErrorCode = keyof typeof PHOTO_ERRORS;

export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoContentType = (typeof PHOTO_CONTENT_TYPES)[number];
