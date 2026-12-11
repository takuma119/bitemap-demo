import { expect, test } from '@playwright/test';

import { onboardUser, trpcGet, trpcPost } from '../lib/meals';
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
  await expect(page.getByText(/進行中的飯局/)).toHaveCount(0);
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
