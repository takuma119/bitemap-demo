import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

/** A rectangle in CSS pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompareOptions {
  /** Areas excluded from both the diff and the compared-pixel count, in CSS px. */
  masks?: Rect[];
  /** pixelmatch threshold; 0.1 by default. */
  threshold?: number;
  /** Device-pixel ratio used to scale rects; 2 by default. */
  dpr?: number;
}

export interface CompareResult {
  /** diffPixels / comparedPixels, 0 when every pixel is masked. */
  ratio: number;
  diffPixels: number;
  comparedPixels: number;
  diff: PNG;
}

const DEFAULT_DPR = 2;
const DEFAULT_THRESHOLD = 0.1;

interface DeviceRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Scale a CSS-px rect to device pixels, rounded outward, clamped to the image. */
function toDeviceRect(rect: Rect, dpr: number, width: number, height: number): DeviceRect {
  return {
    x0: Math.max(0, Math.floor(rect.x * dpr)),
    y0: Math.max(0, Math.floor(rect.y * dpr)),
    x1: Math.min(width, Math.ceil((rect.x + rect.width) * dpr)),
    y1: Math.min(height, Math.ceil((rect.y + rect.height) * dpr)),
  };
}

function maskFor(
  masks: Rect[] | undefined,
  dpr: number,
  width: number,
  height: number,
): { ignore: Uint8Array | undefined; count: number } {
  if (!masks || masks.length === 0) return { ignore: undefined, count: 0 };
  const ignore = new Uint8Array(width * height);
  let count = 0;
  for (const mask of masks) {
    const { x0, y0, x1, y1 } = toDeviceRect(mask, dpr, width, height);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const index = y * width + x;
        if (ignore[index] === 0) {
          ignore[index] = 1;
          count += 1;
        }
      }
    }
  }
  return { ignore, count };
}

/**
 * Compare two decoded PNGs.
 *
 * pixelmatch is run with `includeAA: true`: every differing pixel counts,
 * including anti-aliased edges. That keeps the number exact for synthetic
 * tests and makes parity strict; the caller's `max` ratio absorbs the tiny
 * sub-pixel noise that strictness could otherwise make flaky.
 *
 * Masked pixels are removed with pixelmatch's `ignoreMask`, so they appear in
 * neither `diffPixels` nor `comparedPixels`.
 */
export function compareImages(
  expected: PNG,
  actual: PNG,
  opts: CompareOptions = {},
): CompareResult {
  if (expected.width !== actual.width || expected.height !== actual.height) {
    throw new Error(
      `image size mismatch: expected ${expected.width}x${expected.height}, ` +
        `actual ${actual.width}x${actual.height}`,
    );
  }

  const { width, height } = expected;
  const dpr = opts.dpr ?? DEFAULT_DPR;
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const { ignore, count } = maskFor(opts.masks, dpr, width, height);
  const diff = new PNG({ width, height });

  const diffPixels = pixelmatch(expected.data, actual.data, diff.data, width, height, {
    threshold,
    includeAA: true,
    ignoreMask: ignore,
  });
  const comparedPixels = width * height - count;
  const ratio = comparedPixels === 0 ? 0 : diffPixels / comparedPixels;

  return { ratio, diffPixels, comparedPixels, diff };
}

/** Crop a decoded PNG to a CSS-px rect, rounded outward and clamped. */
export function cropPng(png: PNG, rect: Rect, dpr = DEFAULT_DPR): PNG {
  const { x0, y0, x1, y1 } = toDeviceRect(rect, dpr, png.width, png.height);
  const width = x1 - x0;
  const height = y1 - y0;
  if (width <= 0 || height <= 0) {
    throw new Error(
      `crop rectangle ${rect.x},${rect.y} ${rect.width}x${rect.height} ` +
        `does not intersect a ${png.width}x${png.height} image`,
    );
  }
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, x0, y0, width, height, 0, 0);
  return out;
}

const SHOTS_DIR = fileURLToPath(new URL('../../design/v5-shots/', import.meta.url));

export interface ParityOptions {
  /** Areas excluded from the comparison, relative to `clip` when given. */
  masks?: Rect[];
  /** Largest tolerated diff ratio; 0.03 by default. */
  max?: number;
  /** Crop the reference (and therefore the masks' frame) to this CSS-px rect. */
  clip?: Rect;
  /** Screenshot this element instead of the whole page. */
  target?: Locator;
}

/**
 * Compare a live screenshot with a v5 reference shot.
 * Attaches expected/actual/diff to the Playwright report and throws when the
 * diff ratio exceeds `max`.
 *
 * `clip` crops the reference to a CSS-px rect. When no `target` is given the
 * live page is captured with the same rect (`page.screenshot({ clip })`), so
 * one region of the page is compared against the same region of the reference.
 * With `target`, that locator's screenshot is compared against the cropped
 * reference, as before.
 */
export async function expectParity(
  page: Page,
  id: string,
  theme: 'light' | 'dark',
  opts: ParityOptions = {},
): Promise<number> {
  const max = opts.max ?? 0.03;
  const referencePath = `${SHOTS_DIR}${id}.${theme}.png`;

  const reference = PNG.sync.read(await readFile(referencePath));
  const expected = opts.clip ? cropPng(reference, opts.clip, 2) : reference;

  const actualBuffer = opts.target
    ? await opts.target.screenshot()
    : await page.screenshot(opts.clip ? { clip: opts.clip } : undefined);
  const actual = PNG.sync.read(actualBuffer);

  const result = compareImages(expected, actual, { masks: opts.masks, dpr: 2 });

  const info = test.info();
  await info.attach(`expected-${id}.${theme}.png`, {
    body: PNG.sync.write(expected),
    contentType: 'image/png',
  });
  await info.attach(`actual-${id}.${theme}.png`, {
    body: actualBuffer,
    contentType: 'image/png',
  });
  await info.attach(`diff-${id}.${theme}.png`, {
    body: PNG.sync.write(result.diff),
    contentType: 'image/png',
  });

  expect(
    result.ratio,
    `parity ${id} (${theme}): ${(result.ratio * 100).toFixed(2)}% differs, ` +
      `max ${(max * 100).toFixed(2)}%`,
  ).toBeLessThanOrEqual(max);

  return result.ratio;
}
