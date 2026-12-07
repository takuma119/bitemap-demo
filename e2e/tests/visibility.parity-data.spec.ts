/**
 * WP3.2: whole-screen parity of 誰看得到我 (`/visibility`) against the v5 shot,
 * light and dark, on the parity-data instance (小晴, frozen clock). The preview
 * is the one intentionally live region: the alias is HMAC-derived rather than
 * v5's 剛下課的布丁, and the creature is 小晴's own, so the preview box is
 * masked; everything else must match within 3 %.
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
  test(`visibility (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/visibility', theme });
    const view = page.locator('.ph-view[data-screen="visibility"]');
    await expect(view.locator('.hd-t')).toHaveText('誰看得到我');
    // The preview needs both me.get and me.privacy before it has its final size.
    await expect(view.locator('.bm-visibility-preview b')).toBeVisible();

    const preview = await view.locator('.bm-visibility-preview').boundingBox();
    if (preview === null) throw new Error('the app preview is not rendered');
    const masks: Rect[] = [
      STATUS_BAR,
      {
        x: preview.x - 2,
        y: preview.y - 2,
        width: preview.width + 4,
        height: preview.height + 4,
      },
    ];

    const ratio = await expectParity(page, 'visibility', theme, { masks, max: 0.03 });
    console.log(`PARITY visibility ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `visibility (${theme}) console errors`).toEqual([]);
  });
}
