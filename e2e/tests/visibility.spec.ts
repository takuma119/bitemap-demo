/**
 * WP3.2 誰看得到我: switching 隱身 and back updates the map pill through the
 * real `me.setVisibility` (hidden also carries the 立刻隱身 side effects), and
 * the home zone set on 隱私區域：家 persists across a reload until it is cleared.
 * A seeded mock persona signs in through the dev route.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { taipeiDaytime } from '../lib/daytime';
import { mockMapTiles } from '../lib/mock-tiles';

const HANDLE = 'mochi';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function signIn(page: Page): Promise<void> {
  const response = await page.context().request.post('/api/dev/session', {
    data: { handle: HANDLE },
  });
  expect(response.ok(), `dev session ${HANDLE} HTTP ${response.status()}`).toBe(true);
}

/** The visibility view for the screen (`/visibility` is not a map route). */
function visibilityView(page: Page) {
  return page.locator('.ph-view[data-screen="visibility"]');
}

async function setMode(page: Page, label: string): Promise<void> {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('me.setVisibility') && candidate.request().method() === 'POST',
  );
  await visibilityView(page).locator('.seg button', { hasText: label }).click();
  expect((await response).ok()).toBe(true);
}

async function expectMapPill(page: Page, label: string): Promise<void> {
  // Catch the uncached profile fetch before navigating: the pill renders its
  // pre-load default (大概位置) until `me.get` lands, so asserting text alone
  // could pass or fail on that default.
  const meLoaded = page.waitForResponse((candidate) => candidate.url().includes('me.get'));
  await page.goto('/');
  expect((await meLoaded).ok()).toBe(true);
  const pill = page.locator('button.pill.sky[aria-busy="false"]', { hasText: '誰看得到我' });
  await expect(pill).toHaveText(`誰看得到我 · ${label}`);
}

async function openHomeZone(page: Page): Promise<void> {
  await visibilityView(page).getByText('隱私區域：家', { exact: true }).click();
  await expect(page).toHaveURL(/\/home-zone$/);
  const save = page.getByRole('button', { name: '設在這裡' });
  await expect(save).toBeEnabled();
}

test('visibility modes drive the map pill and the home zone persists', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await signIn(page);
  // The map pill lives on the daytime home sheet; at Taipei night the map
  // shows the night sheet instead. Pin the page to a weekday noon.
  await page.clock.setFixedTime(new Date(taipeiDaytime(Date.now())));

  await expectMapPill(page, '大概位置');

  // 隱身 and back through the real mutation.
  await page.goto('/visibility');
  await expect(visibilityView(page).locator('.hd-t')).toHaveText('誰看得到我');
  await setMode(page, '隱身');
  await expect(visibilityView(page).getByText('完全不出現在地圖上')).toBeVisible();
  await expectMapPill(page, '隱身');

  await page.goto('/visibility');
  await setMode(page, '匿名食靈');
  await expect(visibilityView(page).locator('.bm-visibility-preview b')).toBeVisible();
  await expectMapPill(page, '大概位置');

  // 隱私區域：家 set, persist across a reload, then clear.
  await page.goto('/visibility');
  await openHomeZone(page);
  const setResponse = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('me.setHomeZone') && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '設在這裡' }).click();
  expect((await setResponse).ok()).toBe(true);
  await expect(page).toHaveURL(/\/visibility$/);
  await expect(page.locator('.bm-toast')).toHaveText('已設定隱私區域');

  await page.reload();
  const homeRow = visibilityView(page).locator('.row', { hasText: '隱私區域：家' });
  await expect(homeRow.locator('.link')).toHaveText('修改');
  await expect(homeRow.locator('small')).toContainText('300 公尺');

  await openHomeZone(page);
  const clearResponse = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('me.setHomeZone') && candidate.request().method() === 'POST',
  );
  await page.getByRole('button', { name: '清除' }).click();
  expect((await clearResponse).ok()).toBe(true);
  await expect(page).toHaveURL(/\/visibility$/);
  await expect(page.locator('.bm-toast')).toHaveText('已清除隱私區域');

  await page.reload();
  const clearedRow = visibilityView(page).locator('.row', { hasText: '隱私區域：家' });
  await expect(clearedRow.locator('.link')).toHaveText('設定');
  await expect(clearedRow.locator('small')).toHaveText('還沒設定');

  expect(errors).toEqual([]);
});
