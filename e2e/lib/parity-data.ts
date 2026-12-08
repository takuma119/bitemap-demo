/**
 * Helpers for specs that run against the `parity-data` app instance: the real
 * app on the `seed:parity` world, a frozen server clock and a dev session for
 * 小晴.
 */
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { compareImages, cropPng } from './parity';
import type { Rect } from './parity';
import { PARITY_ME_HANDLE, PARITY_ME_POSITION, PARITY_NOW_MS } from './parity-data-constants';
import { freezeSvgAnimations, openHarnessScreen, startHarnessServer } from './v5-harness';

export { PARITY_ME_HANDLE, PARITY_ME_POSITION, PARITY_NOW_MS };
export type { Rect };

/** Finish finite CSS animations and hold infinite ones at t=0. */
async function freezeAnimations(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const timing = animation.effect?.getTiming();
      const iterations = timing?.iterations ?? 1;
      if (Number.isFinite(iterations)) {
        try {
          animation.finish();
        } catch {
          /* an animation without a resolved current time cannot finish */
        }
      } else {
        animation.pause();
        animation.currentTime = 0;
      }
    }
  });
}

export interface OpenParityScreenOptions {
  /** App path, including any query params (`/map-place?id=…`). */
  path: string;
  theme: 'light' | 'dark';
  /** Sign in as 小晴 through the dev session route; defaults to true. */
  signedIn?: boolean;
}

/**
 * Open an app screen on the parity-data instance, deterministically: 小晴's
 * geolocation, the browser clock frozen at `PARITY_NOW_MS`, an optional dev
 * sign-in, `?parity=1&theme=…` merged into the path's query, fonts/images
 * decoded, creature SVGs frozen at the network layer (the clock cannot reach
 * animations inside an `<img>`), then document animations frozen.
 */
export async function openParityScreen(page: Page, opts: OpenParityScreenOptions): Promise<void> {
  const { path, theme, signedIn = true } = opts;
  const context = page.context();

  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({
    latitude: PARITY_ME_POSITION.lat,
    longitude: PARITY_ME_POSITION.lng,
    accuracy: 10,
  });

  // setFixedTime keeps Date.now pinned without stopping timers or rAF (a
  // paused clock would stall MapLibre's render loop on map screens).
  await page.clock.setFixedTime(new Date(PARITY_NOW_MS));

  if (signedIn) {
    const response = await context.request.post('/api/dev/session', {
      data: { handle: PARITY_ME_HANDLE },
    });
    if (!response.ok()) {
      throw new Error(
        `parity-data dev sign-in failed: ${response.status()} ${await response.text()}`,
      );
    }
  }

  await page.route('**/*.svg', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: freezeSvgAnimations(body) });
  });

  const url = new URL(path, 'http://parity.invalid');
  url.searchParams.set('parity', '1');
  url.searchParams.set('theme', theme);
  await page.goto(`${url.pathname}${url.search}`, { waitUntil: 'load' });

  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
    );
  });
  // A signed-in tab keeps its SSE stream open, so the network never reaches a
  // literal idle state; take the first quiet moment but never hang on it.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
  await freezeAnimations(page);
  await page.addStyleTag({
    content: '*, *::before, *::after { caret-color: transparent !important; }',
  });
  await page.waitForTimeout(120);
  await page.bringToFront();
}

/** One crop on both sides; positions may differ, sizes must agree within 1 px. */
export interface ItemCompareInput {
  app: PNG;
  appBox: Rect;
  v5: PNG;
  v5Box: Rect;
  /** Relative to the item box, in CSS px. */
  masks?: Rect[];
  /** pixelmatch threshold; 0.1 by default. */
  threshold?: number;
  /** Device-pixel ratio; 2 by default. */
  dpr?: number;
}

export interface ItemCompareResult {
  /** Percentage of compared pixels that differ, in [0, 100]. */
  pct: number;
  diff: PNG;
}

function sizeOf(box: Rect): string {
  return `${box.width.toFixed(2)}x${box.height.toFixed(2)}`;
}

/**
 * Crop both screenshots by each side's own box, then pixelmatch. The crop is
 * snapped to whole CSS pixels so both device crops have identical dimensions
 * even when the boxes sit at fractional offsets.
 */
export function compareItemImages(name: string, input: ItemCompareInput): ItemCompareResult {
  const dpr = input.dpr ?? 2;
  const widthDelta = Math.abs(input.appBox.width - input.v5Box.width);
  const heightDelta = Math.abs(input.appBox.height - input.v5Box.height);
  if (widthDelta > 1 || heightDelta > 1) {
    throw new Error(
      `parity item "${name}" size mismatch: app ${sizeOf(input.appBox)}, ` +
        `v5 ${sizeOf(input.v5Box)}`,
    );
  }

  const width = Math.max(1, Math.floor(Math.min(input.appBox.width, input.v5Box.width)));
  const height = Math.max(1, Math.floor(Math.min(input.appBox.height, input.v5Box.height)));
  // Round (not floor) the origins: two layout positions with different
  // fractional parts would otherwise rasterise their text one CSS px apart,
  // which reads as a large diff on dense rows.
  const appRect: Rect = {
    x: Math.round(input.appBox.x),
    y: Math.round(input.appBox.y),
    width,
    height,
  };
  const v5Rect: Rect = {
    x: Math.round(input.v5Box.x),
    y: Math.round(input.v5Box.y),
    width,
    height,
  };

  const app = cropPng(input.app, appRect, dpr);
  const v5 = cropPng(input.v5, v5Rect, dpr);
  const result = compareImages(app, v5, {
    dpr,
    masks: input.masks,
    threshold: input.threshold ?? 0.1,
  });
  return { pct: result.ratio * 100, diff: result.diff };
}

export interface ParityItem {
  /** Name used in failure messages and the returned percentages. */
  name: string;
  /** The element in the app page. */
  app: Locator;
  /** Selector for the same element inside the v5 harness screen. */
  v5: string;
  /** Masked areas relative to the item's own box, in CSS px. */
  masks?: Rect[];
  /**
   * Scroll both sides' element into view and capture per item. Needed for rows
   * inside scrollable lists (map-half), whose v5 element may sit below the
   * harness viewport's fold in a different scroll position than the app's.
   */
  scroll?: boolean;
  /**
   * CSS px cropped off the top of each side's box before comparing. List rows
   * carry a 1 px separator border on every row but the first, so a row can be
   * the first on one side and not the other; trimming the border keeps the
   * row's content aligned.
   */
  insetTop?: { app?: number; v5?: number };
  /**
   * pixelmatch colour-distance threshold (0.1 by default). Rows compared at
   * different subpixel positions need a little slack for glyph antialiasing.
   */
  threshold?: number;
  /** Per-item override for the largest tolerated diff percentage. */
  maxPct?: number;
}

export interface ItemParityOptions {
  /** Largest tolerated per-item diff percentage; 3 by default. */
  maxPct?: number;
}

/**
 * Compare one or more app elements against the same elements in a v5 harness
 * screen. Positions may differ; each side is cropped from one full-page
 * screenshot, and sizes must match within 1 px.
 *
 * Returns each item's diff percentage (and logs it, e.g. for reports).
 */
export async function expectItemParity(
  page: Page,
  screenId: string,
  theme: 'light' | 'dark',
  items: readonly ParityItem[],
  opts: ItemParityOptions = {},
): Promise<Record<string, number>> {
  const maxPct = opts.maxPct ?? 3;

  const appBoxes: Rect[] = [];
  for (const item of items) {
    const box = await item.app.boundingBox();
    if (box === null) throw new Error(`parity item "${item.name}" is not rendered in the app`);
    appBoxes.push(box);
  }
  const appPng = PNG.sync.read(await page.screenshot());

  const harness = await startHarnessServer();
  const harnessPage = await page.context().newPage();
  const results: Record<string, number> = {};
  try {
    await openHarnessScreen(harnessPage, harness.origin, screenId, theme);
    const v5Png = PNG.sync.read(await harnessPage.screenshot());

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const cachedAppBox = appBoxes[index];
      if (item === undefined || cachedAppBox === undefined) continue;
      const v5Locator = harnessPage.locator(item.v5).first();
      let appShot = appPng;
      let v5Shot = v5Png;
      let appBox: Rect;
      let v5Box: Rect;
      if (item.scroll === true) {
        // Centre the item in its scroll container: a bare nearest-scroll can
        // leave a row under the fixed tab bar, which the page screenshot shows.
        await item.app.evaluate((element) =>
          element.scrollIntoView({ block: 'center', inline: 'nearest' }),
        );
        const scrolledAppBox = await item.app.boundingBox();
        if (scrolledAppBox === null) {
          throw new Error(`parity item "${item.name}" is not rendered in the app`);
        }
        appBox = scrolledAppBox;
        appShot = PNG.sync.read(await page.screenshot());
        await v5Locator.evaluate((element) =>
          element.scrollIntoView({ block: 'center', inline: 'nearest' }),
        );
        const scrolledV5Box = await v5Locator.boundingBox();
        if (scrolledV5Box === null) {
          throw new Error(
            `parity item "${item.name}" is missing in the v5 ${screenId} screen (${item.v5})`,
          );
        }
        v5Box = scrolledV5Box;
        v5Shot = PNG.sync.read(await harnessPage.screenshot());
      } else {
        appBox = cachedAppBox;
        const fixedV5Box = await v5Locator.boundingBox();
        if (fixedV5Box === null) {
          throw new Error(
            `parity item "${item.name}" is missing in the v5 ${screenId} screen (${item.v5})`,
          );
        }
        v5Box = fixedV5Box;
      }
      const appInset = item.insetTop?.app ?? 0;
      const v5Inset = item.insetTop?.v5 ?? 0;
      const result = compareItemImages(item.name, {
        app: appShot,
        appBox: {
          ...appBox,
          y: appBox.y + appInset,
          height: appBox.height - appInset,
        },
        v5: v5Shot,
        v5Box: { ...v5Box, y: v5Box.y + v5Inset, height: v5Box.height - v5Inset },
        masks: item.masks,
        threshold: item.threshold,
      });
      results[item.name] = result.pct;
      console.log(`PARITY-ITEM ${screenId} ${theme} ${item.name}: ${result.pct.toFixed(2)}%`);
      const limit = item.maxPct ?? maxPct;
      expect(
        result.pct,
        `parity item "${item.name}" (${screenId} ${theme}): ` +
          `${result.pct.toFixed(2)}% differs, max ${limit}%`,
      ).toBeLessThanOrEqual(limit);
    }
  } finally {
    await harnessPage.close();
    await harness.close();
  }

  return results;
}
