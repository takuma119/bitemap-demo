/**
 * WP3.8 安全中心: contacts CRUD, 立刻隱身 with its 5 s undo (the map pill proves
 * both modes), and unblocking from 封鎖名單. Runs on the default mock-world
 * instance; the blocked person is a throwaway account created for this spec so
 * no other persona is touched.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { taipeiDaytime } from '../lib/daytime';
import { mockMapTiles } from '../lib/mock-tiles';

const HANDLE = 'mochi';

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

function safetyView(page: Page) {
  return page.locator('.ph-view[data-screen="safety"]');
}

function mapPill(page: Page) {
  return page.locator('button.pill.sky', { hasText: '誰看得到我' });
}

/** The stored visibility mode, read straight from the API so it costs no reload. */
async function privacyMode(page: Page): Promise<string | undefined> {
  const response = await page.request.get('/api/trpc/me.privacy');
  expect(response.ok(), `me.privacy HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as { result?: { data?: { mode?: string } } };
  return body.result?.data?.mode;
}

async function signIn(page: Page): Promise<void> {
  const response = await page.context().request.post('/api/dev/session', {
    data: { handle: HANDLE },
  });
  expect(response.ok(), `dev session ${HANDLE} HTTP ${response.status()}`).toBe(true);
}

/**
 * A fresh signed-in account for the block target. Uses API calls only; the
 * profile exists so 封鎖名單 can join it, and no other parity/mock row is used.
 */
async function createBlockTarget(browser: Browser, phone: string): Promise<string> {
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
    await post('me.setCreature', { displayName: '封鎖測試', species: 'pig', colour: 'orig' });
    await post('me.setTaste', { tags: [], budgetBand: 'any' });
    await post('me.setVisibility', { mode: 'anon' });
    await post('me.completeOnboarding', null);

    const who = await context.request.get('/api/trpc/me.whoami');
    expect(who.ok(), 'me.whoami').toBe(true);
    const body = (await who.json()) as { result?: { data?: { userId?: string } } };
    const userId = body.result?.data?.userId;
    if (userId === undefined) throw new Error('the block target has no user id');
    return userId;
  } finally {
    await context.close();
  }
}

async function blockUser(page: Page, userId: string): Promise<void> {
  const origin = new URL(baseURL()).origin;
  const response = await page.context().request.post('/api/trpc/safety.blocks.add', {
    data: { userId },
    headers: { origin },
  });
  expect(response.ok(), `safety.blocks.add HTTP ${response.status()}`).toBe(true);
}

test('safety contacts, go-invisible undo and unblock work', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await signIn(page);
  // The map pill lives on the daytime home sheet; at Taipei night the map
  // shows the night sheet instead. Pin each page to a weekday noon.
  const daytime = new Date(taipeiDaytime(Date.now()));
  await page.clock.setFixedTime(daytime);

  // The undo returns to the mode in force before 立刻隱身.
  await page.goto('/');
  await expect(mapPill(page)).toBeVisible();
  const previousLabel = await mapPill(page).textContent();
  if (previousLabel === null) throw new Error('the map pill has no label');
  const previousMode = await privacyMode(page);
  if (previousMode === undefined) throw new Error('me.privacy has no mode');

  // A second tab proves the hidden pill while the first keeps the undo toast.
  const watcher: BrowserContext = page.context();
  const watcherPage = await watcher.newPage();
  await mockMapTiles(watcherPage);
  await watcherPage.clock.setFixedTime(daytime);
  await watcherPage.goto('/');
  await expect(mapPill(watcherPage)).toHaveText(previousLabel);

  // The undo toast only lives GO_INVISIBLE_UNDO_MS: prove 隱身 through the API
  // and undo at once, so no reload has to happen before the 復原 click.
  await page.goto('/safety');
  await expect(safetyView(page).locator('.hd-t')).toHaveText('安全中心');
  await page.getByRole('button', { name: '立刻隱身' }).click();
  const undoToast = page.locator('.bm-undo-toast');
  await expect(undoToast).toContainText('已隱身，精確分享和想約飯都停了');
  await expect.poll(() => privacyMode(page)).toBe('hidden');

  await undoToast.getByRole('button', { name: '復原' }).click();
  await expect(undoToast).toHaveCount(0);
  await expect.poll(() => privacyMode(page)).toBe(previousMode);
  await watcherPage.reload();
  await expect(mapPill(watcherPage)).toHaveText(previousLabel);

  // The watcher does see 隱身. This second 立刻隱身 is restored through the API
  // afterwards, so the undo toast never has to survive a reload.
  await page.getByRole('button', { name: '立刻隱身' }).click();
  await expect(undoToast).toContainText('已隱身，精確分享和想約飯都停了');
  await watcherPage.reload();
  await expect(mapPill(watcherPage)).toHaveText('誰看得到我 · 隱身');
  const restore = await page.context().request.post('/api/trpc/me.setVisibility', {
    data: { mode: previousMode },
    headers: { origin: new URL(baseURL()).origin },
  });
  expect(restore.ok(), `me.setVisibility HTTP ${restore.status()}`).toBe(true);
  await watcherPage.close();

  // 安全聯絡人: add, edit, delete.
  await page.goto('/safety');
  await safetyView(page).locator('.sf-add').click();
  await expect(page).toHaveURL(/\/safety-contact$/);
  await page.getByPlaceholder('名字').fill('阿明');
  await page.getByPlaceholder('0912 345 678').fill('0912345678');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page).toHaveURL(/\/safety$/);
  const addedRow = safetyView(page).locator('.sf-row').filter({ hasText: '阿明' });
  await expect(addedRow).toBeVisible();
  await expect(addedRow.locator('small')).toHaveText('0912 345 678');

  await addedRow.getByRole('button', { name: '編輯' }).click();
  await expect(page).toHaveURL(/\/safety-contact\?id=/);
  await expect(page.getByPlaceholder('名字')).toHaveValue('阿明');
  await page.getByPlaceholder('名字').fill('阿明二');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page).toHaveURL(/\/safety$/);
  const editedRow = safetyView(page).locator('.sf-row').filter({ hasText: '阿明二' });
  await expect(editedRow).toBeVisible();

  await editedRow.getByRole('button', { name: '編輯' }).click();
  await page.getByRole('button', { name: '刪除' }).click();
  await expect(page).toHaveURL(/\/safety$/);
  await expect(safetyView(page).locator('.sf-row').filter({ hasText: '阿明二' })).toHaveCount(0);

  // 封鎖名單: a throwaway account is blocked through the same mutation the
  // report-block sheet calls, then unblocked through the screen.
  const targetId = await createBlockTarget(browser, '0912777001');
  await blockUser(page, targetId);
  await page.goto('/safety');
  await expect(safetyView(page).getByText('1 人 · 對方不會知道')).toBeVisible();
  await safetyView(page).getByRole('button', { name: '管理' }).click();
  await expect(page).toHaveURL(/\/safety\/blocks$/);
  const blockView = page.locator('.ph-view[data-screen="safety-blocks"]');
  const blockRow = blockView.locator('.row').filter({ hasText: '封鎖測試' });
  await expect(blockRow).toBeVisible();
  await blockRow.getByRole('button', { name: '解除封鎖' }).click();
  await page.locator('.bm-block-confirm').getByRole('button', { name: '解除封鎖' }).click();
  await expect(blockView.getByText('沒有封鎖任何人')).toBeVisible();

  expect(errors, 'safety console errors').toEqual([]);
});
