import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { compareItemImages, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem } from '../lib/parity-data';
import { openHarnessScreen, startHarnessServer } from '../lib/v5-harness';

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

const MAX_PCT = 3;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

function aboveFoldItems(page: Page): ParityItem[] {
  const view = page.locator('.ph-view[data-screen="bites"]');
  return [
    {
      name: 'balance-card',
      app: view.locator('.pg-sc > .card').nth(0),
      v5: '.pg-sc > .card:nth-child(1)',
    },
    {
      name: 'checkin-card',
      app: view.locator('.pg-sc > .card').nth(1),
      v5: '.pg-sc > .card:nth-child(2)',
    },
    {
      name: 'earn-rows',
      app: view.locator('.pg-sc > .rows'),
      v5: '.pg-sc > .rows',
    },
  ];
}

async function expectBelowFoldParity(page: Page, theme: Theme): Promise<void> {
  const view = page.locator('.ph-view[data-screen="bites"]');
  await view.locator('.pg-sc').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(100);

  const items: { name: string; app: Locator; v5: string }[] = [
    {
      name: 'wardrobe-card',
      app: view.locator('button.card[data-go="wardrobe"]'),
      v5: 'button.card[data-go="wardrobe"]',
    },
    {
      name: 'caption',
      app: view.locator('p.cap'),
      v5: 'p.cap',
    },
  ];

  const appPng = PNG.sync.read(await page.screenshot());
  const harness = await startHarnessServer();
  const harnessPage = await page.context().newPage();
  try {
    await openHarnessScreen(harnessPage, harness.origin, 'bites', theme);
    await harnessPage.locator('.pg-sc').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await harnessPage.waitForTimeout(100);
    const v5Png = PNG.sync.read(await harnessPage.screenshot());

    for (const item of items) {
      const appBox = await item.app.boundingBox();
      if (appBox === null) throw new Error(`the app "${item.name}" is not rendered`);
      const v5Box = await harnessPage.locator(item.v5).boundingBox();
      if (v5Box === null) throw new Error(`the v5 "${item.name}" is not rendered`);

      const result = compareItemImages(item.name, {
        app: appPng,
        appBox,
        v5: v5Png,
        v5Box,
      });
      console.log(`PARITY-ITEM bites ${theme} ${item.name}: ${result.pct.toFixed(2)}%`);
      expect(
        result.pct,
        `parity item "${item.name}" (bites ${theme}): ${result.pct.toFixed(2)}% differs, ` +
          `max ${MAX_PCT}%`,
      ).toBeLessThanOrEqual(MAX_PCT);
    }
  } finally {
    await harnessPage.close();
    await harness.close();
  }
}

for (const theme of THEMES) {
  test(`bites (${theme}) matches v5 item by item`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/bites', theme });

    await expectItemParity(page, 'bites', theme, aboveFoldItems(page), { maxPct: MAX_PCT });
    await expectBelowFoldParity(page, theme);

    expect(errors, `bites (${theme}) console errors`).toEqual([]);
  });
}
