/**
 * WP5.6: whole-screen parity of 換裝 (`/wardrobe`) against the v5 shot, light
 * and dark, on the parity-data instance (小晴 wearing the ramen hat from
 * `parity-wardrobe.ts`). The unlocked-item rules come from our catalog, so a
 * few grid captions read differently from v5's fabricated 「拉麵 3/3」; the
 * whole-screen 3 % budget absorbs that, and the only mask is the prototype's
 * 50 px fake status bar.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import type { Rect } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;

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
  test(`wardrobe (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/wardrobe', theme });

    const view = page.locator('.ph-view[data-screen="wardrobe"]');
    await expect(view.locator('.hd-t')).toHaveText('換裝');
    // The catalog query settles into the seeded equipment.
    await expect(view.locator('button[data-item-id="hat:ramen"]')).toContainText('穿著中');
    await expect(view.locator('button[data-item-id="hat:bento"]')).toBeVisible();
    await expect(view.locator('.tag.butter')).toContainText('1,250');

    const ratio = await expectParity(page, 'wardrobe', theme, {
      masks: [STATUS_BAR],
      max: 0.03,
    });
    console.log(`PARITY wardrobe ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `wardrobe (${theme}) console errors`).toEqual([]);
  });
}
