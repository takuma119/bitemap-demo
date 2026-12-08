import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { onboardUser } from '../lib/meals';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

test('rank screen: chips, boards, reload persistence, zero errors', async ({ page }) => {
  const errors = watchErrors(page);
  const displayName = '榜單測試';
  await onboardUser(page, displayName);

  await page.goto('/rank');
  const view = page.locator('.ph-view[data-screen="rank"]');

  // 本週熱門 shows >= 5 rows with medals on 1–3.
  const rows = view.locator('.rows .row');
  await expect
    .poll(async () => rows.count(), { message: 'hot places >= 5' })
    .toBeGreaterThanOrEqual(5);

  await expect(rows.nth(0).locator('.medal.m1')).toHaveText('1');
  await expect(rows.nth(1).locator('.medal.m2')).toHaveText('2');
  await expect(rows.nth(2).locator('.medal.m3')).toHaveText('3');
  await expect(rows.nth(3).locator('.medal')).toHaveCount(0);

  // Each chip issues rank.places with the matching filter and renders rows or the empty caption.
  for (const filter of ['solo', 'under150', 'late', 'hot'] as const) {
    const reqPromise = page.waitForRequest(
      (req) =>
        req.url().includes('/api/trpc/') &&
        req.url().includes('rank.places') &&
        decodeURIComponent(req.url()).includes(`"filter":"${filter}"`),
    );
    await view.locator(`.chips [data-chip="${filter}"]`).click();
    await reqPromise;

    await expect(view.locator(`.chips [data-chip="${filter}"]`)).toHaveClass(/\bon\b/);
    await expect
      .poll(async () => {
        const count = await rows.count();
        const empty = await view.getByText('這個條件還沒有店上榜').isVisible();
        return count > 0 || empty;
      })
      .toBe(true);
  }

  // 餐客榜 shows me (highlighted, 「· 你」) plus the 4 mock friends.
  await view.locator('.seg [data-rt="people"]').click();
  await expect(view).toContainText('本月吃過的店');
  await expect(view).toContainText('只有好友看得到這個榜');

  const peopleRows = view.locator('.rows .row');
  await expect(peopleRows).toHaveCount(5);

  const meRow = view.locator('.rows .row[data-me="1"]');
  await expect(meRow).toHaveCount(1);
  await expect(meRow).toContainText(`${displayName} · 你`);

  // Reload keeps the board (?board=people).
  expect(page.url()).toContain('board=people');
  await page.reload();
  await expect(view.locator('.seg [data-rt="people"]')).toHaveClass(/\bon\b/);
  await expect(view.locator('.rows .row')).toHaveCount(5);
  await expect(view.locator('.rows .row[data-me="1"]')).toContainText(`${displayName} · 你`);

  expect(errors, 'rank e2e console/page errors').toEqual([]);
});
