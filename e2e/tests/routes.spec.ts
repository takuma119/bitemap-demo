import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

function screensSource(): string {
  return readFileSync(
    fileURLToPath(new URL('../../apps/web/src/app/screens.ts', import.meta.url)),
    'utf8',
  );
}

/**
 * Every route registered in `apps/web/src/app/screens.ts`, read from the
 * registry itself so a new screen is covered without editing this list.
 */
function registeredPaths(): string[] {
  const source = screensSource();
  const ids = [...source.matchAll(/^\s*screen\('([^']+)'/gm)]
    .map((match) => match[1])
    .filter((id): id is string => id !== undefined);
  expect(ids.length, 'screens.ts must list the 45 v5 screens').toBe(45);
  return ids.map((id) => (id === 'map-home' ? '/' : `/${id}`));
}

/** The app-only routes (`EXTRA_SCREENS`), which have explicit paths. */
function extraPaths(): string[] {
  const paths = [
    ...screensSource().matchAll(/^\s*extra\('[^']+',\s*'[^']*',[^,]+,\s*'([^']+)'\)/gm),
  ]
    .map((match) => match[1])
    .filter((path): path is string => path !== undefined);
  expect(paths.length, 'screens.ts must list the 4 app-only screens').toBe(4);
  return paths;
}

const THEMES = ['light', 'dark'] as const;

test('every route and gallery page loads without console errors', async ({ page, context }) => {
  test.setTimeout(300_000);
  await mockMapTiles(page);
  const paths = [...registeredPaths(), ...extraPaths(), '/__gallery', '/__gallery/colours'];
  const errors: string[] = [];

  // A fresh renderer every few loads: 90+ full dev-server reloads on one page
  // exhaust Chromium's resources (ERR_INSUFFICIENT_RESOURCES) before the run
  // ends, which is a harness limit rather than an app error.
  let current = page;
  let navigations = 0;
  const listen = (target: Page): void => {
    target.on('console', (message) => {
      if (message.type() === 'error') errors.push(`[${target.url()}] ${message.text()}`);
    });
    target.on('pageerror', (error) => {
      errors.push(`[${target.url()}] ${error.message}`);
    });
  };
  listen(current);

  for (const theme of THEMES) {
    for (const path of paths) {
      if (navigations > 0 && navigations % 8 === 0) {
        await current.close();
        current = await context.newPage();
        await mockMapTiles(current);
        listen(current);
      }
      navigations += 1;
      const separator = path.includes('?') ? '&' : '?';
      await current.goto(`${path}${separator}theme=${theme}`, { waitUntil: 'load' });
      await expect(
        current.locator('.bm-app'),
        `route ${path} (${theme}) did not mount; errors: ${errors.join(' | ')}`,
      ).toBeVisible();
      await current.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
        );
      });
      // Let late errors (failed image decodes, effects) surface before moving on.
      await current.waitForTimeout(80);
    }
  }

  expect(errors).toEqual([]);
});

test('an overlay draws its base screen and scrim', async ({ page }) => {
  await page.goto('/ghost-card?theme=light');

  const base = page.locator('.ph-base[inert]');
  await expect(base).toBeVisible();
  await expect(base.locator('.bm-map-ui')).toBeVisible();
  await expect(base.locator('.ph-tabs button')).toHaveCount(4);
  await expect(page.locator('.scrim')).toBeVisible();

  // ghost-card is a scrimBack overlay: the scrim navigates back to its base.
  await page.locator('.scrim').click();
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});

test('the scrim of a non-scrimBack overlay does nothing', async ({ page }) => {
  await page.goto('/wave?theme=light');

  await expect(page.locator('.scrim')).toBeVisible();
  await page.locator('.scrim').click();
  await expect(page.locator('.ph-view[data-screen="wave"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/wave');
});
