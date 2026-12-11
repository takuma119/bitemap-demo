import { expect, test } from '@playwright/test';

import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';

test('約飯三分頁分流、好友入口與個人頁登出確認框', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await mockMapTiles(page);
  await onboardUser(page, '分頁驗收');
  await page.goto('/meals-home');

  await expect(page.getByRole('heading', { name: '約飯' })).toBeVisible();
  await expect(page.getByRole('button', { name: '發起約飯' })).toBeVisible();
  await expect(page.getByText('約飯草稿', { exact: true })).toHaveCount(0);

  // The cuisine filter entry is visible right away.
  await expect(page.getByRole('button', { name: '探索附近飯局' })).toHaveCount(0);
  // Nothing sits beside the trigger while no cuisine is selected.
  await expect(page.getByRole('button', { name: '重設', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '全部', exact: true })).toHaveCount(0);
  // Mobile filter sheet: pick a cuisine in the 3-column grid and apply; the
  // bar then shows only the active pill plus a 重設 text button.
  await page.getByRole('button', { name: /篩選/ }).click();
  const cuisineDialog = page.getByRole('dialog', { name: '選擇料理類型' });
  await expect(cuisineDialog).toBeVisible();
  await cuisineDialog.getByRole('button', { name: '拉麵', exact: true }).click();
  await expect(cuisineDialog.getByRole('button', { name: '拉麵', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await cuisineDialog.getByRole('button', { name: /顯示 .* 張餐券/ }).click();
  await expect(cuisineDialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: '移除拉麵篩選' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重設', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重設', exact: true }).click();
  await expect(page.getByRole('button', { name: '重設', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '移除拉麵篩選' })).toHaveCount(0);

  // My meal shows as a dining voucher with the ticket-check stamp, and never
  // renders the 私人飯局 or 公開飯局 label.
  await createMeal(page);
  await page.reload();
  await expect(page.getByRole('button', { name: '探索附近飯局' })).toHaveCount(0);
  const featured = page.locator('.bm-voucher.is-host, .bm-voucher.is-joined').first();
  await expect(featured).toBeVisible();
  await expect(featured.getByText(/管理飯局|進入飯局/)).toBeVisible();
  await expect(featured.locator('.bm-ticket-check-ic')).toBeVisible();
  await expect(page.getByText('私人飯局', { exact: true })).toHaveCount(0);
  await expect(page.getByText('公開飯局', { exact: true })).toHaveCount(0);

  // Scope bar: 我的餐券 is the default tab; 附近餐券 shows only nearby
  // public vouchers.
  const scopeBar = page.getByRole('tablist', { name: '餐券分類' });
  await expect(scopeBar).toBeVisible();
  await expect(scopeBar.getByRole('tab', { name: '全部', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /我的餐券/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(featured).toBeVisible();
  await expect(page.locator('.bm-voucher.is-public')).toHaveCount(0);
  await page.getByRole('tab', { name: /附近餐券/ }).click();
  await expect(page.getByRole('tab', { name: /附近餐券/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(featured).toHaveCount(0);
  await page.getByRole('tab', { name: /我的餐券/ }).click();
  await expect(featured).toBeVisible();

  await page.getByRole('button', { name: '聊天' }).click();
  await expect(page.getByRole('textbox', { name: '搜尋聊天室' })).toBeVisible();
  for (const filter of ['全部', '飯局群組', '好友私訊', '陌生訊息']) {
    await expect(page.getByRole('button', { name: new RegExp(filter) })).toBeVisible();
  }

  await page.getByRole('button', { name: '好友', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '用 ID 或手機號碼找朋友' })).toBeVisible();
  await expect(page.locator('.search').getByRole('button', { name: '我的 QR' })).toBeVisible();

  await page.getByRole('button', { name: '個人', exact: true }).click();
  const nearby = await trpcGet<{ items: Array<{ id: string; name: string }> }>(
    page,
    'places.nearby',
    { lat: 24.957113, lng: 121.242553, radiusM: 5000, limit: 1 },
  );
  const place = nearby.items[0];
  if (place === undefined) throw new Error('mock town needs a nearby restaurant');
  await trpcPost(page, 'places.favorite', { id: place.id, on: true });
  await page.getByRole('button', { name: /收藏店家/ }).click();
  await expect(page).toHaveURL(/\/map-half\?view=favorites/);
  await expect(page.getByRole('button', { name: '收藏店家' })).toBeVisible();
  await expect(page.getByText(place.name, { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await page.getByRole('button', { name: /約飯紀錄/ }).click();
  await expect(page).toHaveURL(/\/meals-home\?scope=history/);
  await expect(page.getByText('歷史飯局', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '飯局', exact: true })).toHaveCount(0);
  await expect(page.getByText('我的飯局', { exact: true })).toHaveCount(0);
  await expect(page.getByText('探索附近飯局', { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole('button', { name: '登出' })).toBeVisible();
  await expect(page.locator('.bm-profile-more')).toHaveCount(0);
  await page.getByRole('button', { name: '登出' }).click();
  await expect(page.getByRole('alertdialog', { name: '要登出 BiteMap 嗎？' })).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: '登出' }).click();
  await expect(page).toHaveURL(/onboard-phone/);
  expect(dialogs).toEqual([]);
});
