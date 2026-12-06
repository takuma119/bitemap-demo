import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';

import { compareItemImages } from './parity-data';
import { PARITY_ME_POSITION, PARITY_NOW_MS } from './parity-data-constants';
import type { Rect } from './parity';

function serverParitySource(): string {
  return readFileSync(
    fileURLToPath(new URL('../../apps/server/src/seed/parity.ts', import.meta.url)),
    'utf8',
  );
}

describe('parity-data constants', () => {
  it('match the values exported by the server parity seed', () => {
    const source = serverParitySource();

    const nowMatch = /export const PARITY_NOW_MS = Date\.parse\('([^']+)'\)/.exec(source);
    expect(nowMatch?.[1], 'PARITY_NOW_MS must be exported as Date.parse(<literal>)').toBeDefined();
    expect(Date.parse(nowMatch?.[1] ?? '')).toBe(PARITY_NOW_MS);

    const meMatch = /me: \{ lat: ([\d.]+), lng: ([\d.]+) \}/.exec(source);
    expect(meMatch, 'PARITY_POSITIONS.me must be a plain lat/lng literal').not.toBeNull();
    expect({
      lat: Number(meMatch?.[1]),
      lng: Number(meMatch?.[2]),
    }).toEqual(PARITY_ME_POSITION);
  });
});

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

function repaint(png: PNG, rect: Rect, color: Rgba): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      setPixel(png, x, y, color);
    }
  }
}

const BLACK: Rgba = [0, 0, 0, 255];

describe('compareItemImages', () => {
  it('returns 0% for identical crops at different positions', () => {
    const app = makePng(20, 20);
    const v5 = makePng(20, 20);

    const result = compareItemImages('item', {
      app,
      appBox: { x: 0, y: 0, width: 10, height: 10 },
      v5,
      v5Box: { x: 5, y: 5, width: 10, height: 10 },
      dpr: 1,
    });

    expect(result.pct).toBe(0);
  });

  it('counts a changed block as its share of the compared pixels', () => {
    const app = makePng(20, 20);
    const v5 = makePng(20, 20);
    // Inside the app crop (which starts at 0,0) but not the v5 crop (5,5).
    repaint(app, { x: 0, y: 0, width: 5, height: 5 }, BLACK);

    const result = compareItemImages('item', {
      app,
      appBox: { x: 0, y: 0, width: 10, height: 10 },
      v5,
      v5Box: { x: 5, y: 5, width: 10, height: 10 },
      dpr: 1,
    });

    expect(result.pct).toBeCloseTo(25, 6);
  });

  it('throws on a size mismatch, naming the item and both sizes', () => {
    expect(() =>
      compareItemImages('tab-bar', {
        app: makePng(20, 20),
        appBox: { x: 0, y: 0, width: 10, height: 10 },
        v5: makePng(24, 20),
        v5Box: { x: 0, y: 0, width: 12, height: 10 },
        dpr: 1,
      }),
    ).toThrow(/tab-bar.*10\.00x10\.00.*12\.00x10\.00/);
  });
});
