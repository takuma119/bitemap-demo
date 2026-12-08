/**
 * WP5.1 parity: `map-nav` turn card and bottom sheet (light + dark) against
 * `design/v5-shots/map-nav.{light,dark}.png`. The map is never compared;
 * `meals.get`, `nav.route` and `demo.get` are stubbed to match v5's content.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { PARITY_ME_POSITION, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem } from '../lib/parity-data';
import { proceduresFromUrl, spliceResult } from '../lib/trpc-stub';

const NAV_NOW_MS = Date.parse('2026-12-08T12:20:00+08:00');
const PLACE_ID = '11111111-1111-7111-8111-111111111111';
const MEAL_ID = '22222222-2222-7222-8222-222222222222';
const CONV_ID = '33333333-3333-7333-8333-333333333333';

const DEST = {
  lat: PARITY_ME_POSITION.lat + 0.002,
  lng: PARITY_ME_POSITION.lng + 0.001,
};

const CORNER = {
  lat: PARITY_ME_POSITION.lat,
  lng: PARITY_ME_POSITION.lng + 0.0008,
};

const ROUTE_STUB = {
  coords: [PARITY_ME_POSITION, CORNER, DEST],
  distanceM: 300,
  durationS: 240,
  steps: [
    {
      maneuver: 'depart',
      modifier: null,
      street: '實踐路',
      distanceM: 80,
      durationS: 64,
      location: PARITY_ME_POSITION,
      textZh: '出發',
    },
    {
      maneuver: 'turn',
      modifier: 'right',
      street: '中北路',
      distanceM: 220,
      durationS: 176,
      location: CORNER,
      textZh: '右轉 中北路',
    },
    {
      maneuver: 'arrive',
      modifier: null,
      street: null,
      distanceM: 0,
      durationS: 0,
      location: DEST,
      textZh: '抵達 拉麵職人',
    },
  ],
  fallback: false,
};

const MEAL_STUB = {
  id: MEAL_ID,
  conversationId: CONV_ID,
  title: '午餐約飯',
  mode: 'fixed',
  state: 'decided',
  visibility: 'private',
  meetAt: NAV_NOW_MS + 10 * 60_000,
  round: 1,
  version: 2,
  maxMembers: 6,
  hostRef: 'm1',
  meRef: 'm1',
  isHost: true,
  place: {
    id: PLACE_ID,
    name: '拉麵職人',
    category: 'ramen',
    lat: DEST.lat,
    lng: DEST.lng,
    walkMin: 4,
    priceMin: 150,
    priceMax: 250,
    rating: 4.5,
  },
  members: [
    {
      ref: 'm2',
      kind: 'user',
      name: '小美',
      species: 'pudding',
      colour: 'orig',
      hat: null,
      acc: null,
      me: false,
      isHost: false,
      etaMin: 3,
      etaAt: NAV_NOW_MS,
      arrivedAt: null,
    },
    {
      ref: 'm3',
      kind: 'user',
      name: '阿哲',
      species: 'taro',
      colour: 'orig',
      hat: null,
      acc: null,
      me: false,
      isHost: false,
      etaMin: null,
      etaAt: null,
      arrivedAt: NAV_NOW_MS - 60_000,
    },
  ],
  serverNow: NAV_NOW_MS,
};

const DEMO_STUB = {
  available: true,
  on: true,
  lat: PARITY_ME_POSITION.lat,
  lng: PARITY_ME_POSITION.lng,
  spotName: '校門口',
  clockSpeed: 1,
  spots: [],
};

const STUBS: Record<string, unknown> = {
  'meals.get': MEAL_STUB,
  'nav.route': ROUTE_STUB,
  'demo.get': DEMO_STUB,
  'meals.setEta': { ok: true },
};

async function stubNav(page: Page): Promise<void> {
  await page.route('**/api/trpc/**', async (route) => {
    const procedures = proceduresFromUrl(route.request().url());
    const matched = procedures
      .map((name, index) => (name in STUBS ? { name, index } : null))
      .filter((entry): entry is { name: string; index: number } => entry !== null);
    if (matched.length === 0) {
      await route.fallback();
      return;
    }
    const batched = new URL(route.request().url()).searchParams.get('batch') === '1';
    if (matched.length === procedures.length) {
      const body = batched
        ? matched.map(({ name }) => ({ result: { data: STUBS[name] } }))
        : { result: { data: STUBS[matched[0]!.name] } };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
      return;
    }
    const response = await route.fetch();
    let body: unknown = await response.json();
    for (const { name, index } of matched) {
      body = spliceResult(body, index, STUBS[name]);
    }
    await route.fulfill({ response, body: JSON.stringify(body) });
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
  test(`map-nav (${theme}) matches v5`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(NAV_NOW_MS));
    await stubNav(page);
    await openParityScreen(page, {
      path: `/map-nav?meal=${MEAL_ID}`,
      theme,
    });

    const card = page.locator('.navcard');
    const sheet = page.locator('.sheet.nav2');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('nav-turn-title')).toHaveText('右轉 中北路', {
      timeout: 15_000,
    });
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    await freezeForCapture(page);

    const items: ParityItem[] = [
      { name: 'nav-card', app: card, v5: '.navcard' },
      { name: 'nav-sheet', app: sheet, v5: '.sheet.nav2' },
    ];
    const results = await expectItemParity(page, 'map-nav', theme, items);
    console.log(
      `PARITY map-nav ${theme}: card ${results['nav-card']?.toFixed(2)}% ` +
        `sheet ${results['nav-sheet']?.toFixed(2)}%`,
    );
  });
}
