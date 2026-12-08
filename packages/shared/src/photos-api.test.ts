import { describe, expect, it } from 'vitest';

import {
  photoUploadResponse,
  placePhotoSchema,
  placesPhotosInput,
  placesRemovePhotoInput,
} from './photos-api';

const ID1 = '01950000-0000-7000-8000-000000000001';
const ID2 = '01950000-0000-7000-8000-000000000002';

const validPhoto = {
  id: ID1,
  placeId: ID2,
  url: `/media/${ID1}.webp`,
  width: 800,
  height: 600,
  createdAt: 1_700_000_000_000,
  uploader: { label: '阿哲', species: 'pig' as const, colour: 'orig' as const },
  mine: true,
  canDelete: true,
};

describe('photos-api schemas', () => {
  it('parses valid samples and rejects invalid ones', () => {
    expect(placePhotoSchema.parse(validPhoto).width).toBe(800);
    expect(() => placePhotoSchema.parse({ ...validPhoto, width: 800.5 })).toThrow();

    expect(placesPhotosInput.parse({ id: ID2 }).id).toBe(ID2);
    expect(() => placesPhotosInput.parse({ id: 'bad' })).toThrow();

    expect(placesRemovePhotoInput.parse({ photoId: ID1 }).photoId).toBe(ID1);
    expect(() => placesRemovePhotoInput.parse({ photoId: 'bad' })).toThrow();

    expect(photoUploadResponse.parse({ photo: validPhoto }).photo.id).toBe(ID1);
    expect(() => photoUploadResponse.parse({})).toThrow();
  });
});
