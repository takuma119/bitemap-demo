import { PHOTO_CLIENT_MAX_DIMENSION_PX, PHOTO_ERRORS } from '@bitemap/shared';
import exifReader from 'exif-reader';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { PhotoError } from './errors';
import {
  gpsJpeg,
  iccPng,
  inspectStrippedWebp,
  orientedJpeg,
  randomBytesBuf,
  smallGif,
  smallJpeg,
  smallWebp,
} from './photos-rig.fixture';
import { processPhoto } from './process';

describe('processPhoto', () => {
  it('fixture sanity: input GPS JPEG carries readable EXIF GPS latitude/longitude', async () => {
    const input = await gpsJpeg();
    const meta = await sharp(input).metadata();
    expect(meta.exif).toBeDefined();
    const parsed = exifReader(meta.exif!);
    expect(parsed.GPSInfo?.GPSLatitude).toBeDefined();
    expect(parsed.GPSInfo?.GPSLongitude).toBeDefined();
    expect(parsed.Image?.Make).toBe('BiteCam');
  });

  it('strips EXIF GPS, XMP, IPTC, ICC and outputs WebP resized to max long edge 1600', async () => {
    const input = await gpsJpeg();
    const out = await processPhoto(input);

    expect(out.width).toBe(PHOTO_CLIENT_MAX_DIMENSION_PX);
    expect(out.height).toBe(1200);

    const inspected = await inspectStrippedWebp(out.data);
    expect(inspected).toEqual({
      isWebp: true,
      hasExif: false,
      hasXmp: false,
      hasIptc: false,
      hasIcc: false,
      hasExifAscii: false,
      hasGpsAscii: false,
      width: PHOTO_CLIENT_MAX_DIMENSION_PX,
      height: 1200,
    });
  });

  it('does not enlarge images smaller than the max dimension', async () => {
    const input = await smallJpeg();
    const out = await processPhoto(input);
    expect(out.width).toBe(800);
    expect(out.height).toBe(600);
    const inspected = await inspectStrippedWebp(out.data);
    expect(inspected.isWebp).toBe(true);
    expect(inspected.width).toBe(800);
    expect(inspected.height).toBe(600);
  });

  it('auto-orients EXIF Orientation 6 (300x200 -> 200x300) before stripping metadata', async () => {
    const input = await orientedJpeg();
    const out = await processPhoto(input);
    expect(out.width).toBe(200);
    expect(out.height).toBe(300);
    const inspected = await inspectStrippedWebp(out.data);
    expect(inspected.isWebp).toBe(true);
    expect(inspected.hasExif).toBe(false);
    expect(inspected.width).toBe(200);
    expect(inspected.height).toBe(300);
  });

  it('accepts PNG (stripping ICC profile) and WebP inputs, outputting WebP', async () => {
    const pngOut = await processPhoto(await iccPng());
    const pngInfo = await inspectStrippedWebp(pngOut.data);
    expect(pngInfo.isWebp).toBe(true);
    expect(pngInfo.hasIcc).toBe(false);
    expect(pngOut.width).toBe(200);
    expect(pngOut.height).toBe(150);

    const webpOut = await processPhoto(await smallWebp());
    const webpInfo = await inspectStrippedWebp(webpOut.data);
    expect(webpInfo.isWebp).toBe(true);
    expect(webpOut.width).toBe(200);
    expect(webpOut.height).toBe(150);
  });

  it('rejects GIF and random bytes with bad-image', async () => {
    await expect(processPhoto(await smallGif())).rejects.toMatchObject({
      name: PhotoError.name,
      code: PHOTO_ERRORS['bad-image'],
    });
    await expect(processPhoto(randomBytesBuf())).rejects.toMatchObject({
      name: PhotoError.name,
      code: PHOTO_ERRORS['bad-image'],
    });
  });
});
