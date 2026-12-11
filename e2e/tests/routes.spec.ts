import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';
import { onboardUser } from '../lib/meals';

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
function screenIds(): string[] {
  return [...screensSource().matchAll(/^\s*screen\('([^']+)'/gm)]
    .map((match) => match[1])
    .filter((id): id is string => id !== undefined);
}

function registeredPaths(): string[] {
  return screenIds().map((id) => (id === 'map-home' ? '/' : `/${id}`));
}

/** The app-only routes (`EXTRA_SCREENS`), which have explicit paths. */
function extraPaths(): string[] {
  return [...screensSource().matchAll(/^\s*extra\('[^']+',\s*'[^']*',[^,]+,\s*'([^']+)'\)/gm)]
    .map((match) => match[1])
    .filter((path): path is string => path !== undefined);
}

const THEMES = ['light', 'dark'] as const;

/** Computed once at module load so each route gets its own test. */
const ALL_PATHS = [...registeredPaths(), ...extraPaths(), '/__gallery', '/__gallery/colours'];

test('screens.ts lists the expected screens', () => {
  expect(screenIds().length, 'screens.ts must list the 45 v5 screens').toBe(45);
  expect(extraPaths().length, 'screens.ts must list the 5 app-only screens').toBe(5);
});

for (const path of ALL_PATHS) {
  test(`route ${path} loads without console errors in light and dark`, async ({ page }) => {
    await mockMapTiles(page);
    const errors: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`[${page.url()}] ${message.text()}`);
    });
    page.on('pageerror', (error) => {
      errors.push(`[${page.url()}] ${error.message}`);
    });

    for (const theme of THEMES) {
      const separator = path.includes('?') ? '&' : '?';
      await page.goto(`${path}${separator}theme=${theme}`, { waitUntil: 'load' });
      await expect(
        page.locator('.bm-app'),
        `route ${path} (${theme}) did not mount; errors: ${errors.join(' | ')}`,
      ).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
        );
      });
      // Let late errors (failed image decodes, effects) surface before moving on.
      await page.waitForTimeout(80);
    }

    expect(errors).toEqual([]);
  });
}

test('an overlay draws its base screen and scrim', async ({ page }) => {
  await onboardUser(page, '地圖覆蓋測試');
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
  await onboardUser(page, '地圖提示測試');
  await page.goto('/wave?theme=light');

  await expect(page.locator('.scrim')).toBeVisible();
  await page.locator('.scrim').click();
  await expect(page.locator('.ph-view[data-screen="wave"]')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/wave');
});
