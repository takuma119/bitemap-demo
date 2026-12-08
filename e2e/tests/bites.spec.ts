import { expect, test } from '@playwright/test';

import { onboardUser } from '../lib/meals';

test('daily check-in credits Bites, persists across reload, and updates 我的', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

  await onboardUser(page, '簽到小豬');

  await page.goto('/bites');
  const view = page.locator('.ph-view[data-screen="bites"]');

  await expect(view.locator('#b-bal')).toHaveText('500');
  await expect(view).toContainText('今天已賺 0 / 100');
  await expect(view).toContainText('連續第 1 天');

  const checkInButton = view.locator('#b-check');
  await expect(checkInButton).toHaveText('簽到 +10');
  await expect(checkInButton).toBeEnabled();

  await checkInButton.click();

  await expect(checkInButton).toHaveText('今天簽到了');
  await expect(checkInButton).toBeDisabled();
  await expect(view.locator('#b-bal')).toHaveText('510');
  await expect(view).toContainText('今天已賺 10 / 100');

  await page.reload();
  const reloadedView = page.locator('.ph-view[data-screen="bites"]');
  await expect(reloadedView.locator('#b-check')).toHaveText('今天簽到了');
  await expect(reloadedView.locator('#b-check')).toBeDisabled();
  await expect(reloadedView.locator('#b-bal')).toHaveText('510');
  await expect(reloadedView).toContainText('今天已賺 10 / 100');

  await page.goto('/me');
  const meView = page.locator('.ph-view[data-screen="me"]');
  await expect(meView.locator('button.card[data-go="bites"]')).toContainText('510');

  expect(errors).toEqual([]);
});
