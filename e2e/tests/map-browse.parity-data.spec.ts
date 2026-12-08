/**
 * WP2.4 map-browse parity: map-home chrome, map-half's header/picks/list rows
 * and the map-place card against the v5 harness, light and dark. The map itself
 * is never compared: every item is a chrome element cropped by its own box.
 */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { PARITY_ME_POSITION, expectItemParity, openParityScreen } from '../lib/parity-data';
import type { ParityItem, Rect } from '../lib/parity-data';
import { stubTrpc } from '../lib/trpc-stub';

const THEMES = ['light', 'dark'] as const;
const V5_LIST_NAMES = [
  '拉麵職人',
  '阿嬤便當',
  '實踐路牛肉麵',
  '早安蛋餅屋',
  '巷口咖哩',
  '夜市豆花',
] as const;
const V5_PICK_NAMES = ['拉麵職人', '夜市豆花'] as const;

interface TrpcBody<T> {
  result?: { data?: T };
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/**
 * The parity-data screens all sign in as the same user, and the server accepts
 * one presence fix per 5 s per user (`PRESENCE_UPDATE_MIN_INTERVAL_MS`). Opening
 * two screens in quick succession therefore makes the second mount's
 * `presence.update` fail with a deliberate 429, which Chrome logs as a console
 * error; the parity screens never read the response, so answer it locally.
 */
async function stubPresence(page: Page): Promise<void> {
  await stubTrpc(page, 'presence.update', { townId: null, inTown: false });
}

async function trpcQuery<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcBody<T>;
  if (body.result?.data === undefined) throw new Error(`${path} returned no result data`);
  return body.result.data;
}

/**
 * Masks over a rounded element's corner wedges. The item crops show the map
 * behind the pill/card's rounded corners, and the app's real map never equals
 * the prototype's photo; masking a small corner square keeps the chrome and
 * hides only that leak.
 */
function roundedCorners(width: number, height: number, size: number, topOnly = false): Rect[] {
  const masks: Rect[] = [
    { x: 0, y: 0, width: size, height: size },
    { x: width - size, y: 0, width: size, height: size },
  ];
  if (!topOnly) {
    masks.push(
      { x: 0, y: height - size, width: size, height: size },
      { x: width - size, y: height - size, width: size, height: size },
    );
  }
  return masks;
}

/** A mask around `element`, relative to `frame` and padded a little. */
async function maskAround(frame: Locator, element: Locator): Promise<Rect> {
  const frameBox = await frame.boundingBox();
  const box = await element.boundingBox();
  if (frameBox === null || box === null) {
    throw new Error('parity mask element is not rendered');
  }
  return {
    x: Math.max(0, box.x - frameBox.x - 2),
    y: Math.max(0, box.y - frameBox.y - 2),
    width: box.width + 4,
    height: box.height + 4,
  };
}

async function ramenId(page: Page): Promise<string> {
  const nearby = await trpcQuery<{ items: { id: string; name: string }[] }>(page, 'places.nearby', {
    lat: PARITY_ME_POSITION.lat,
    lng: PARITY_ME_POSITION.lng,
    radiusM: 1500,
  });
  const ramen = nearby.items.find((item) => item.name === '拉麵職人');
  if (ramen === undefined) throw new Error('parity world has no 拉麵職人');
  return ramen.id;
}

for (const theme of THEMES) {
  test(`map-home chrome (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await stubPresence(page);
    await openParityScreen(page, { path: '/', theme });

    const mePill = page.locator('.me-pill');
    await expect(mePill).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.sheet .srow')).toBeVisible();

    const bell = page.locator('.bm-bell');
    const visibility = page.locator('button.pill.sky');
    const intent = page.locator('button.pill.coral');
    const locate = page.locator('.bm-locate');
    const sheet = page.locator('.sheet');
    const boxes = await Promise.all([
      mePill.boundingBox(),
      bell.boundingBox(),
      visibility.boundingBox(),
      intent.boundingBox(),
      locate.boundingBox(),
      sheet.boundingBox(),
    ]);
    const [meBox, bellBox, visibilityBox, intentBox, locateBox, sheetBox] = boxes;
    if (
      meBox === null ||
      bellBox === null ||
      visibilityBox === null ||
      intentBox === null ||
      locateBox === null ||
      sheetBox === null
    ) {
      throw new Error('map-home chrome not rendered');
    }

    // The parity seed has no unread notification, so the bell renders without
    // v5's dot; mask that corner rather than fake an unread row. Every rounded
    // item also gets small corner masks for the map peeking through.
    const items: ParityItem[] = [
      {
        name: 'me-pill',
        app: mePill,
        v5: 'button.me-pill',
        masks: roundedCorners(meBox.width, meBox.height, 10),
      },
      {
        name: 'bell',
        app: bell,
        v5: 'button.rb[aria-label="通知"]',
        masks: [
          { x: 26, y: 0, width: 18, height: 18 },
          ...roundedCorners(bellBox.width, bellBox.height, 14),
        ],
      },
      {
        name: 'visibility',
        app: visibility,
        v5: 'button.pill.sky',
        masks: roundedCorners(visibilityBox.width, visibilityBox.height, 10),
      },
      {
        name: 'intent',
        app: intent,
        v5: 'button.pill.coral',
        masks: roundedCorners(intentBox.width, intentBox.height, 10),
      },
      {
        name: 'locate',
        app: locate,
        v5: 'button.rb[aria-label="回到我的位置"]',
        masks: roundedCorners(locateBox.width, locateBox.height, 14),
      },
      {
        name: 'sheet',
        app: sheet,
        v5: '.sheet',
        masks: roundedCorners(sheetBox.width, sheetBox.height, 30, true),
      },
    ];

    await expectItemParity(page, 'map-home', theme, items);
    expect(errors, 'map-home console errors').toEqual([]);
  });

  test(`map-half header, picks and rows (${theme}) match v5`, async ({ page }) => {
    // 16 scrolled full-page screenshots on software-rasterised WebGL, now that
    // the parity project also runs the dice/night screenshots; the shared
    // machine can put this well past the 30 s default and the old 60 s cap.
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    await stubPresence(page);
    await openParityScreen(page, { path: '/map-half', theme });

    const sheet = page.locator('.sheet.half');
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('午餐 · 依再訪率')).toBeVisible({ timeout: 15_000 });
    const rows = page.locator('.half-sc .rows.flat .row');
    await expect
      .poll(
        async () => {
          const names = await rows.locator('.tx > b').allTextContents();
          return V5_LIST_NAMES.every((name) => names.includes(name));
        },
        { timeout: 15_000 },
      )
      .toBe(true);
    await expect(page.locator('.picks .pick')).toHaveCount(4);

    // Compare only the header strip (handle + 今日精選 row) as one item; mask
    // everything below it (picks and list differ by formula and data).
    const title = page.locator('.sheet.half .sec-t');
    const sheetBox = await sheet.boundingBox();
    const titleBox = await title.boundingBox();
    if (sheetBox === null || titleBox === null) throw new Error('map-half header not rendered');
    const maskY = titleBox.y + titleBox.height - sheetBox.y + 2;
    const headerMask: Rect = {
      x: 0,
      y: maskY,
      width: sheetBox.width,
      height: Math.max(0, sheetBox.height - maskY),
    };

    const items: ParityItem[] = [
      {
        name: 'sheet-header',
        app: sheet,
        v5: '.sheet.half',
        masks: [headerMask, ...roundedCorners(sheetBox.width, sheetBox.height, 26, true)],
      },
      ...V5_PICK_NAMES.map((name): ParityItem => ({
        name: `pick-${name}`,
        app: page.locator('.picks .pick').filter({ hasText: name }),
        v5: `.picks .pick:has-text("${name}")`,
        // The row scrolls horizontally; the later cards sit off-screen.
        scroll: true,
      })),
      ...(await Promise.all(
        V5_LIST_NAMES.map(async (name): Promise<ParityItem> => {
          const app = page
            .locator('.half-sc .rows.flat .row')
            .filter({ has: page.locator('.tx > b', { hasText: name }) });
          if (name === '巷口咖哩') {
            // The parity world also holds WP4.4's decided deck meals at 巷口咖哩 12:10
            // (parity-meals-deck.ts), which v5's map-half didn't have; assert the line,
            // then hide it so the row's own layout is still compared.
            const social = app.locator('small.social');
            await expect(social).toHaveText(/^\s*4 人想約飯 12:10\s*$/);
            await social.evaluate((el) => {
              (el as HTMLElement).style.display = 'none';
            });
          }
          // The separator border adds 1 px and shifts the content down; the
          // app order differs from v5's, so trim it where each side has it.
          const bordered = await app.evaluate(
            (element) => Number.parseFloat(getComputedStyle(element).borderTopWidth) > 0,
          );
          return {
            name: `row-${name}`,
            app,
            v5: `.rows.flat .row:has-text("${name}")`,
            scroll: true,
            insetTop: { app: bordered ? 1 : 0, v5: name === '拉麵職人' ? 0 : 1 },
            // Rows sit at different subpixel phases in the two layouts.
            threshold: 0.15,
          };
        }),
      )),
    ];

    await expectItemParity(page, 'map-half', theme, items);
    expect(errors, 'map-half console errors').toEqual([]);
  });

  test(`map-place card (${theme}) matches v5`, async ({ page }) => {
    const errors = watchErrors(page);
    await stubPresence(page);
    const id = await ramenId(page);
    await openParityScreen(page, { path: `/map-place?id=${encodeURIComponent(id)}`, theme });

    const sheet = page.locator('.sheet.place');
    await expect(sheet).toBeVisible({ timeout: 15_000 });
    await expect(sheet.locator('.pl-hd .big-t')).toHaveText('拉麵職人');
    await expect(sheet.getByText('3 天前確認')).toBeVisible();

    // The walk tag and the rating line share one row; one mask covers both.
    const walkAndRating = sheet.locator('.pl-info > span').nth(1);
    const walkMask = await maskAround(sheet, walkAndRating);
    const thirdLabel = sheet.locator('.pl-ph .pl-photo').nth(2).locator('span').last();
    const thirdMask = await maskAround(sheet, thirdLabel);
    const sheetBox = await sheet.boundingBox();
    if (sheetBox === null) throw new Error('map-place sheet not rendered');
    const masks: Rect[] = [
      walkMask,
      thirdMask,
      ...roundedCorners(sheetBox.width, sheetBox.height, 26, true),
    ];

    await expectItemParity(page, 'map-place', theme, [
      { name: 'place-sheet', app: sheet, v5: '.sheet.place', masks },
    ]);
    expect(errors, 'map-place console errors').toEqual([]);
  });
}
