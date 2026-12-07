/**
 * WP3.5: per-item visual parity of 好友 (`/friends`, 好友 tab) against the v5
 * prototype, in light and dark, on the parity-data instance.
 *
 * v5 lists 阿哲 / 小美 / Mia with fixed 一起吃過 counts and one suggestion card
 * (Mia at 巷口咖哩). The parity seed is `seed:parity-friends`, which adds those
 * rows on top of the seven-person v5 world: a second Mia co-arrived with 小晴
 * and the extra done meals that make the counts 5 / 3 / 1.
 *
 * Positions may differ; each item is cropped on its own and sizes must agree
 * within 1 px. The only masks are the live segment badges (the parity world's
 * real invite count differs from v5's 2) and the 好友 {n} 位 count (v5 lists
 * three rows but says 4).
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem, Rect } from '../lib/parity-data';

const THEMES = ['light', 'dark'] as const;

/** The brief's per-item budget, in percent. */
const MAX_PCT = 3;

/** v5's rows, in v5's order (the app sorts by display name). */
const FRIEND_NAMES = ['阿哲', '小美', 'Mia'] as const;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function boundingBox(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('expected a rendered element');
  return box;
}

/** `target`'s box relative to `item`, padded. */
async function maskOf(item: Locator, target: Locator, pad = 2): Promise<Rect> {
  const [itemBox, targetBox] = await Promise.all([boundingBox(item), boundingBox(target)]);
  return {
    x: targetBox.x - itemBox.x - pad,
    y: targetBox.y - itemBox.y - pad,
    width: targetBox.width + pad * 2,
    height: targetBox.height + pad * 2,
  };
}

async function friendsItems(page: Page): Promise<ParityItem[]> {
  const view = page.locator('.ph-view[data-screen="friends"]');
  const seg = view.locator('.seg');
  const search = view.locator('.search');
  const suggestion = view.locator('.pg-sc > .card').first();
  const section = view.locator('.sec-t').first();

  // v5 hard-codes 邀請 2; the parity world has three pending invites.
  const badgeMasks: Rect[] = [];
  for (const badge of await seg.locator('.bdg').all()) {
    badgeMasks.push(await maskOf(seg, badge));
  }
  // 「好友 4 位」 in v5; the app prints the real count (3).
  const countMask = await maskOf(section, section.locator('span'));

  const rows: ParityItem[] = FRIEND_NAMES.map((name) => {
    // The app sorts 小美 first where v5 starts with 阿哲, so rows are matched
    // by name; the row that is first on one side carries no separator border.
    const insetTop = name === '阿哲' ? { app: 1 } : name === '小美' ? { v5: 1 } : undefined;
    return {
      name: `row-${name}`,
      app: view.locator('button.row', { hasText: name }),
      v5: `button.row:has-text("${name}")`,
      scroll: true,
      ...(insetTop === undefined ? {} : { insetTop }),
    };
  });

  return [
    { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
    { name: 'seg', app: seg, v5: '.seg', masks: badgeMasks },
    { name: 'search', app: search, v5: '.pg-sc > .search' },
    { name: 'suggestion', app: suggestion, v5: '.pg-sc > .card' },
    { name: 'section-title', app: section, v5: '.pg-sc > .sec-t', masks: [countMask] },
    ...rows,
  ];
}

for (const theme of THEMES) {
  test(`friends (${theme}) matches v5 item by item`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/friends', theme });

    const view = page.locator('.ph-view[data-screen="friends"]');
    // The async queries must land before any box is measured.
    await expect(view.locator('.pg-sc > .card').first()).toBeVisible();
    await expect(view.locator('button.row')).toHaveCount(3);
    await expect(view.locator('.bm-friend-incoming')).toHaveCount(0);

    const items = await friendsItems(page);
    await expectItemParity(page, 'friends', theme, items, { maxPct: MAX_PCT });

    expect(errors, `friends (${theme}) console errors`).toEqual([]);
  });
}
