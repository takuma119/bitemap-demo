import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';

import { compareImages, cropPng } from './parity';
import type { Rect } from './parity';

type Rgba = [number, number, number, number];

function makePng(width: number, height: number, color: Rgba = [255, 255, 255, 255]): PNG {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      setPixel(png, x, y, color);
    }
  }
  return png;
}

function setPixel(png: PNG, x: number, y: number, color: Rgba): void {
  const index = (y * png.width + x) * 4;
  png.data[index] = color[0];
  png.data[index + 1] = color[1];
  png.data[index + 2] = color[2];
  png.data[index + 3] = color[3];
}

function getPixel(png: PNG, x: number, y: number): Rgba {
  const index = (y * png.width + x) * 4;
  const data = png.data;
  return [data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0, data[index + 3] ?? 0];
}

function repaint(png: PNG, rect: Rect, color: Rgba): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      setPixel(png, x, y, color);
    }
  }
}

const BLACK: Rgba = [0, 0, 0, 255];

describe('compareImages', () => {
  it('returns a zero ratio for identical images', () => {
    const a = makePng(10, 10);
    const b = makePng(10, 10);

    const result = compareImages(a, b, { dpr: 1 });

    expect(result.ratio).toBe(0);
    expect(result.diffPixels).toBe(0);
    expect(result.comparedPixels).toBe(100);
  });

  it('counts a 3x3 repaint exactly at dpr 1', () => {
    const expected = makePng(10, 10);
    const actual = makePng(10, 10);
    repaint(actual, { x: 2, y: 3, width: 3, height: 3 }, BLACK);

    const result = compareImages(expected, actual, { dpr: 1 });

    expect(result.diffPixels).toBe(9);
    expect(result.ratio).toBeCloseTo(9 / 100, 12);
    expect(result.comparedPixels).toBe(100);
  });

  it('removes masked pixels from both counts', () => {
    const expected = makePng(10, 10);
    const actual = makePng(10, 10);
    const block = { x: 2, y: 3, width: 3, height: 3 };
    repaint(actual, block, BLACK);

    const result = compareImages(expected, actual, { dpr: 1, masks: [block] });

    expect(result.diffPixels).toBe(0);
    expect(result.ratio).toBe(0);
    expect(result.comparedPixels).toBe(100 - 9);
  });

  it('scales a 1x1 CSS mask to 2x2 device pixels at dpr 2', () => {
    const expected = makePng(10, 10);
    const actual = makePng(10, 10);
    repaint(actual, { x: 4, y: 4, width: 2, height: 2 }, BLACK);

    const unmasked = compareImages(expected, actual, { dpr: 2 });
    const masked = compareImages(expected, actual, {
      dpr: 2,
      masks: [{ x: 2, y: 2, width: 1, height: 1 }],
    });

    expect(unmasked.diffPixels).toBe(4);
    expect(masked.diffPixels).toBe(0);
    expect(masked.comparedPixels).toBe(100 - 4);
  });

  it('ignores changes below the threshold but counts black-on-white', () => {
    const expected = makePng(10, 10, [255, 255, 255, 255]);

    const faint = makePng(10, 10, [255, 255, 255, 255]);
    setPixel(faint, 4, 4, [250, 250, 250, 255]);
    const faintResult = compareImages(expected, faint, { dpr: 1, threshold: 0.1 });
    expect(faintResult.diffPixels).toBe(0);

    const stark = makePng(10, 10, [255, 255, 255, 255]);
    setPixel(stark, 4, 4, BLACK);
    const starkResult = compareImages(expected, stark, { dpr: 1, threshold: 0.1 });
    expect(starkResult.diffPixels).toBe(1);
    expect(starkResult.ratio).toBeCloseTo(1 / 100, 12);
  });

  it('throws on a size mismatch and names both sizes', () => {
    const expected = makePng(10, 10);
    const actual = makePng(10, 9);

    expect(() => compareImages(expected, actual, { dpr: 1 })).toThrow(/10x10.*10x9/);
  });
});

describe('cropPng', () => {
  it('returns the requested size and copies the source pixels at the offset', () => {
    const source = new PNG({ width: 20, height: 20 });
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 20; x += 1) {
        setPixel(source, x, y, [(x * 11) % 256, (y * 13) % 256, (x + y) % 256, 255]);
      }
    }
    const rect = { x: 3, y: 4, width: 5, height: 6 };

    const cropped = cropPng(source, rect, 1);

    expect(cropped.width).toBe(5);
    expect(cropped.height).toBe(6);
    for (let y = 0; y < 6; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        expect(getPixel(cropped, x, y)).toEqual(getPixel(source, rect.x + x, rect.y + y));
      }
    }
  });

  it('crops to a clip and applies masks relative to it', () => {
    const clip = { x: 5, y: 5, width: 10, height: 10 };
    const expectedFull = makePng(20, 20);
    const actualFull = makePng(20, 20);
    // A 1px change at (8, 9), which is inside the clip at (3, 4).
    repaint(actualFull, { x: 8, y: 9, width: 1, height: 1 }, BLACK);

    const expected = cropPng(expectedFull, clip, 1);
    const actual = cropPng(actualFull, clip, 1);

    const unmasked = compareImages(expected, actual, { dpr: 1 });
    expect(unmasked.diffPixels).toBe(1);

    const masked = compareImages(expected, actual, {
      dpr: 1,
      // Relative to the clip: device (8..10, 9..11) of the source.
      masks: [{ x: 3, y: 4, width: 2, height: 1 }],
    });
    expect(masked.diffPixels).toBe(0);
    expect(masked.comparedPixels).toBe(100 - 2);
  });
});
