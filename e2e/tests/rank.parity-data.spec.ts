import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { expectParity } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;
const STATUS_BAR = { x: 0, y: 0, width: 394, height: 50 };
const MAX = 0.03;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

for (const theme of THEMES) {
  test(`rank (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/rank', theme });
    await expect(page.locator('.ph-view[data-screen="rank"] .rows .row')).toHaveCount(7);

    const ratio = await expectParity(page, 'rank', theme, { masks: [STATUS_BAR], max: MAX });
    console.log(`PARITY rank ${theme}: ${(ratio * 100).toFixed(2)}%`);

    expect(errors, `rank (${theme}) console errors`).toEqual([]);
  });
}
