import { expect, test } from '@playwright/test';

import { onboardUser } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';

test.beforeEach(async ({ page }) => {
  await mockMapTiles(page);
  await page.clock.setFixedTime(new Date('2026-12-07T12:08:00+08:00'));
  await page.addInitScript(() => {
    sessionStorage.setItem('bm.mapFilters', JSON.stringify({ openNow: false, cuisines: [], quick: null }));
  });
  await onboardUser(page, '搜尋面板測試');
  await page.goto('/');
});

test('explicit sheet controls, multi-select and search survive returning to the map', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('button', { name: '查看附近餐廳' })).toBeVisible();
  await page.getByRole('button', { name: '早餐', exact: true }).click();
  await page.getByRole('button', { name: '便當', exact: true }).click();
  await expect(page.getByRole('button', { name: '早餐', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '便當', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '查看附近餐廳' }).click();
  await expect(page.locator('.sheet.half')).toBeVisible();
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await expect(page.getByRole('button', { name: '早餐', exact: true })).toHaveAttribute('aria-pressed', 'false');
  const search = page.getByRole('textbox', { name: '搜尋', exact: true });
  await search.fill('蛋餅');
  await expect(page.locator('.half-sc .rows.flat .row').first()).toBeVisible();
  await page.getByRole('button', { name: '返回地圖', exact: true }).click();
  await expect(page.getByRole('button', { name: '查看附近餐廳' })).toBeVisible();
  await page.getByRole('button', { name: '查看附近餐廳' }).click();
  await expect(search).toHaveValue('蛋餅');
  await page.locator('.half-sc .rows.flat .row').first().click();
  await expect(page).toHaveURL(/\/map-place\?id=/);
  await expect(page.locator('.sheet.place .pl-hd .big-t')).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue('蛋餅');
  expect(errors).toEqual([]);
  expect(await page.locator('canvas.maplibregl-canvas').count()).toBe(1);
});

test('mobile panel keeps controls reachable and advanced filters apply transactionally', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole('button', { name: '查看附近餐廳' }).click();
  await page.getByRole('button', { name: /進階篩選/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const label of ['一個人吃 OK', '不用排隊', '可以久坐', '有插座', '適合聚餐', '學生價']) {
    await expect(dialog.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await dialog.getByRole('button', { name: '$100 內', exact: true }).click();
  await dialog.getByRole('button', { name: '5 分內', exact: true }).click();
  await dialog.getByRole('button', { name: '有插座', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /進階篩選/ }).click();
  await expect(dialog.getByRole('button', { name: '有插座', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await dialog.getByRole('button', { name: '$100 內', exact: true }).click();
  await dialog.getByRole('button', { name: '5 分內', exact: true }).click();
  await dialog.getByRole('button', { name: '套用篩選', exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: '返回地圖', exact: true }).click();
  await page.getByRole('button', { name: '查看附近餐廳' }).click();
  await page.getByRole('button', { name: /進階篩選/ }).click();
  await expect(dialog.getByRole('button', { name: '$100 內', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: '5 分內', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: '重設', exact: true }).click();
  await dialog.getByRole('button', { name: '套用篩選', exact: true }).click();
  await expect(page.locator('.half-sc .rows.flat .row').first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
  await page.screenshot({ path: test.info().outputPath('map-panel-mobile.png') });
});
