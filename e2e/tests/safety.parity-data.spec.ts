/**
 * WP3.8: whole-screen parity of 安全中心 (`/safety`) against the v5 shot, light
 * and dark, on the parity-data instance (小晴, frozen clock). D12 keeps the
 * after-meal SMS copy out of the contact row, and the app deliberately shows a
 * letter tile where v5 draws a creature, so those two spots are masked;
 * everything else must match within 3 %.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import type { Rect } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;
const MAX = 0.03;

/** The reference shots carry the prototype's fake status bar; the app has none. */
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

for (const theme of THEMES) {
  test(`safety (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/safety', theme });
    const view = page.locator('.ph-view[data-screen="safety"]');
    await expect(view.locator('.hd-t')).toHaveText('安全中心');
    const contact = view.locator('.sf-row').filter({ hasText: '小美' });
    await expect(contact).toBeVisible();
    await expect(view.getByText('2 人 · 對方不會知道')).toBeVisible();

    const subtitle = await contact.locator('small').boundingBox();
    if (subtitle === null) throw new Error('the app contact subtitle is not rendered');
    const tile = await contact.locator('.tile').boundingBox();
    if (tile === null) throw new Error('the app contact tile is not rendered');

    const masks: Rect[] = [
      STATUS_BAR,
      // D12 drops 「· 飯後沒回報會通知她」; v5's copy runs further right.
      {
        x: subtitle.x - 2,
        y: subtitle.y - 2,
        width: subtitle.width + 180,
        height: subtitle.height + 4,
      },
      // v5 shows a creature; the app uses the first character on a sky tile.
      { x: tile.x - 2, y: tile.y - 2, width: tile.width + 4, height: tile.height + 4 },
    ];

    const ratio = await expectParity(page, 'safety', theme, { masks, max: MAX });
    console.log(`PARITY safety ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `safety (${theme}) console errors`).toEqual([]);
  });
}
