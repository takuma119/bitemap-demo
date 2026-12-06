/**
 * Smoke tests for the parity-data harness itself: the dev handle sign-in, the
 * frozen server clock and the per-item parity helper. Other UI workers write
 * their own `*.parity-data.spec.ts` files on top of `lib/parity-data.ts`.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { PARITY_ME_POSITION, expectItemParity, openParityScreen } from '../lib/parity-data';

interface TrpcBody<T> {
  result?: { data?: T };
}

async function trpcQuery<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcBody<T>;
  if (body.result?.data === undefined) throw new Error(`${path} returned no result data`);
  return body.result.data;
}

test('signs in as 小晴 through the dev handle route', async ({ page }) => {
  await openParityScreen(page, { path: '/me', theme: 'light' });

  const me = await trpcQuery<{ displayName: string; level: number }>(page, 'me.get');
  expect(me.displayName).toBe('小晴');
  expect(me.level).toBe(12);
});

test('the server clock is frozen at the parity instant', async ({ page }) => {
  await openParityScreen(page, { path: '/me', theme: 'light' });

  const nearby = await trpcQuery<{
    items: { name: string; open: boolean | null; closesAt: string | null }[];
  }>(page, 'places.nearby', {
    lat: PARITY_ME_POSITION.lat,
    lng: PARITY_ME_POSITION.lng,
    radiusM: 1000,
  });

  const egg = nearby.items.find((item) => item.name === '早安蛋餅屋');
  expect(egg, '早安蛋餅屋 must be near 小晴').toBeDefined();
  expect(egg?.open).toBe(true);
  expect(egg?.closesAt).toBe('13:30');
});

test('the /me tab bar matches v5 me within 1%', async ({ page }) => {
  await openParityScreen(page, { path: '/me', theme: 'light' });

  const tabBar = page.locator('.ph-tabs').first();
  await expect(tabBar).toBeVisible();

  const results = await expectItemParity(
    page,
    'me',
    'light',
    [{ name: 'tab-bar', app: tabBar, v5: 'nav.ph-tabs' }],
    { maxPct: 1 },
  );

  expect(results['tab-bar']).toBeLessThanOrEqual(1);
});
