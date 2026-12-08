/**
 * WP5.5: real-user e2e for level-up celebration, 美食護照, 美食名片 and
 * 月食記 image download.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { onboardUser, trpcGet, trpcPost } from '../lib/meals';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

test('level-up celebration, passport, bitecard and month recap image', async ({ browser }) => {
  test.setTimeout(60_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = watchErrors(page);

  try {
    const user = await onboardUser(page, '升級測試');
    const nearest = await trpcGet<{ town: { id: string } | null }>(page, 'towns.nearest', {
      lat: 24.9576,
      lng: 121.2408,
    });
    if (nearest.town === null) throw new Error('expected a seeded town near 中原大學');
    await trpcPost(page, 'me.joinTown', { townId: nearest.town.id });

    // Grant 495 XP so daily check-in (+10 XP) crosses the 500 XP Lv.2 threshold.
    const grantRes = await ctx.request.post('/api/dev/grant', {
      data: { userId: user.userId, xp: 495 },
    });
    expect(grantRes.ok()).toBe(true);

    const before = await trpcGet<{ balance: number }>(page, 'bites.summary');

    await page.goto('/bites');
    const bitesView = page.locator('.ph-view[data-screen="bites"]');
    await expect(bitesView.locator('.hd-t')).toHaveText('Bites');

    const checkinBtn = bitesView.getByRole('button', { name: /簽到/ });
    await expect(checkinBtn).toBeEnabled();
    await checkinBtn.click();

    // Crossing 500 XP routes to /levelup with Lv.2 and +100 Bites.
    await expect(page).toHaveURL(/\/levelup$/);
    const levelupView = page.locator('.ph-view[data-screen="levelup"]');
    await expect(levelupView.locator('h1')).toContainText('升級！');
    await expect(levelupView).toContainText('Lv.2');
    await expect(levelupView).toContainText('+100 Bites');

    // Dismissing returns to /bites and does not re-trigger on reload.
    await levelupView.getByRole('button', { name: '太好了' }).click();
    await expect(page).toHaveURL(/\/bites$/);

    const after = await trpcGet<{ balance: number }>(page, 'bites.summary');
    expect(after.balance).toBe(before.balance + 10 + 100);

    await page.reload();
    await expect(page).toHaveURL(/\/bites$/);
    await expect(page.locator('.ph-view[data-screen="levelup"]')).toHaveCount(0);

    // Fresh user's passport shows 0/{total} and all-dashed cells.
    await page.goto('/passport');
    const passportView = page.locator('.ph-view[data-screen="passport"]');
    await expect(passportView.locator('.hd-t')).toHaveText('美食護照');
    await expect(passportView).toContainText(/0\/\d+/);
    await expect(passportView.locator('.bm-passport-cell')).toHaveCount(0);
    await expect(passportView.locator('.bm-passport-empty')).toHaveCount(30);

    // Bitecard shows 我的 with 0/0/0 stats, and switching to 阿哲 shows his card.
    await page.goto('/bitecard');
    const cardView = page.locator('.ph-view[data-screen="bitecard"]');
    await expect(cardView.locator('.hd-t')).toHaveText('美食名片');
    await expect(cardView).toContainText('升級測試');
    const statNumbers = cardView.locator('.card span b').filter({ hasText: /^0$/ });
    await expect(statNumbers).toHaveCount(3);

    const friendSeg = cardView.locator('.seg button').nth(1);
    await expect(friendSeg).toBeEnabled();
    await friendSeg.click();
    const picker = cardView.locator('.bm-bitecard-picker');
    if (await picker.isVisible()) {
      await picker.getByRole('option', { name: '阿哲' }).click();
    }
    await expect(cardView).toContainText('阿哲');

    // 分享月食記 downloads a PNG > 10 KB when navigator.canShare is false.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: () => false,
      });
    });
    const downloadPromise = page.waitForEvent('download');
    await cardView.getByRole('button', { name: '分享月食記' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const bytes = await readFile(filePath);
    expect(bytes.byteLength).toBeGreaterThan(10_000);
    // PNG magic header: 89 50 4E 47
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);

    expect(errors, 'me-levels console/page errors').toEqual([]);
  } finally {
    await ctx.close();
  }
});
