import {
  PHOTO_CLIENT_MAX_DIMENSION_PX,
  PHOTO_ERRORS,
  PHOTO_MAX_INPUT_PIXELS,
  PHOTO_WEBP_QUALITY,
} from '@bitemap/shared';
import sharp from 'sharp';

import { PhotoError } from './errors';

export interface ProcessedPhoto {
  data: Buffer;
  width: number;
  height: number;
}

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);

export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  try {
    const meta = await sharp(input, {
      limitInputPixels: PHOTO_MAX_INPUT_PIXELS,
      failOn: 'error',
    }).metadata();

    if (meta.format === undefined || !ALLOWED_FORMATS.has(meta.format)) {
      throw new PhotoError(PHOTO_ERRORS['bad-image']);
    }

    const { data, info } = await sharp(input, {
      limitInputPixels: PHOTO_MAX_INPUT_PIXELS,
      failOn: 'error',
    })
      .rotate()
      .resize({
        width: PHOTO_CLIENT_MAX_DIMENSION_PX,
        height: PHOTO_CLIENT_MAX_DIMENSION_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: PHOTO_WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return {
      data,
      width: info.width,
      height: info.height,
    };
  } catch (err) {
    if (err instanceof PhotoError) {
      throw err;
    }
    throw new PhotoError(PHOTO_ERRORS['bad-image']);
  }
}
