/**
 * WP2.4 map-browse journeys on the mock-world e2e instance: the chips filter
 * labels and the nearby list, a favourite survives a reload, and a place
 * report goes out with a toast and a successful mutation.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');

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

async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcData<T>;
  return body.result.data;
}

/** OTP sign-up plus the onboarding mutations (as me-account.spec.ts does). */
async function onboardFreshUser(page: Page, phone: string, name: string): Promise<string> {
  await page.goto('/');
  await trpcPost(page, 'auth.requestOtp', { phone });

  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  await trpcPost(page, 'auth.verifyOtp', { phone, code: dev.code });
  const session = await trpcGet<{ userId: string; onboardingDone: boolean }>(page, 'auth.session');
  expect(session.onboardingDone).toBe(false);

  await trpcPost(page, 'me.setCreature', { displayName: name, species: 'pig', colour: 'orig' });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  return session.userId;
}

async function showAllLabels(page: Page): Promise<void> {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'bm.mapFilters',
      JSON.stringify({ openNow: false, cuisines: [], quick: null }),
    );
  });
}

async function labelNames(page: Page): Promise<string[]> {
  return page
    .locator('.lbl')
    .evaluateAll((labels) => labels.map((label) => label.textContent?.trim() ?? ''));
}

async function openFirstPlace(page: Page): Promise<string> {
  const label = page.locator('.lbl').first();
  await expect(label).toBeVisible({ timeout: 15_000 });
  // Let the initial camera ease settle; its moveend re-creates the markers.
  await page.waitForTimeout(900);
  await label.click();
  await expect(page).toHaveURL(/\/map-place\?id=/);
  const id = new URL(page.url()).searchParams.get('id');
  expect(id).toBeTruthy();
  await expect(page.locator('.sheet.place .pl-hd .big-t')).toBeVisible({ timeout: 10_000 });
  return id ?? '';
}

test('chips filter the map labels and the nearby list, and clearing widens them', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await page.clock.setFixedTime(NOON);

  await page.goto('/');
  const openNowChip = page.getByRole('button', { name: '營業中' });
  await expect(openNowChip).toBeVisible({ timeout: 15_000 });
  // Switch 營業中 off first: late at night the default filter can leave no
  // open places, and this test needs labels to appear before it narrows them.
  await openNowChip.click();
  await expect(page.locator('.lbl').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(900);

  // WP3.1 removed the WP2.3 placeholder pins (and the 阿哲 fixture marker).
  await expect(page.getByText('阿哲', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: '拉麵', exact: true }).click();

  const forMap = await trpcGet<{
    town: { centerLat: number; centerLng: number } | null;
    items: { name: string }[];
  }>(page, 'places.forMap', { limit: 200, filters: { cuisines: ['ramen'] } });
  const ramenNames = new Set(forMap.items.map((item) => item.name));
  expect(ramenNames.size).toBeGreaterThan(0);

  await expect
    .poll(
      async () => {
        const names = await labelNames(page);
        return names.length > 0 && names.every((name) => ramenNames.has(name));
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  const ramenOnly = (await labelNames(page)).length;

  await page.getByRole('button', { name: '附近店家' }).click();
  await expect(page.locator('.sheet.half .rows.flat .row').first()).toBeVisible({
    timeout: 15_000,
  });

  const town = forMap.town;
  expect(town).not.toBeNull();
  const nearby = await trpcGet<{ items: { name: string }[] }>(page, 'places.nearby', {
    lat: town?.centerLat,
    lng: town?.centerLng,
    radiusM: 1500,
    cuisines: ['ramen'],
  });
  const nearRamen = new Set(nearby.items.map((item) => item.name));
  const rowNames = await page.locator('.half-sc .rows.flat .row .tx > b').allTextContents();
  expect(rowNames.length).toBeGreaterThan(0);
  expect(rowNames.every((name) => nearRamen.has(name))).toBe(true);

  await page.getByRole('button', { name: '收合' }).click();
  await expect(page.locator('.lbl').first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: '拉麵', exact: true }).click();
  await expect
    .poll(async () => (await labelNames(page)).length, { timeout: 15_000 })
    .toBeGreaterThan(ramenOnly);

  expect(errors).toEqual([]);
});

test('a favourite stays on after a reload', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await showAllLabels(page);
  await page.clock.setFixedTime(NOON);

  await onboardFreshUser(page, '0912 555 401', '小晴');
  await page.goto('/');

  const id = await openFirstPlace(page);
  const bookmark = page.getByRole('button', { name: '收藏' });
  await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
  await bookmark.click();
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sheet.place .pl-hd .big-t')).toBeVisible({ timeout: 10_000 });
  const after = page.getByRole('button', { name: '收藏' });
  await expect(after).toHaveAttribute('aria-pressed', 'true');

  const detail = await trpcGet<{ favourite: boolean }>(page, 'places.get', { id });
  expect(detail.favourite).toBe(true);

  expect(errors).toEqual([]);
});

test('a place report sends a note and shows the thank-you toast', async ({ page }) => {
  const errors = watchErrors(page);
  await mockMapTiles(page);
  await showAllLabels(page);
  await page.clock.setFixedTime(NOON);

  await onboardFreshUser(page, '0912 555 402', '小晴');
  await page.goto('/');

  await openFirstPlace(page);

  await page.getByRole('button', { name: '時間不對' }).click();
  const dialog = page.locator('.bm-report');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: '時間不對' }).click();
  await dialog.locator('textarea').fill('今天去發現鐵門拉下來了');

  const reportResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/api/trpc/places.report') && response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: '送出' }).click();

  const response = await reportResponse;
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as
    { result?: { data?: { ok?: boolean } } } | { result?: { data?: { ok?: boolean } } }[];
  const first = Array.isArray(body) ? body[0] : body;
  expect(first?.result?.data?.ok).toBe(true);

  await expect(page.getByText('謝謝回報，我們會看看')).toBeVisible();
  await expect(dialog).toBeHidden();

  expect(errors).toEqual([]);
});
