/**
 * WP1.3c: per-item visual parity of 我的 (`/me`) and 設定 (`/settings`) against
 * the v5 prototype, in light and dark. Both screens show real user data, so the
 * spec runs on the parity-data instance (小晴 on `seed:parity`, frozen clock).
 *
 * Each item is cropped on its own: positions may differ (the app's settings
 * carries extra row groups below v5's), but sizes must agree within 1 px. The
 * only masked regions are values that intentionally differ from v5 (the parity
 * town's counts, WP2.8's demo controls, the masked phone number); everything
 * else must match, so a drift in markup or CSS fails the item.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { compareItemImages, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem, Rect } from '../lib/parity-data';
import { openHarnessScreen, startHarnessServer } from '../lib/v5-harness';

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

/** The brief's per-item budget, in percent. */
const MAX_PCT = 3;

/** The six tiles in v5's order; both sides carry the same `data-go` value. */
const ME_TILES = ['bitecard', 'friends', 'passport', 'wardrobe', 'visibility', 'safety'] as const;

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

/**
 * The 約飯 badge is live data (v5 hard-codes 「2」), so the tab bar comparison
 * masks it. The badge sits at the same offset on both sides; centring the mask
 * on the app's badge also covers v5's narrower one.
 */
async function tabBadgeMask(tabBar: Locator): Promise<Rect[]> {
  const badge = tabBar.locator('.bdg').first();
  if ((await badge.count()) === 0) return [];
  const [barBox, badgeBox] = await Promise.all([boundingBox(tabBar), boundingBox(badge)]);
  return [
    {
      x: badgeBox.x - barBox.x - 3,
      y: badgeBox.y - barBox.y - 3,
      width: badgeBox.width + 6,
      height: badgeBox.height + 6,
    },
  ];
}

interface MaskOptions {
  /** Padding around the measured box, in CSS px. */
  pad?: number;
  /** Extra width to the left (a right-aligned value grows leftward). */
  left?: number;
  /** Extra width to the right (left-aligned copy grows rightward). */
  right?: number;
}

/**
 * `target`'s box relative to `item`. The extra left/right width covers the v5
 * copy when it is longer than the app's: text that is centre- or right-aligned
 * would otherwise poke out of a mask measured on the app side alone.
 */
async function maskOf(item: Locator, target: Locator, opts: MaskOptions = {}): Promise<Rect> {
  const pad = opts.pad ?? 1;
  const left = opts.left ?? 0;
  const right = opts.right ?? 0;
  const [itemBox, targetBox] = await Promise.all([boundingBox(item), boundingBox(target)]);
  return {
    x: targetBox.x - itemBox.x - pad - left,
    y: targetBox.y - itemBox.y - pad,
    width: targetBox.width + pad * 2 + left + right,
    height: targetBox.height + pad * 2,
  };
}

/** The glyph box of the last character of `text`, relative to `item`. */
async function lastCharMask(item: Locator, text: Locator): Promise<Rect> {
  const glyph = await text.evaluate((element) => {
    const node = element.firstChild;
    if (node === null || node.nodeType !== Node.TEXT_NODE) return null;
    const length = node.textContent?.length ?? 0;
    if (length === 0) return null;
    const range = document.createRange();
    range.setStart(node, length - 1);
    range.setEnd(node, length);
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  if (glyph === null) throw new Error('the masked label has no trailing character');
  const itemBox = await boundingBox(item);
  return {
    x: glyph.x - itemBox.x - 1,
    y: glyph.y - itemBox.y - 1,
    width: glyph.width + 2,
    height: glyph.height + 2,
  };
}

async function meItems(page: Page): Promise<ParityItem[]> {
  const view = page.locator('.ph-view[data-screen="me"]');
  const tile = (go: (typeof ME_TILES)[number]): Locator => view.locator(`button[data-go="${go}"]`);

  const friends = tile('friends');
  const passport = tile('passport');
  const wardrobe = tile('wardrobe');

  const masks: Partial<Record<(typeof ME_TILES)[number], Rect[]>> = {
    // v5 hard-codes 好友 4; the app prints the real count (3).
    friends: [await lastCharMask(friends, friends.locator('b'))],
    // v5's 21/140 belongs to its 140-place town; the parity town has 7 places.
    passport: [await maskOf(passport, passport.locator('small'), { right: 60 })],
  };
  // v5 prices three unlockable items; the real wardrobe unlock count may differ.
  const wardrobeCopy = (await wardrobe.locator('small').textContent())?.trim() ?? '';
  if (wardrobeCopy !== '3 件現在就能解鎖') {
    masks.wardrobe = [await maskOf(wardrobe, wardrobe.locator('small'), { right: 60 })];
  }

  const tiles = ME_TILES.map((go): ParityItem => ({
    name: `tile-${go}`,
    app: tile(go),
    v5: `button.card.tight[data-go="${go}"]`,
    masks: masks[go],
  }));

  return [
    { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
    {
      name: 'profile-card',
      app: view.locator('.pg-sc > .card').first(),
      v5: '.pg-sc > .card:first-child',
    },
    {
      name: 'bites-card',
      app: view.locator('button.card[data-go="bites"]'),
      v5: 'button.card[data-go="bites"]',
    },
    ...tiles,
    {
      name: 'tab-bar',
      app: page.locator('.ph-tabs').first(),
      v5: 'nav.ph-tabs',
      masks: await tabBadgeMask(page.locator('.ph-tabs').first()),
    },
  ];
}

async function settingsItems(page: Page): Promise<ParityItem[]> {
  const view = page.locator('.ph-view[data-screen="settings"]');
  const cards = view.locator('#set-sc > .card');
  const appearance = cards.nth(0);
  const demo = cards.nth(1);
  const rows = view.locator('#set-sc > .rows').first();

  /** The right-aligned value span of a demo row, widened left for v5's copy. */
  const demoValueMask = async (label: string): Promise<Rect> => {
    const value = demo.getByText(label, { exact: true }).locator('..').locator('span.muted');
    return maskOf(demo, value, { left: 60 });
  };

  const demoMasks: Rect[] = [
    // 示範資料 is the spec's new name/copy; v5 says 示範模式 and a longer caption.
    await maskOf(demo, demo.locator('small.muted').first(), { right: 60 }),
    // WP2.8 owns these values; the parity data has them off / ×1 (v5 校門口 / 開啟 / ×16).
    await demoValueMask('示範位置'),
    await demoValueMask('搖桿移動'),
    await demoValueMask('計時加快'),
  ];

  const phoneRow = rows.locator('.row', { hasText: '手機號碼' });
  const rowsMasks: Rect[] = [
    // The phone is masked by design (+886 900 *** 001 vs v5's full number).
    await maskOf(rows, phoneRow.locator('small'), { right: 60 }),
  ];

  return [
    { name: 'header', app: view.locator('header.hd'), v5: 'header.hd' },
    {
      name: 'appearance-card',
      app: appearance,
      v5: '#set-sc > .card:first-child',
    },
    {
      name: 'demo-card',
      app: demo,
      v5: '#set-sc > .card:nth-child(2)',
      masks: demoMasks,
    },
    {
      name: 'account-rows',
      app: rows,
      v5: '#set-sc > .rows',
      masks: rowsMasks,
    },
    { name: 'tab-bar', app: page.locator('.ph-tabs').first(), v5: 'nav.ph-tabs' },
  ];
}

/**
 * 登出 is the one settings item below the fold: the app adds row groups v5 does
 * not have, so the screen's own scroller must reach the bottom first. The
 * button box, the 14 px icon inset, type and colours match v5 once the box is
 * cropped with the shared `Math.round` origin (the earlier half-pixel phase was
 * a crop rounding artefact, not an app difference). It is compared on its own
 * after the scroll; nothing else about the item is relaxed.
 */
async function expectLogoutParity(page: Page, theme: Theme): Promise<void> {
  const view = page.locator('.ph-view[data-screen="settings"]');
  const button = view.locator('button.logout');
  await view.locator('#set-sc').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(100);

  const appBox = await button.boundingBox();
  if (appBox === null) throw new Error('the app 登出 button is not rendered');
  const appPng = PNG.sync.read(await page.screenshot());

  const harness = await startHarnessServer();
  const harnessPage = await page.context().newPage();
  try {
    await openHarnessScreen(harnessPage, harness.origin, 'settings', theme);
    const v5Box = await harnessPage.locator('.logout').boundingBox();
    if (v5Box === null) throw new Error('the v5 登出 button is not rendered');
    const v5Png = PNG.sync.read(await harnessPage.screenshot());

    const result = compareItemImages('logout', {
      app: appPng,
      appBox,
      v5: v5Png,
      v5Box,
    });
    console.log(`PARITY-ITEM settings ${theme} logout: ${result.pct.toFixed(2)}%`);
    expect(
      result.pct,
      `parity item "logout" (settings ${theme}): ${result.pct.toFixed(2)}% differs, ` +
        `max ${MAX_PCT}%`,
    ).toBeLessThanOrEqual(MAX_PCT);
  } finally {
    await harnessPage.close();
    await harness.close();
  }
}

for (const theme of THEMES) {
  test(`me (${theme}) matches v5 item by item`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/me', theme });

    const items = await meItems(page);
    await expectItemParity(page, 'me', theme, items, { maxPct: MAX_PCT });
    expect(errors, `me (${theme}) console errors`).toEqual([]);
  });

  test(`settings (${theme}) matches v5 item by item`, async ({ page }) => {
    const errors = watchErrors(page);
    await openParityScreen(page, { path: '/settings', theme });

    const items = await settingsItems(page);
    await expectItemParity(page, 'settings', theme, items, { maxPct: MAX_PCT });

    // 登出 lives below the fold; scroll first, then compare just that item.
    await expectLogoutParity(page, theme);

    expect(errors, `settings (${theme}) console errors`).toEqual([]);
  });
}
