/**
 * WP5.8: client-side photo preparation and the raw-body upload (§21.5).
 * Photos are downscaled on the device before they leave it; the server still
 * re-encodes to WebP and strips metadata, so this is only a courtesy for large
 * camera files.
 */
import {
  PHOTO_CLIENT_MAX_DIMENSION_PX,
  PHOTO_CONTENT_TYPES,
  PHOTO_ERRORS,
  PHOTO_MAX_BYTES,
  photoUploadResponse,
} from '@bitemap/shared';
import type { PhotoContentType, PhotoErrorCode, PlacePhoto } from '@bitemap/shared';

/** Canvas WebP quality; `PHOTO_WEBP_QUALITY` is the server's 0–100 scale. */
const CLIENT_WEBP_QUALITY = 0.82;

const PHOTO_ERROR_ZH: Record<PhotoErrorCode, string> = {
  'not-allowed': '你現在不能新增照片',
  'daily-limit': '今天上傳的照片太多了，明天再來',
  'total-limit': '照片數量已滿',
  'storage-full': '儲存空間已滿，請稍後再試',
  'bad-image': '這張照片無法使用',
  'too-large': '照片太大了，請換一張',
  'not-found': '找不到這張照片',
};

const DEFAULT_ERROR_ZH = '照片上傳失敗，請再試一次';

/** Traditional Chinese copy for a `PHOTO_ERRORS` code (or a generic failure). */
export function photoErrorZh(code: string | undefined): string {
  if (code !== undefined && Object.prototype.hasOwnProperty.call(PHOTO_ERROR_ZH, code)) {
    return PHOTO_ERROR_ZH[code as PhotoErrorCode];
  }
  return DEFAULT_ERROR_ZH;
}

/** An upload failure carrying the server's `PHOTO_ERRORS` code, when known. */
export class PhotoUploadError extends Error {
  readonly code: PhotoErrorCode | undefined;

  constructor(code: string | undefined) {
    super(photoErrorZh(code));
    this.name = 'PhotoUploadError';
    this.code =
      code !== undefined && Object.prototype.hasOwnProperty.call(PHOTO_ERROR_ZH, code)
        ? (code as PhotoErrorCode)
        : undefined;
  }
}

function isPhotoContentType(value: string): value is PhotoContentType {
  return (PHOTO_CONTENT_TYPES as readonly string[]).includes(value);
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, CLIENT_WEBP_QUALITY);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Downscales to `PHOTO_CLIENT_MAX_DIMENSION_PX` and re-encodes to WebP. Any
 * decode/encode failure returns `null`, and the caller uses the original file.
 */
async function resize(
  file: File,
): Promise<{ blob: Blob; contentType: PhotoContentType } | null> {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const bitmap = await createImageBitmap(file);
    const width = bitmap.width;
    const height = bitmap.height;
    if (width <= 0 || height <= 0) return null;
    const scale = Math.min(1, PHOTO_CLIENT_MAX_DIMENSION_PX / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    if (typeof bitmap.close === 'function') bitmap.close();
    const blob = await toBlob(canvas, 'image/webp');
    if (blob === null || blob.type !== 'image/webp') return null;
    return { blob, contentType: 'image/webp' };
  } catch {
    return null;
  }
}

/**
 * Validates the file's MIME type, shrinks it when the browser can decode it,
 * and enforces `PHOTO_MAX_BYTES` on whatever will actually be sent.
 */
export async function preparePhotoUpload(
  file: File,
): Promise<{ blob: Blob; contentType: PhotoContentType }> {
  if (!isPhotoContentType(file.type)) {
    throw new PhotoUploadError(PHOTO_ERRORS['bad-image']);
  }
  const resized = await resize(file);
  const blob = resized?.blob ?? file;
  const contentType = resized?.contentType ?? file.type;
  if (blob.size > PHOTO_MAX_BYTES) {
    throw new PhotoUploadError(PHOTO_ERRORS['too-large']);
  }
  return { blob, contentType };
}

/** Uploads one photo as a raw body to `POST /api/places/:id/photos`. */
export async function uploadPlacePhoto(placeId: string, file: File): Promise<PlacePhoto> {
  const { blob, contentType } = await preparePhotoUpload(file);
  const response = await fetch(`/api/places/${encodeURIComponent(placeId)}/photos`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!response.ok) {
    let code: string | undefined;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === 'string') code = body.error;
    } catch {
      // A non-JSON error body (proxy, 5xx) falls back to the generic copy.
    }
    throw new PhotoUploadError(code);
  }
  const parsed = photoUploadResponse.parse(await response.json());
  return parsed.photo;
}
