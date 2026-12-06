import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

interface TrpcData<T> {
  result: { data: T };
}

interface SessionData {
  userId: string;
  onboardingDone: boolean;
}

interface ExportBody {
  userId: string;
  tables: Record<string, unknown[]>;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function trpcPost(page: Page, path: string, input: unknown): Promise<unknown> {
  const response = await page.evaluate(
    async ({ path, input }) => {
      const result = await fetch(`/api/trpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body: unknown = await result.json();
      return { status: result.status, body };
    },
    { path, input },
  );
  expect(response.status, `POST ${path}`).toBe(200);
  return response.body;
}

async function trpcQuery<T>(page: Page, path: string): Promise<T> {
  const response = await page.evaluate(async (path) => {
    const result = await fetch(`/api/trpc/${path}`);
    return { status: result.status, body: (await result.json()) as unknown };
  }, path);
  expect(response.status, `GET ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

async function signIn(context: BrowserContext, userId: string): Promise<void> {
  const response = await context.request.post('/api/dev/session', { data: { userId } });
  expect(response.ok()).toBeTruthy();
}

/** OTP API sign-in + the onboarding mutations, leaving the browser signed in. */
async function onboardFreshUser(page: Page, phone: string, name: string): Promise<string> {
  await page.goto('/');
  await trpcPost(page, 'auth.requestOtp', { phone });

  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  const verified = await trpcPost(page, 'auth.verifyOtp', { phone, code: dev.code });
  expect((verified as TrpcData<{ isNew: boolean }>).result.data.isNew).toBe(true);

  const session = await trpcQuery<SessionData>(page, 'auth.session');
  expect(session.onboardingDone).toBe(false);

  await trpcPost(page, 'me.setCreature', {
    displayName: name,
    species: 'pig',
    colour: 'orig',
  });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  return session.userId;
}

test('me, profile edit, export, logout, legal pages and account deletion', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);

  const phone = '0912 555 111';
  const userId = await onboardFreshUser(page, phone, '小晴');
  await signIn(context, userId);

  // me shows the live name and level.
  await page.goto('/me');
  await expect(page.getByText('小晴', { exact: true })).toBeVisible();
  await expect(page.getByText(/Lv\.\d+ ·/)).toBeVisible();
  await expect(page.getByText(/@[a-z0-9_.]+/)).toBeVisible();

  // Edit name and handle; me reflects both.
  await page.goto('/profile-edit');
  const nameInput = page.locator('#pe-name');
  await expect(nameInput).toHaveValue('小晴');
  await nameInput.fill('阿晴');
  const handleInput = page.locator('#pe-handle');
  await handleInput.fill('qing_new');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.goto('/me');
  await expect(page.getByText('阿晴', { exact: true })).toBeVisible();
  await expect(page.getByText(/@qing_new/)).toBeVisible();

  // A handle another user already owns shows the conflict under the field.
  const takenPhone = '0912 555 222';
  const otherId = await onboardFreshUser(page, takenPhone, '阿哲');
  await trpcPost(page, 'me.update', { handle: 'taken_handle' });
  expect(otherId).not.toBe(userId);

  await signIn(context, userId);
  await page.goto('/profile-edit');
  const handleAgain = page.locator('#pe-handle');
  await expect(handleAgain).toHaveValue('qing_new');

  // The deliberate 409 logs exactly one resource error; every other console
  // error in the journey must stay at zero.
  const beforeConflict = errors.length;
  await handleAgain.fill('taken_handle');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page.getByText('這個 ID 已經有人用了')).toBeVisible();
  await expect.poll(() => errors.length - beforeConflict).toBe(1);
  const conflictErrors = errors.slice(beforeConflict);
  expect(conflictErrors[0]).toMatch(/409 \(Conflict\)/);
  errors.splice(beforeConflict, conflictErrors.length);

  // Export downloads JSON for this user with one profile row.
  await page.goto('/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /匯出我的資料/ }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const exported = JSON.parse(await readFile(downloadPath, 'utf8')) as ExportBody;
  expect(exported.userId).toBe(userId);
  expect(exported.tables.profiles).toHaveLength(1);

  // Log out returns to the phone step and clears the session.
  await page.getByRole('button', { name: '登出' }).click();
  await expect(page).toHaveURL(/\/onboard-phone$/);
  expect(await trpcQuery<SessionState>(page, 'auth.session')).toBeNull();

  // Both legal pages are clearly marked as drafts.
  await page.goto('/legal/privacy');
  await expect(page.getByText(/草稿 DRAFT · 尚未經法律審閱/)).toBeVisible();
  await page.goto('/legal/terms');
  await expect(page.getByText(/草稿 DRAFT · 尚未經法律審閱/)).toBeVisible();

  // Delete the account; the session does not come back after a reload.
  await signIn(context, userId);
  await page.goto('/delete-account');
  await page.locator('#del-confirm').fill('刪除');
  await page.getByRole('button', { name: '刪除帳號' }).click();
  await expect(page).toHaveURL(/\/onboard-phone$/);
  await page.reload();
  await expect(page).toHaveURL(/\/onboard-phone$/);
  expect(await trpcQuery<SessionState>(page, 'auth.session')).toBeNull();

  // The same phone signs up as a brand-new user and starts onboarding.
  await page.goto('/');
  await trpcPost(page, 'auth.requestOtp', { phone });
  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, phone);
  expect(dev.code).toMatch(/^\d{6}$/);
  const newUser = await trpcPost(page, 'auth.verifyOtp', { phone, code: dev.code });
  expect((newUser as TrpcData<{ isNew: boolean }>).result.data.isNew).toBe(true);
  const newSession = await trpcQuery<SessionData>(page, 'auth.session');
  expect(newSession.userId).not.toBe(userId);
  expect(newSession.onboardingDone).toBe(false);

  await page.goto('/');
  await expect(page).toHaveURL(/\/onboard-creature$/);

  expect(errors).toEqual([]);
});

type SessionState = SessionData | null;
