/**
 * WP4.6 visual parity: 開放飯局 against the v5 shot, light and dark, each
 * within 3 %. The extra seed row lives in
 * `apps/server/src/seed/parity-meals-table.ts`.
 *
 * Masked: the 50 px prototype status bar, the header's ⋯ button (the app only
 * offers it to members), the host's name (a stranger sees the daily alias, not
 * the display name) and the host's meta line (reliability is not served until
 * WP5.3, so 赴約 5/5 is missing and the rest of the line shifts).
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { fixedClock } from '../../packages/shared/src/clock';
import { createIdFactory, mulberry32 } from '../../packages/shared/src/ids';
import { expectParity } from '../lib/parity';
import { openParityScreen } from '../lib/parity-data';
import type { Rect } from '../lib/parity-data';
import { PARITY_NOW_MS } from '../lib/parity-data-constants';

const THEMES = ['light', 'dark'] as const;
const MAX = 0.03;
const STATUS_BAR: Rect = { x: 0, y: 0, width: 394, height: 50 };

/** `parity-meals-table.ts` draws the meal id from this deterministic factory. */
function parityTableMealId(): string {
  const ids = createIdFactory(fixedClock(PARITY_NOW_MS), mulberry32(0x7461626c));
  return ids.next();
}

async function boxOf(page: Page, selector: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`expected ${selector} to render`);
  return box;
}

function expand(box: Rect, by: number): Rect {
  return { x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 };
}

for (const theme of THEMES) {
  test(`table matches v5 (${theme})`, async ({ page }) => {
    test.setTimeout(120_000);
    const mealId = parityTableMealId();

    await openParityScreen(page, { path: `/table?id=${encodeURIComponent(mealId)}`, theme });
    await expect(page.locator('.ph-view[data-screen="table"]')).toBeVisible();
    await expect(page.locator('.bm-table-meet b').first()).toContainText('12:30');
    await expect(page.locator('.bm-table-count')).toHaveText('3/5 人');
    await expect(page.locator('.bm-table-seat')).toHaveCount(5);
    await expect(page.locator('.bm-table-seat.empty')).toHaveCount(2);

    const header = await boxOf(page, '.hd');
    const name = await boxOf(page, '.bm-table-host .tx b');
    const meta = await boxOf(page, '.bm-table-host .tx small');
    const masks: Rect[] = [
      STATUS_BAR,
      { x: header.x + header.width - 60, y: header.y, width: 60, height: header.height },
      expand(name, 2),
      expand(meta, 2),
    ];

    const ratio = await expectParity(page, 'table', theme, { masks, max: MAX });
    console.log(`PARITY table ${theme} ${(ratio * 100).toFixed(2)}%`);
  });
}
