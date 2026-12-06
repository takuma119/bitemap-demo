/**
 * WP2.6 parity: the dice result card (light + dark) and the night sheet's
 * chrome against the v5 harness. `places.dice` and `places.nearby` are stubbed
 * so the app shows exactly the prototype's content; the map is never compared.
 */
import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

import { PARITY_ME_POSITION, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem } from '../lib/parity-data';

const NIGHT_MS = Date.parse('2026-12-07T23:40:00+08:00');

const DICE_PLACE = {
  id: '11111111-1111-7111-8111-111111111111',
  name: '拉麵職人',
  category: 'ramen',
  lat: PARITY_ME_POSITION.lat,
  lng: PARITY_ME_POSITION.lng,
  open: true,
  closesAt: '21:00',
  opensNext: null,
  walkMin: 4,
  distanceM: 320,
  priceMin: 150,
  priceMax: 250,
  revisit: { rate: 0.86, visitors: 52 },
  rating: 4.5,
  ratingCount: 812,
  topTag: null,
  social: null,
  score: 0.7,
};

function placeSummary(
  id: string,
  name: string,
  category: string,
  closesAt: string,
  walkMin: number,
  distanceM: number,
) {
  return {
    id,
    name,
    category,
    lat: PARITY_ME_POSITION.lat,
    lng: PARITY_ME_POSITION.lng,
    open: true,
    closesAt,
    opensNext: null,
    walkMin,
    distanceM,
    priceMin: 50,
    priceMax: 80,
    revisit: null,
    rating: 4.5,
    ratingCount: 100,
    topTag: null,
    social: null,
    score: 0.5,
  };
}

/** v5's night sheet: 夜市豆花 至 24:00 · 步行 7 分 and 12 open places. */
const NIGHT_ITEMS = [
  placeSummary('22222222-2222-7222-8222-222222222222', '夜市豆花', 'dessert', '24:00', 7, 500),
  ...Array.from({ length: 11 }, (_, index) =>
    placeSummary(
      `33333333-3333-7333-8333-${String(index).padStart(12, '0')}`,
      `深夜小店 ${index + 1}`,
      'noodles',
      '23:50',
      5,
      400 + index,
    ),
  ),
];

/** Fulfil a tRPC response in the shape the app's link expects. */
async function fulfillTrpc(route: Route, data: unknown): Promise<void> {
  const batched = new URL(route.request().url()).searchParams.get('batch') === '1';
  const body = batched ? [{ result: { data } }] : { result: { data } };
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function stubDice(page: Page): Promise<void> {
  await page.route('**/api/trpc/places.dice**', async (route) => {
    await fulfillTrpc(route, { place: DICE_PLACE, poolSize: 5, widened: false });
  });
}

async function stubNight(page: Page): Promise<void> {
  await page.route('**/api/trpc/places.nearby**', async (route) => {
    await fulfillTrpc(route, { items: NIGHT_ITEMS, nextCursor: null });
  });
}

async function freezeForCapture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
    );
  });
  await page.addStyleTag({
    content: '*, *::before, *::after { caret-color: transparent !important; }',
  });
  await page.waitForTimeout(200);
}

for (const theme of ['light', 'dark'] as const) {
  test(`dice result card (${theme}) matches v5`, async ({ page }) => {
    await stubDice(page);
    await openParityScreen(page, { path: '/map-dice', theme });

    const card = page.locator('.bm-dice-card');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await freezeForCapture(page);

    const items: ParityItem[] = [{ name: 'dice-card', app: card, v5: '.modal.bot.dice-card' }];
    const results = await expectItemParity(page, 'map-dice', theme, items);
    console.log(`PARITY map-dice ${theme}: card ${results['dice-card']?.toFixed(2)}%`);
  });
}

test('night sheet (dark) matches v5', async ({ page }) => {
  await stubNight(page);
  await openParityScreen(page, { path: '/map-night', theme: 'dark' });

  // The sheet's clock comes from the page clock; re-enter at v5's 23:40.
  await page.clock.setFixedTime(new Date(NIGHT_MS));
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('.ng-pill')).toHaveText('23:40 · 宵夜', { timeout: 20_000 });
  await expect(page.locator('.ng-count')).toContainText('12');

  const row = page.locator('.bm-night-scroll .row').first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText('夜市豆花');
  await expect(row).toContainText('至 24:00');
  await freezeForCapture(page);

  const items: ParityItem[] = [
    { name: 'night-head', app: page.locator('.ng-head'), v5: '.ng-head' },
    { name: 'night-note', app: page.locator('.ng-note'), v5: '.ng-note' },
    { name: 'night-row', app: row, v5: '.sheet > .row' },
  ];
  const results = await expectItemParity(page, 'map-night', 'dark', items);
  console.log(
    `PARITY map-night dark: head ${results['night-head']?.toFixed(2)}% ` +
      `note ${results['night-note']?.toFixed(2)}% row ${results['night-row']?.toFixed(2)}%`,
  );
});
