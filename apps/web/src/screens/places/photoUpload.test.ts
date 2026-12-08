/** WP5.8: client-side photo prepare/upload and its error copy. */
import { PHOTO_ERRORS, PHOTO_MAX_BYTES } from '@bitemap/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlacePhoto } from '@bitemap/shared';

import {
  PhotoUploadError,
  photoErrorZh,
  preparePhotoUpload,
  uploadPlacePhoto,
} from './photoUpload';

const PHOTO: PlacePhoto = {
  id: '01900000-0000-7000-8000-000000000001',
  placeId: '01900000-0000-7000-8000-000000000002',
  url: '/media/01900000-0000-7000-8000-000000000001.webp',
  width: 800,
  height: 600,
  createdAt: 1_800_000_000_000,
  uploader: { label: '阿明', species: null, colour: null },
  mine: true,
  canDelete: true,
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function jpegFile(bytes = 3): File {
  return new File([new Uint8Array(bytes)], 'photo.jpg', { type: 'image/jpeg' });
}

beforeEach(() => {
  // jsdom has no canvas decoder; the helper must fall back to the original.
  vi.stubGlobal('createImageBitmap', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('photoErrorZh', () => {
  it('has copy for every PHOTO_ERRORS key', () => {
    const messages = Object.keys(PHOTO_ERRORS).map((code) => photoErrorZh(code));
    for (const message of messages) {
      expect(message).not.toBe(photoErrorZh(undefined));
      expect(message.length).toBeGreaterThan(0);
    }
  });

  it('falls back to a generic message for unknown or missing codes', () => {
    expect(photoErrorZh(undefined)).toBe('照片上傳失敗，請再試一次');
    expect(photoErrorZh('nope')).toBe('照片上傳失敗，請再試一次');
  });
});

describe('preparePhotoUpload', () => {
  it('rejects a file whose MIME type is not allowed', async () => {
    const file = new File([new Uint8Array(3)], 'photo.gif', { type: 'image/gif' });
    await expect(preparePhotoUpload(file)).rejects.toMatchObject({
      name: 'PhotoUploadError',
      code: 'bad-image',
    });
  });

  it('falls back to the original bytes when the browser cannot decode', async () => {
    const file = jpegFile();
    await expect(preparePhotoUpload(file)).resolves.toEqual({
      blob: file,
      contentType: 'image/jpeg',
    });
  });

  it('rejects a file over PHOTO_MAX_BYTES', async () => {
    const file = jpegFile(PHOTO_MAX_BYTES + 1);
    await expect(preparePhotoUpload(file)).rejects.toBeInstanceOf(PhotoUploadError);
    await expect(preparePhotoUpload(file)).rejects.toMatchObject({ code: 'too-large' });
  });
});

describe('uploadPlacePhoto', () => {
  it('posts the raw body with its content type and returns the parsed photo', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(201, { photo: PHOTO })));
    vi.stubGlobal('fetch', fetchMock);
    const file = jpegFile();

    await expect(uploadPlacePhoto(PHOTO.placeId, file)).resolves.toEqual(PHOTO);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/api/places/${PHOTO.placeId}/photos`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('Content-Type')).toBe('image/jpeg');
    expect(init.body).toBe(file);
  });

  it.each([
    [403, 'not-allowed'],
    [429, 'daily-limit'],
    [507, 'storage-full'],
    [413, 'too-large'],
    [400, 'bad-image'],
  ])('maps HTTP %i to the %s code and its Chinese copy', async (status, code) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse(status, { error: code }))),
    );
    await expect(uploadPlacePhoto(PHOTO.placeId, jpegFile())).rejects.toMatchObject({
      name: 'PhotoUploadError',
      code,
      message: photoErrorZh(code),
    });
  });

  it('uses the generic copy when the error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 502,
          json: () => Promise.reject(new Error('not json')),
        }),
      ),
    );
    await expect(uploadPlacePhoto(PHOTO.placeId, jpegFile())).rejects.toMatchObject({
      code: undefined,
      message: '照片上傳失敗，請再試一次',
    });
  });
});
