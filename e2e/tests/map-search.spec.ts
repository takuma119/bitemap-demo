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

test('map search: 注音 results, the tip, recents and quick filters', async ({ page, context }) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);

  const userId = await onboardFreshUser(page, '0912 555 222', '小晴');
  await signIn(context, userId);

  const sessionLoaded = page.waitForResponse(
    (response) =>
      response.url().includes('/api/trpc/auth.session') && response.request().method() === 'GET',
  );
  await page.goto('/map-search');
  await sessionLoaded;

  // The signed-in recents section proves the session reached the screen.
  await expect(page.getByText('最近搜尋')).toBeVisible();

  const input = page.locator('.bm-search-input');
  await expect(input).toBeFocused();
  await input.fill('ㄋㄖㄇ');

  const placeRows = page.locator('.sheet.srch .rows.flat').first().getByRole('button');
  await expect(placeRows.first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('注音也找得到：ㄋㄖㄇ → 牛肉麵')).toBeVisible();

  const names = await placeRows.locator('.tx b').allTextContents();
  expect(names.length).toBeGreaterThan(0);
  let sawNonBeef = false;
  let beefCount = 0;
  for (const name of names) {
    if (name.includes('牛肉麵')) {
      expect(sawNonBeef, `${name} must rank before other hits`).toBe(false);
      beefCount += 1;
    } else {
      sawNonBeef = true;
    }
  }
  expect(beefCount).toBeGreaterThan(0);

  // Enter saves the query; clearing the input shows it in 最近搜尋.
  await input.press('Enter');
  await input.fill('');
  const recentChip = page.getByRole('button', { name: 'ㄋㄖㄇ', exact: true });
  await expect(recentChip).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect(page.getByRole('button', { name: 'ㄋㄖㄇ', exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // Its × deletes it, and the deletion survives a reload.
  await page.getByRole('button', { name: '刪除ㄋㄖㄇ', exact: true }).click();
  await expect(page.getByText('還沒有搜尋')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'ㄋㄖㄇ', exact: true })).not.toBeVisible();

  await page.reload();
  await expect(page.getByText('還沒有搜尋')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'ㄋㄖㄇ', exact: true })).not.toBeVisible();

  // The 宵夜 quick filter goes back to the map and persists in the filter store.
  await page.getByRole('button', { name: '宵夜' }).click();
  await expect(page).toHaveURL(/\/$/);
  const stored = await page.evaluate(() => sessionStorage.getItem('bm.mapFilters'));
  expect(stored).not.toBeNull();
  expect((JSON.parse(stored ?? '{}') as { quick?: string | null }).quick).toBe('late');

  expect(errors).toEqual([]);
});
