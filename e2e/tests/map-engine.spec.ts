import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { onboardUser } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');
const NIGHT = new Date('2026-12-07T23:30:00+08:00');
const TAIPEI = { latitude: 25.033, longitude: 121.5654 };

interface MapWindow {
  __bmMapFirstRenderMs?: number;
  __bmMapCreateCount?: number;
}

function collectErrors(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  return { consoleErrors, pageErrors };
}

function mapWindow(page: Page) {
  return page.evaluate(() => {
    const value = window as unknown as MapWindow;
    return {
      firstRenderMs: value.__bmMapFirstRenderMs ?? Number.POSITIVE_INFINITY,
      createCount: value.__bmMapCreateCount ?? 0,
    };
  });
}

/** The auth gate sends unsigned visitors to /onboard-phone, so sign in first. */
async function signIn(page: Page): Promise<void> {
  await onboardUser(page, 'Map Tester');
}

async function showAllLabels(page: Page): Promise<void> {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'bm.mapFilters',
      JSON.stringify({ openNow: false, cuisines: [], quick: null }),
    );
  });
}

test('renders in under 3 s, declutters labels and keeps one WebGL canvas', async ({ page }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await showAllLabels(page);
  await page.clock.setFixedTime(NOON);
  await signIn(page);

  await page.goto('/');
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });

  const timing = await mapWindow(page);
  console.log(`map first render: ${timing.firstRenderMs.toFixed(0)} ms`);
  expect(timing.firstRenderMs).toBeLessThan(3000);

  await expect(page.locator('.lbl').first()).toBeVisible({ timeout: 15_000 });
  expect(await page.locator('canvas').count()).toBe(1);

  await page.getByRole('button', { name: '附近店家' }).click();
  await expect(page.locator('.ph-view[data-screen="map-half"]')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(1);

  await page.getByRole('button', { name: '收合' }).click();
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();
  expect(await page.locator('canvas').count()).toBe(1);
  expect((await mapWindow(page)).createCount).toBe(1);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('23:30 Taipei turns on the night map and puts the creature to sleep', async ({ page }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await page.clock.setFixedTime(NIGHT);
  await signIn(page);

  await page.goto('/');
  await expect(page.locator('[data-map-mode="night"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByText('Zz')).toBeVisible();
  await expect(page.getByText('23:30 · 宵夜')).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('a Taipei fix switches map-home to the away view', async ({ page, context }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(TAIPEI);
  await page.clock.setFixedTime(NOON);
  await signIn(page);

  await page.goto('/');
  await expect(page.locator('[data-map-mode="away"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('你不在附近・先逛逛中原')).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('the cuisine filter restricts which labels the map renders', async ({ page }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'bm.mapFilters',
      JSON.stringify({ openNow: false, cuisines: ['ramen'], quick: null }),
    );
  });
  await page.clock.setFixedTime(NOON);
  await signIn(page);

  await page.goto('/');
  await expect(page.locator('.lbl').first()).toBeVisible({ timeout: 15_000 });

  // The ramen set comes from the same server filter the map uses, so the test
  // does not hard-code mock place names.
  const response = await page.request.get(
    `/api/trpc/places.forMap?input=${encodeURIComponent(
      JSON.stringify({ limit: 200, filters: { cuisines: ['ramen'] } }),
    )}`,
  );
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    result?: { data?: { items?: { name: string }[] } };
  };
  const ramenNames = new Set((body.result?.data?.items ?? []).map((item) => item.name));
  expect(ramenNames.size).toBeGreaterThan(0);

  const labelNames = await page
    .locator('.lbl')
    .evaluateAll((labels) => labels.map((label) => label.textContent?.trim() ?? ''));
  expect(labelNames.length).toBeGreaterThan(0);
  expect(labelNames.every((name) => ramenNames.has(name))).toBe(true);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('tapping a label opens /map-place with that label selected', async ({ page }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await showAllLabels(page);
  await page.clock.setFixedTime(NOON);
  await signIn(page);

  await page.goto('/');
  const label = page.locator('.lbl').first();
  await expect(label).toBeVisible({ timeout: 15_000 });
  // Let the initial 650 ms camera ease settle; its moveend re-creates markers.
  await page.waitForTimeout(900);
  await label.click();

  await expect(page).toHaveURL(/\/map-place\?id=/);
  const id = new URL(page.url()).searchParams.get('id');
  expect(id).toBeTruthy();
  await expect(page.locator(`.lbl.sel[data-place-id="${id ?? ''}"]`)).toBeVisible({
    timeout: 10_000,
  });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('without WebGL the map degrades to a place list', async ({ page }) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await mockMapTiles(page);
  await page.addInitScript(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')
      ?.value as (...params: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...args: unknown[]
    ) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return original.call(this, type, ...args);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.clock.setFixedTime(NOON);
  await signIn(page);

  await page.goto('/');
  await expect(page.getByTestId('map-webgl-fallback')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.bm-fallback-item').first()).toBeVisible({ timeout: 15_000 });
  expect(await page.locator('canvas').count()).toBe(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
