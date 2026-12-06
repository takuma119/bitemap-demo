import { expect, test } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

/**
 * Each config names its health endpoint: the dev config serves the SPA from
 * Vite with the API behind the proxy, the prod config serves both on one
 * origin.
 */
function healthUrl(): string {
  const metadata: unknown = test.info().config.metadata;
  const healthURL =
    typeof metadata === 'object' && metadata !== null && 'healthURL' in metadata
      ? metadata.healthURL
      : undefined;
  if (typeof healthURL !== 'string') {
    throw new Error('the Playwright config is missing metadata.healthURL');
  }
  return healthURL;
}

test('the web app boots without console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  await mockMapTiles(page);
  await page.goto('/');
  await expect(page).toHaveTitle('BiteMap');
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('the server answers its health check', async ({ request }) => {
  const response = await request.get(healthUrl());

  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
