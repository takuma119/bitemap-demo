/**
 * WP5.5: whole-screen parity of 美食護照 (`/passport`), 美食名片 (`/bitecard`),
 * and 升級 (`/levelup`) against the v5 shots, light and dark, on the
 * parity-data instance.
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
  test(`passport (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/passport', theme });

    const view = page.locator('.ph-view[data-screen="passport"]');
    await expect(view.locator('.hd-t')).toHaveText('美食護照');
    await expect(view).toContainText('中原商圈');
    await expect(view).toContainText('21');
    await expect(view).toContainText('/140');
    await expect(view.locator('.bm-passport-cell')).toHaveCount(21);

    // Mask the 料理裝備 card: the real app lists all 6 catalog cuisine hats
    // ordered by count desc, whereas v5 hardcodes 3 rows with hats we don't have.
    const gearBox = await view.locator('.card', { hasText: '料理裝備' }).boundingBox();
    const masks: Rect[] = gearBox
      ? [STATUS_BAR, { x: gearBox.x, y: gearBox.y, width: gearBox.width, height: gearBox.height }]
      : [STATUS_BAR];

    const ratio = await expectParity(page, 'passport', theme, {
      masks,
      max: 0.03,
    });
    console.log(`PARITY passport ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `passport (${theme}) console errors`).toEqual([]);
  });

  test(`bitecard (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/bitecard', theme });

    const view = page.locator('.ph-view[data-screen="bitecard"]');
    await expect(view.locator('.hd-t')).toHaveText('美食名片');
    await expect(view).toContainText('BiteMap 美食名片');
    await expect(view).toContainText('小晴');
    await expect(view).toContainText('48');

    const ratio = await expectParity(page, 'bitecard', theme, {
      masks: [STATUS_BAR],
      max: 0.03,
    });
    console.log(`PARITY bitecard ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `bitecard (${theme}) console errors`).toEqual([]);
  });

  test(`levelup (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      window.sessionStorage.setItem(
        'bm:levelup-queue',
        JSON.stringify([{ level: 13, rewards: ['手持道具欄位'] }]),
      );
    });
    await openParityScreen(page, { path: '/levelup', theme });

    const view = page.locator('.ph-view[data-screen="levelup"]');
    await expect(view.locator('h1')).toContainText('升級！');
    await expect(view).toContainText('Lv.13');
    await expect(view).toContainText('+100 Bites');

    const ratio = await expectParity(page, 'levelup', theme, {
      masks: [STATUS_BAR],
      max: 0.03,
    });
    console.log(`PARITY levelup ${theme}: ${(ratio * 100).toFixed(2)}%`);
    expect(errors, `levelup (${theme}) console errors`).toEqual([]);
  });
}
