/**
 * WP5.3 成局 end-to-end journey on the shared presence instance:
 * Two strangers A and B share an open table at 拉麵職人; A arrives by GPS
 * (visit engine enter), B taps 我到了 in meal-chat within 150 m. Both see the
 * 成局 overlay with 「2 人都到了 · 拉麵職人」 and 「每人 +40 Bites」, each gains
 * +40 Bites, reload does not re-open the sheet, 存團照 downloads a PNG > 10 KB,
 * and both friends screens show the co-diner friend suggestion with 加好友.
 */
import { statSync } from 'node:fs';

import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test';

import { destination } from '../../packages/shared/src/geo';
import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
const MEET_STEP_MS = 5 * 60_000;
const CLOCK_STEP_MS = 45_000;

interface NearbyOutput {
  items: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface BitesSummary {
  balance: number;
}

interface Actor {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

let clock: APIRequestContext;
let day: DaytimeClock;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function openActor(browser: Browser): Promise<Actor> {
  const context = await browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  await day.pin(page);
  await mockMapTiles(page);
  return { context, page, errors: watchErrors(page) };
}

function isPresenceUpdate(response: { url(): string; request(): { method(): string } }): boolean {
  return (
    response.url().includes('/api/trpc/presence.update') && response.request().method() === 'POST'
  );
}

async function moveTo(
  page: Page,
  context: BrowserContext,
  point: { lat: number; lng: number },
): Promise<void> {
  const response = page.waitForResponse(
    (candidate) => isPresenceUpdate(candidate) && candidate.ok(),
    { timeout: 20_000 },
  );
  await context.setGeolocation({ latitude: point.lat, longitude: point.lng, accuracy: 10 });
  await response;
}

async function pickPlace(page: Page): Promise<NearbyOutput['items'][number]> {
  const nearby = await trpcGet<NearbyOutput>(page, 'places.nearby', {
    ...SCHOOL,
    radiusM: 1500,
    limit: 20,
  });
  const place = nearby.items.find((item) => item.name === '拉麵職人') ?? nearby.items[0];
  if (place === undefined) throw new Error('the seeded town has no nearby place');
  return place;
}

test.describe('WP5.3 chengju presence journey', () => {
  test.setTimeout(240_000);

  test.beforeAll(async () => {
    clock = await request.newContext();
    await resetPresence(clock);
    day = await startDaytimeClock(clock, PRESENCE_BASE_URL);
  });

  test.afterAll(async () => {
    try {
      await day.reset();
    } finally {
      await clock.dispose();
    }
  });

  test('GPS arrival + manual 我到了 fires 成局, awards +40 Bites, downloads PNG and suggests friend', async ({
    browser,
  }) => {
    const a = await openActor(browser);
    const b = await openActor(browser);
    const nameA = '成局阿明';
    const nameB = '成局小華';

    try {
      await onboardUser(a.page, nameA);
      await onboardUser(b.page, nameB);

      const place = await pickPlace(a.page);
      const meetAt = Math.ceil((day.nowMs + 15 * 60_000) / MEET_STEP_MS) * MEET_STEP_MS;
      const mealId = await createMeal(a.page, {
        meetAt,
        mode: 'fixed',
        placeId: place.id,
        openToNearby: true,
        approvalRequired: false,
      });

      // User B sends a presence fix within 150 m of P so open-table join & 我到了 succeed.
      const nearB = destination(place, 45, 30);
      await b.context.setGeolocation({ latitude: nearB.lat, longitude: nearB.lng, accuracy: 10 });
      await b.page.goto('/', { waitUntil: 'load' });
      await day.advance(CLOCK_STEP_MS);
      await moveTo(b.page, b.context, destination(place, 45, 25));

      await trpcPost(b.page, 'meals.ackTableRules', {});
      await trpcPost(b.page, 'meals.requestJoin', { id: mealId });

      const beforeA = await trpcGet<BitesSummary>(a.page, 'bites.summary');
      const beforeB = await trpcGet<BitesSummary>(b.page, 'bites.summary');

      // User A arrives at P via GPS + visit engine (same flow as stamp.presence.spec.ts).
      const startA = destination(place, 225, 250);
      await a.context.setGeolocation({ latitude: startA.lat, longitude: startA.lng, accuracy: 10 });
      await a.page.goto('/', { waitUntil: 'load' });
      await a.page.goto(`/map-nav?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
      await expect(a.page.getByTestId('nav-turn-title')).not.toHaveText('規劃路線中…', {
        timeout: 20_000,
      });

      await day.advance(CLOCK_STEP_MS);
      await moveTo(a.page, a.context, destination(place, 225, 120));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(a.page, a.context, destination(place, 225, 45));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(a.page, a.context, destination(place, 225, 44));
      await expect(a.page).toHaveURL(/\/map-arrive\?visit=/, { timeout: 20_000 });

      // User B opens meal-chat and taps 我到了 (already has a fix within 150 m of P).
      await b.page.goto(`/meal-chat?id=${encodeURIComponent(mealId)}`, { waitUntil: 'load' });
      await expect(b.page.locator('.ph-view[data-screen="meal-chat"]')).toBeVisible();
      await b.page.getByRole('button', { name: '我到了' }).click();

      // Both A and B see the 成局 overlay.
      for (const actor of [a, b]) {
        const modal = actor.page.locator('.modal.cj');
        await expect(modal).toBeVisible({ timeout: 20_000 });
        await expect(modal).toContainText(`2 人都到了 · ${place.name}`);
        await expect(modal).toContainText('每人 +40 Bites');
      }

      // Each user gained exactly +40 Bites.
      const afterA = await trpcGet<BitesSummary>(a.page, 'bites.summary');
      const afterB = await trpcGet<BitesSummary>(b.page, 'bites.summary');
      expect(afterA.balance - beforeA.balance).toBe(40);
      expect(afterB.balance - beforeB.balance).toBe(40);

      // 存團照 downloads a PNG > 10 KB.
      const downloadPromise = b.page.waitForEvent('download', { timeout: 15_000 });
      await b.page.locator('.modal.cj').getByRole('button', { name: '存團照' }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^bitemap-chengju-\d{8}\.png$/);
      const filePath = await download.path();
      expect(filePath).not.toBeNull();
      if (filePath !== null) {
        expect(statSync(filePath).size).toBeGreaterThan(10_240);
      }

      // After a reload (back on meal-chat), the sheet does NOT reappear.
      await a.page.goto(`/meal-chat?id=${encodeURIComponent(mealId)}`, { waitUntil: 'load' });
      await a.page.reload({ waitUntil: 'load' });
      await expect(a.page.locator('.ph-view[data-screen="meal-chat"]')).toBeVisible();
      await expect(a.page.locator('.modal.cj')).toHaveCount(0);

      // Assert co-diner friend suggestions via API first, then verify /friends UI.
      const suggestionsA = await trpcGet<{
        items: Array<{ user: { displayName: string }; placeName: string }>;
      }>(a.page, 'friends.suggestions');
      expect(
        suggestionsA.items.some(
          (item) => item.user.displayName === nameB && item.placeName === place.name,
        ),
      ).toBe(true);

      const suggestionsB = await trpcGet<{
        items: Array<{ user: { displayName: string }; placeName: string }>;
      }>(b.page, 'friends.suggestions');
      expect(
        suggestionsB.items.some(
          (item) => item.user.displayName === nameA && item.placeName === place.name,
        ),
      ).toBe(true);

      // Both friends screens show the co-diner suggestion with 加好友.
      await a.page.goto('/friends', { waitUntil: 'load' });
      const cardA = a.page
        .locator('.card, .row, li')
        .filter({ hasText: `你和 ${nameB} 一起吃了 ${place.name}` })
        .first();
      await expect(cardA).toBeVisible({ timeout: 15_000 });
      await expect(cardA.getByRole('button', { name: '加好友' })).toBeVisible();

      await b.page.goto('/friends', { waitUntil: 'load' });
      const cardB = b.page
        .locator('.card, .row, li')
        .filter({ hasText: `你和 ${nameA} 一起吃了 ${place.name}` })
        .first();
      await expect(cardB).toBeVisible({ timeout: 15_000 });
      await expect(cardB.getByRole('button', { name: '加好友' })).toBeVisible();

      expect(a.errors).toEqual([]);
      expect(b.errors).toEqual([]);
    } finally {
      await Promise.all([a.context.close(), b.context.close()]);
    }
  });
});
