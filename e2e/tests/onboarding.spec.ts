import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const CYCLE_GATE = { latitude: 24.9572279, longitude: 121.2404276 };

interface TrpcData<T> {
  result: { data: T };
}

interface MeData {
  userId: string;
  town: { slug: string; name: string } | null;
  tasteTags: string[];
  onboardingDone: boolean;
}

async function me(page: Page): Promise<MeData> {
  const response = await page.evaluate(async () => {
    const result = await fetch('/api/trpc/me.get');
    return { status: result.status, body: (await result.json()) as unknown };
  });
  expect(response.status).toBe(200);
  return (response.body as TrpcData<MeData>).result.data;
}

/** Collect console/page errors for the zero-error assertion every test makes. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** Phone → dev OTP → creature. Leaves the page on the creature step. */
async function signUpToCreature(page: Page, phone: string): Promise<void> {
  await mockMapTiles(page);
  await page.goto('/onboard-phone');
  await page.locator('#ob-ph').fill(phone);
  await page.getByRole('button', { name: '傳送驗證碼' }).click();
  await page.waitForURL('**/onboard-code');

  await page.getByRole('button', { name: '自動填入' }).click();
  await page.waitForURL('**/onboard-creature', { timeout: 10_000 });
}

async function pickCreature(page: Page, name: string): Promise<void> {
  await page.locator('#ob-nm').fill(name);
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForURL('**/onboard-taste');
}

async function finishVisible(page: Page, options: { locate: boolean }): Promise<void> {
  if (options.locate) {
    await page.getByRole('button', { name: '開啟定位' }).click();
    await expect(page.getByText('你在 中原大學 附近')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: '加入', exact: true }).click();
    await expect(page.getByText(/已加入 中原的小鎮/)).toBeVisible();
  }

  await page.getByRole('button', { name: '開始' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();
}

async function onboardCompletely(page: Page, phone: string): Promise<void> {
  await signUpToCreature(page, phone);
  await pickCreature(page, '小晴');
  await page.getByRole('button', { name: '略過' }).click();
  await page.waitForURL('**/onboard-visible');
  await finishVisible(page, { locate: false });
}

test('the full onboarding journey joins CYCU and lands on the map', async ({ page, context }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(CYCLE_GATE);

  await signUpToCreature(page, '0911 345 678');
  await pickCreature(page, '小晴');

  await page.getByRole('button', { name: '拉麵派' }).click();
  await page.getByRole('button', { name: '甜點胃' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForURL('**/onboard-visible');

  await finishVisible(page, { locate: true });

  const profile = await me(page);
  expect(profile.onboardingDone).toBe(true);
  expect(profile.town?.slug).toBe('cycu');
  expect(profile.tasteTags).toEqual(['ramen', 'dessert']);
  expect(errors).toEqual([]);
});

test('skipping taste saves an empty tag list', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);

  await signUpToCreature(page, '0922 345 678');
  await pickCreature(page, '小雨');
  await page.getByRole('button', { name: '略過' }).click();
  await page.waitForURL('**/onboard-visible');
  await finishVisible(page, { locate: false });

  const profile = await me(page);
  expect(profile.onboardingDone).toBe(true);
  expect(profile.tasteTags).toEqual([]);
  expect(errors).toEqual([]);
});

test('a returning user skips onboarding and a phone sign-in goes straight to the map', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  const phone = '0933 345 678';

  await onboardCompletely(page, phone);
  // The first OTP for `phone` was requested during onboarding; the clock starts
  // once that helper returns.
  const otpSentAt = Date.now();

  // Signed in and onboarded: every onboarding route redirects to the map.
  const meLoaded = page.waitForResponse((response) => response.url().includes('/api/trpc/me.get'));
  await page.goto('/onboard-phone');
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await meLoaded;

  // Log out through 設定, as a user would. Its handler cancels and clears the
  // cached queries before navigating, so nothing refetches with the cleared
  // cookie; a bare `auth.logout` fetch would race the map's queries and 401.
  await page.goto('/settings');
  await page.getByRole('button', { name: '登出', exact: true }).click();
  await page.waitForURL('**/onboard-phone', { timeout: 10_000 });

  // OTP resend is rate-limited for 60 s; wait out the window recorded above.
  const remaining = 62_000 - (Date.now() - otpSentAt);
  if (remaining > 0) await page.waitForTimeout(remaining);

  await page.goto('/onboard-phone');
  await page.locator('#ob-ph').fill(phone);
  await page.getByRole('button', { name: '傳送驗證碼' }).click();
  await page.waitForURL('**/onboard-code');

  await page.getByRole('button', { name: '自動填入' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible();

  const profile = await me(page);
  expect(profile.onboardingDone).toBe(true);
  expect(errors).toEqual([]);
});

test('an unsigned visitor opening / lands on phone login only', async ({ page }) => {
  const errors = watchErrors(page);
  await mockMapTiles(page);

  await page.goto('/');
  await page.waitForURL('**/onboard-phone', { timeout: 10_000 });
  await expect(page.locator('#ob-ph')).toBeVisible();
  await expect(page.getByRole('button', { name: '傳送驗證碼' })).toBeVisible();
  await expect(page.getByRole('button', { name: /LINE|Google/i })).toHaveCount(0);
  expect(errors).toEqual([]);
});
