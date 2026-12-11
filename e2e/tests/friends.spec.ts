/**
 * WP3.5 好友與邀請 and 我的 QR: adding by @handle, by QR token and by exact
 * phone. Multi-user journeys use one browser context per user so the realtime
 * `friend` event reaches the waiting tab without a reload.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

function baseURL(): string {
  const base = test.info().project.use.baseURL;
  if (typeof base !== 'string') throw new Error('the chromium project needs a baseURL');
  return base;
}

/** A fresh context signed in through the dev route (DEV_AUTH=1). */
async function signIn(
  browser: Browser,
  handle: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: baseURL() });
  const response = await context.request.post('/api/dev/session', { data: { handle } });
  expect(response.ok(), `dev session ${handle} HTTP ${response.status()}`).toBe(true);
  const page = await context.newPage();
  await mockMapTiles(page);
  return { context, page };
}

/** Signs this browser context in through the dev route (DEV_AUTH=1). */
async function signInPage(page: Page, handle: string): Promise<void> {
  const response = await page.context().request.post('/api/dev/session', { data: { handle } });
  expect(response.ok(), `dev session ${handle} HTTP ${response.status()}`).toBe(true);
}

async function openFriends(page: Page): Promise<void> {
  await page.goto('/friends');
  await expect(page.locator('.ph-view[data-screen="friends"] .hd-t')).toHaveText('好友');
}

const SEARCH_PLACEHOLDER = '用 ID 或手機號碼找朋友';

async function search(page: Page, query: string): Promise<void> {
  // The screen drops an Enter until `auth.session` says onboarding is done;
  // the skeleton it gates is gone once the session (and the list) landed.
  await expect(page.locator('.bm-friend-skeleton')).toHaveCount(0, { timeout: 30_000 });
  const input = page.getByPlaceholder(SEARCH_PLACEHOLDER);
  await input.fill(query);
  await input.press('Enter');
}

/**
 * A real user with a profile and a phone (OTP + the onboarding mutations), so
 * an exact phone search can find them. Uses API calls only: no map, no noise.
 */
async function createPhoneUser(
  browser: Browser,
  phone: string,
  displayName: string,
): Promise<void> {
  const context = await browser.newContext({ baseURL: baseURL() });
  const origin = new URL(baseURL()).origin;
  const post = async (path: string, data: unknown): Promise<void> => {
    const response = await context.request.post(`/api/trpc/${path}`, {
      data,
      headers: { origin },
    });
    expect(response.ok(), `POST ${path} HTTP ${response.status()}`).toBe(true);
  };
  try {
    await post('auth.requestOtp', { phone });
    const dev = await context.request.get(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    expect(dev.ok(), 'dev OTP').toBe(true);
    const { code } = (await dev.json()) as { code?: string };
    expect(code).toMatch(/^\d{6}$/);
    await post('auth.verifyOtp', { phone, code });
    await post('me.setCreature', { displayName, species: 'pig', colour: 'orig' });
    await post('me.setTaste', { tags: [], budgetBand: 'any' });
    await post('me.setVisibility', { mode: 'anon' });
    await post('me.completeOnboarding', null);
  } finally {
    await context.close();
  }
}

test('a friend request accepted over the realtime stream adds both sides and opens the DM', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);

  // A (凱文) asks 想睡的珍奶 by handle. B is 想睡的珍奶 in a second context,
  // already on 好友. These personas are untouched by the other specs, so the
  // pair is never already friends on the shared mock DB.
  await signInPage(page, 'kaiwen');
  await page.goto('/friends');
  await expect(page.locator('.ph-view[data-screen="friends"] .hd-t')).toHaveText('好友');
  await search(page, '@zhennai');
  const result = page.locator('.bm-friend-result');
  await expect(result.locator('b')).toHaveText('想睡的珍奶');
  await expect(result).toContainText('@zhennai');
  await result.getByRole('button', { name: '加好友' }).click();
  await expect(result.getByRole('button', { name: '已送出' })).toBeDisabled();

  const { page: bPage } = await signIn(browser, 'zhennai');
  const bErrors = watchErrors(bPage);
  await openFriends(bPage);
  await bPage.getByRole('button', { name: /邀請/ }).click();
  const incoming = bPage.locator('.bm-friend-incoming');
  await expect(incoming).toContainText('凱文 想加你好友');
  await incoming.getByRole('button', { name: '接受' }).click();
  await bPage.getByRole('button', { name: '好友', exact: true }).click();
  await expect(bPage.locator('.ph-view[data-screen="friends"] .rows')).toContainText('凱文');

  // No reload on A: the friend event invalidates the list.
  await expect(page.locator('.ph-view[data-screen="friends"] .rows')).toContainText('想睡的珍奶');

  // The friend name opens the food card; the dedicated message button opens DM.
  await page
    .locator(
      '.ph-view[data-screen="friends"] .bm-friend-dm-button[aria-label="傳訊息給 想睡的珍奶"]',
    )
    .click();
  await expect(page).toHaveURL(/\/dm\?id=/);

  expect(errors, 'A console errors').toEqual([]);
  expect(bErrors, 'B console errors').toEqual([]);
});

test('a QR token adds the owner and lands the scanner on the friend list', async ({ browser }) => {
  test.setTimeout(120_000);
  const { context: cContext, page: cPage } = await signIn(browser, 'mia');
  await cContext.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cErrors = watchErrors(cPage);
  const { context: dContext, page: dPage } = await signIn(browser, 'danbing');
  const dErrors = watchErrors(dPage);

  await cPage.goto('/my-qr');
  const code = cPage.locator('[data-qr-url]');
  await expect(code).toBeVisible();
  const qrUrl = await code.getAttribute('data-qr-url');
  expect(qrUrl, 'the QR encodes an absolute URL').toMatch(/^https?:\/\/.+\/my-qr\?add=/);
  await expect(cPage.locator('.bm-qr-name')).toHaveText('Mia');
  await cPage.getByRole('button', { name: '複製' }).click();
  await expect(cPage.getByRole('status')).toHaveText('已複製 ID');

  // D opens the code: the add finishes, toasts and lands on 好友.
  await dPage.goto(qrUrl ?? '');
  await expect(dPage.locator('.bm-toast')).toHaveText('已和 Mia 成為好友');
  await expect(dPage).toHaveURL(/\/friends$/);
  await expect(dPage.locator('.ph-view[data-screen="friends"] .rows')).toContainText('Mia');

  // C reloads: the new friend is on the list.
  await openFriends(cPage);
  await expect(cPage.locator('.ph-view[data-screen="friends"] .rows')).toContainText('害羞的蛋餅');

  expect(cErrors, 'C console errors').toEqual([]);
  expect(dErrors, 'D console errors').toEqual([]);
  await cContext.close();
  await dContext.close();
});

test('exact phone search finds a user and a partial number does not', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);

  const phone = '0912 556 701';
  const displayName = '小芬';
  await createPhoneUser(browser, phone, displayName);

  // A new user's starter pack befriends azhe/xiaomei/mia/kaiwen, so search
  // from 害羞的蛋餅, who is not one of them, to see the add button.
  await signInPage(page, 'danbing');
  await page.goto('/friends');
  await expect(page.locator('.ph-view[data-screen="friends"] .hd-t')).toHaveText('好友');

  await search(page, phone);
  const result = page.locator('.bm-friend-result');
  await expect(result.locator('b')).toHaveText(displayName);
  await expect(result.getByRole('button', { name: '加好友' })).toBeVisible();

  await search(page, '0912 556');
  await expect(page.getByText('找不到這個 ID 或手機號碼')).toBeVisible();
  await expect(page.locator('.bm-friend-result')).toHaveCount(0);

  expect(errors, 'console errors').toEqual([]);
});
