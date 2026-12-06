/**
 * WP2.2 contribution journeys: A long-presses to add a place, B sees it live
 * over SSE and finds it in search, a second attempt asks 「是這家嗎？」, A edits
 * hours and reverts, and 營業時間正確 confirms a mock place's hours.
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');
// 校門口, where the mock world and the geolocation fix are.
const SCHOOL = { latitude: 24.957228, longitude: 121.240428 };
const WHEEL_ROW_HEIGHT = 36;

interface TrpcData<T> {
  result: { data: T };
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
 * Presence is throttled per user; reloading map screens quickly would make the
 * second mount's `presence.update` a deliberate 429 that Chrome logs. Answer
 * it locally, exactly as the parity specs do.
 */
async function stubPresence(page: Page): Promise<void> {
  await page.route('**/api/trpc/presence.update**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ result: { data: { townId: null, inTown: false } } }),
    });
  });
}

async function signIn(context: BrowserContext, handle: string): Promise<void> {
  const response = await context.request.post('/api/dev/session', { data: { handle } });
  expect(response.ok(), `dev session ${handle} HTTP ${response.status()}`).toBe(true);
}

function newContext(browser: import('@playwright/test').Browser, baseURL: string) {
  return browser.newContext({
    baseURL,
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  });
}

function projectBaseURL(): string {
  const baseURL = test.info().project.use.baseURL;
  if (baseURL === undefined) throw new Error('the contrib project needs a baseURL');
  return baseURL;
}

async function prepare(page: Page): Promise<void> {
  await stubPresence(page);
  await page.clock.setFixedTime(NOON);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ ...SCHOOL, accuracy: 10 });
}

/** Holds a single pointer on the map until the add-place pill appears. */
async function longPressMap(page: Page): Promise<void> {
  const box = await page.locator('.bm-map-canvas').boundingBox();
  if (box === null) throw new Error('map canvas not rendered');
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.35;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  const add = page.getByRole('button', { name: '在這裡新增店家' });
  await expect(add).toBeVisible({ timeout: 5000 });
  await add.click();
  await expect(page).toHaveURL(/\/place-new\?/);
}

/** Snaps one wheel column to a row, as a finger would after settling. */
async function setWheel(page: Page, wheelId: string, column: number, index: number): Promise<void> {
  await page.locator(`#${wheelId} .wh-col[data-col="${column}"]`).evaluate((element, top) => {
    element.scrollTop = top;
    element.dispatchEvent(new Event('scroll', { bubbles: true }));
  }, index * WHEEL_ROW_HEIGHT);
  await page.waitForTimeout(140);
}

function cardWithText(page: Page, text: string) {
  return page.locator('.card').filter({ hasText: text });
}

/** Same-origin tRPC mutation (mutations need an Origin header). */
async function trpcMutate<T>(page: Page, path: string, input: unknown): Promise<T> {
  const result = await page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/api/trpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return { status: response.status, body: (await response.json()) as unknown };
    },
    { path, input },
  );
  expect(result.status, `POST ${path}`).toBe(200);
  return (result.body as TrpcData<T>).result.data;
}

test('add, live label, duplicate, hours edit and revert', async ({ browser }) => {
  test.setTimeout(240_000);
  const baseURL = projectBaseURL();
  const contextA = await newContext(browser, baseURL);
  const contextB = await newContext(browser, baseURL);
  await mockMapTiles(contextA);
  await mockMapTiles(contextB);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const errorsA = watchErrors(pageA);
  const errorsB = watchErrors(pageB);
  await prepare(pageA);
  await prepare(pageB);
  await signIn(contextA, 'azhe');
  await signIn(contextB, 'mia');

  await pageA.goto('/');
  await pageB.goto('/');
  await expect(pageA.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });
  await expect(pageB.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });
  await pageA.waitForTimeout(900);
  await pageB.waitForTimeout(900);

  // A: long-press → add 測試小吃, 小吃, every day 11:00–20:00.
  await longPressMap(pageA);
  await expect(pageA.getByRole('dialog', { name: '新增店家' })).toBeVisible();
  await pageA.locator('#pn-name').fill('測試小吃');
  await cardWithText(pageA, '吃什麼').getByRole('button', { name: '小吃', exact: true }).click();
  await cardWithText(pageA, '營業時間').getByRole('button', { name: '設定' }).click();
  await pageA.getByRole('button', { name: '每天一樣' }).click();
  await pageA.locator('[data-weekday="0"] .bm-hours-val').click();
  await expect(pageA.getByRole('dialog', { name: '營業時間' })).toBeVisible();
  await setWheel(pageA, 'bm-hours-close', 0, 20);
  await pageA
    .getByRole('dialog', { name: '營業時間' })
    .getByRole('button', { name: '儲存' })
    .click();
  await expect(pageA.locator('[data-weekday="0"] .bm-hours-val')).toHaveText('11:00–20:00');
  await pageA.getByRole('button', { name: '新增', exact: true }).click();

  await expect(pageA).toHaveURL(/\/map-place\?id=/);
  await expect(pageA.locator('.sheet.place .pl-hd .big-t')).toHaveText('測試小吃');
  await expect(pageA.locator('.bm-contrib').getByText('由阿哲新增')).toBeVisible();
  const placeId = new URL(pageA.url()).searchParams.get('id');
  expect(placeId).toBeTruthy();

  // B sees the label from the SSE invalidation, without reloading.
  await expect(pageB.locator('.lbl').filter({ hasText: '測試小吃' })).toBeVisible({
    timeout: 10_000,
  });

  // B's search lists it immediately.
  await pageB.goto('/map-search');
  await pageB.locator('.bm-search-input').fill('測試小吃');
  await expect(
    pageB.locator('.sheet.srch .rows.flat .row').filter({ hasText: '測試小吃' }).first(),
  ).toBeVisible({ timeout: 10_000 });

  // A: the same name at the same point asks 「是這家嗎？」.
  await pageA.goto('/');
  await expect(pageA.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });
  await pageA.waitForTimeout(900);
  await longPressMap(pageA);
  await pageA.locator('#pn-name').fill('測試小吃');
  await cardWithText(pageA, '吃什麼').getByRole('button', { name: '小吃', exact: true }).click();
  await pageA.getByRole('button', { name: '新增', exact: true }).click();
  const duplicate = pageA.getByRole('dialog', { name: '是這家嗎？' });
  await expect(duplicate).toBeVisible({ timeout: 10_000 });
  await expect(duplicate.getByText('測試小吃')).toBeVisible();
  await pageA.locator('.scrim').click({ position: { x: 6, y: 6 } });

  // A edits the hours to 10:00–21:00 and the card shows today's confirmation.
  await pageA.goto(`/map-place?id=${encodeURIComponent(placeId ?? '')}`);
  await expect(pageA.locator('.sheet.place .pl-hd .big-t')).toHaveText('測試小吃');
  await pageA.getByRole('button', { name: '編輯資訊' }).click();
  await expect(pageA).toHaveURL(/\/place-edit\?id=/);
  await expect(pageA.locator('#pe-name')).toHaveValue('測試小吃');
  await pageA.getByRole('button', { name: '每天一樣' }).click();
  await pageA.locator('[data-weekday="0"] .bm-hours-val').click();
  await setWheel(pageA, 'bm-hours-open', 0, 10);
  await setWheel(pageA, 'bm-hours-close', 0, 21);
  await pageA
    .getByRole('dialog', { name: '營業時間' })
    .getByRole('button', { name: '儲存' })
    .click();
  await pageA.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(pageA).toHaveURL(/\/map-place\?id=/);
  await expect(pageA.locator('.pl-info')).toContainText('營業時間 · 今天確認', {
    timeout: 10_000,
  });
  await expect(pageA.locator('.pl-info')).toContainText('到 21:00', { timeout: 10_000 });

  // A reverts the hours edit from 最近修改; the card closes at 20:00 again.
  await pageA.getByRole('button', { name: '編輯資訊' }).click();
  const historyRow = pageA.locator('.bm-history-row').filter({ hasText: '營業時間' });
  await expect(historyRow).toBeVisible({ timeout: 10_000 });
  await historyRow.getByRole('button', { name: '還原' }).click();
  await expect(pageA.getByText('已還原')).toBeVisible();
  await pageA.goto(`/map-place?id=${encodeURIComponent(placeId ?? '')}`);
  await expect(pageA.locator('.pl-info')).toContainText('到 20:00', { timeout: 10_000 });

  // 營業時間正確 on a mock place shows today's confirmation and the toast.
  const nearby = await pageA.request.get(
    `/api/trpc/places.nearby?input=${encodeURIComponent(
      JSON.stringify({ lat: SCHOOL.latitude, lng: SCHOOL.longitude, radiusM: 1500, limit: 50 }),
    )}`,
  );
  const nearbyBody = (await nearby.json()) as TrpcData<{ items: { id: string; name: string }[] }>;
  const mockPlace =
    nearbyBody.result.data.items.find((item) => item.name === '拉麵職人') ??
    nearbyBody.result.data.items[0];
  expect(mockPlace).toBeDefined();
  await pageA.goto(`/map-place?id=${encodeURIComponent(mockPlace?.id ?? '')}`);
  await expect(pageA.locator('.sheet.place .pl-hd .big-t')).toBeVisible({ timeout: 10_000 });
  await pageA.getByRole('button', { name: '營業時間正確' }).click();
  await expect(pageA.getByText('謝謝確認')).toBeVisible();
  await expect(pageA.locator('.pl-info')).toContainText('今天確認');

  expect(errorsA, 'console errors (A)').toEqual([]);
  expect(errorsB, 'console errors (B)').toEqual([]);
  await contextA.close();
  await contextB.close();
});

/** Every day the same hours, for the screenshot fixture. */
function everyDay(openHour: number, closeHour: number) {
  return Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    openMin: openHour * 60,
    closeMin: closeHour * 60,
  }));
}

/**
 * The contribution screens have no v5 reference, so capture their look (light
 * and dark) into `design/new-screens/` for review.
 */
test('reference screenshots for the contribution screens', async ({ browser }) => {
  test.setTimeout(180_000);
  const shots = fileURLToPath(new URL('../../design/new-screens/', import.meta.url));
  mkdirSync(shots, { recursive: true });
  const shot = async (page: Page, name: string) => {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${shots}${name}.png` });
  };

  const context = await newContext(browser, projectBaseURL());
  await mockMapTiles(context);
  const page = await context.newPage();
  await prepare(page);
  await signIn(context, 'xiaomei');
  await page.goto('/');
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 15_000 });

  const lat = 24.957;
  const lng = 121.2405;
  const created = await trpcMutate<{ kind: string; id: string }>(page, 'places.create', {
    name: '截圖示範小吃',
    category: 'snack',
    lat,
    lng,
    hours: everyDay(11, 20),
    force: true,
  });
  expect(created.kind).toBe('created');
  const placeId = created.id;
  await trpcMutate(page, 'places.edit', {
    id: placeId,
    changes: { hours: everyDay(10, 21) },
  });

  for (const theme of ['light', 'dark'] as const) {
    await page.goto(
      `/place-new?lat=${lat}&lng=${lng}&name=${encodeURIComponent('截圖示範小吃')}&theme=${theme}`,
    );
    await expect(page.getByRole('dialog', { name: '新增店家' })).toBeVisible({ timeout: 15_000 });
    await shot(page, `place-new-${theme}`);

    await cardWithText(page, '營業時間').getByRole('button', { name: '設定' }).click();
    await page.getByRole('button', { name: '每天一樣' }).click();
    await page.locator('[data-weekday="0"] .bm-hours-val').click();
    await expect(page.getByRole('dialog', { name: '營業時間' })).toBeVisible();
    await shot(page, `hours-editor-${theme}`);

    await page.goto(
      `/place-new?lat=${lat}&lng=${lng}&name=${encodeURIComponent('截圖示範小吃')}&theme=${theme}`,
    );
    await cardWithText(page, '吃什麼').getByRole('button', { name: '小吃', exact: true }).click();
    await page.getByRole('button', { name: '新增', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '是這家嗎？' })).toBeVisible({
      timeout: 10_000,
    });
    await shot(page, `duplicate-${theme}`);

    await page.goto(`/place-edit?id=${placeId}&theme=${theme}`);
    await expect(page.locator('#pe-name')).toHaveValue('截圖示範小吃', { timeout: 15_000 });
    await expect(page.locator('.bm-history-row').first()).toBeVisible({ timeout: 10_000 });
    await page.locator('.bm-history-row').first().scrollIntoViewIfNeeded();
    await shot(page, `place-edit-${theme}`);

    await page.goto(`/place-pin?id=${placeId}&lat=${lat}&lng=${lng}&theme=${theme}`);
    await expect(page.getByRole('dialog', { name: '調整位置' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    await shot(page, `place-pin-${theme}`);
  }

  await context.close();
});
