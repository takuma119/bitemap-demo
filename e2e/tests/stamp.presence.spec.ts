/**
 * WP5.2 core stamp journey on the shared presence instance: a signed-in user
 * navigates to a seeded place, walks in with real `presence.update` fixes, the
 * arrival engine opens `map-arrive`, and advancing the server clock past the
 * three-minute dwell auto-stamps the visit → `stamp-dry` with +30 Bites and
 * the first-visit +20. The clock is global to the instance, so the project
 * runs one worker and this spec resets the offset in `afterAll`.
 */
import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';

import { destination } from '../../packages/shared/src/geo';
import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { onboardUser, trpcGet } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
/** The presence server rate-limits a fix to one per 5 s; the clock moves past it. */
const CLOCK_STEP_MS = 45_000;

interface NearbyOutput {
  items: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface BitesSummary {
  balance: number;
}

let clock: APIRequestContext;
let day: DaytimeClock;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/** A seeded place near 校門口; 拉麵職人 is the deterministic anchor. */
async function stampPlace(page: Page): Promise<NearbyOutput['items'][number]> {
  const nearby = await trpcGet<NearbyOutput>(page, 'places.nearby', {
    ...SCHOOL,
    radiusM: 1500,
    limit: 20,
  });
  const place = nearby.items.find((item) => item.name === '拉麵職人') ?? nearby.items[0];
  if (place === undefined) throw new Error('the seeded town has no nearby place');
  return place;
}

function isPresenceUpdate(response: { url(): string; request(): { method(): string } }): boolean {
  return (
    response.url().includes('/api/trpc/presence.update') && response.request().method() === 'POST'
  );
}

/** One `presence.update` round trip after moving the fake GPS. */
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

/** Nudges the point north by ~1 m so a new fix is born. */
function nudge(point: { lat: number; lng: number }): { lat: number; lng: number } {
  return { lat: point.lat + 0.000009, lng: point.lng };
}

test.describe('arrival → stamp journey', () => {
  test.setTimeout(240_000);

  test.beforeAll(async () => {
    clock = await request.newContext();
    await resetPresence(clock);
    // Night mode hides the map's social layer; keep the whole journey at noon.
    day = await startDaytimeClock(clock, PRESENCE_BASE_URL);
  });

  test.afterAll(async () => {
    try {
      await day.reset();
    } finally {
      await clock.dispose();
    }
  });

  test('walking to the destination auto-stamps after the dwell', async ({ browser }) => {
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
    const errors = watchErrors(page);

    try {
      await onboardUser(page, '蓋章阿明');
      const place = await stampPlace(page);
      const before = await trpcGet<BitesSummary>(page, 'bites.summary');

      // Start ~250 m southwest of the place and navigate there for real.
      const start = destination(place, 225, 250);
      await context.setGeolocation({ latitude: start.lat, longitude: start.lng, accuracy: 10 });
      await page.goto('/', { waitUntil: 'load' });
      await page.goto(`/map-nav?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
      await expect(page.getByTestId('nav-turn-title')).not.toHaveText('規劃路線中…', {
        timeout: 20_000,
      });

      // Walk in: the server needs two fixes inside 50 m spanning 5 s (nav).
      await day.advance(CLOCK_STEP_MS);
      await moveTo(page, context, destination(place, 225, 120));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(page, context, destination(place, 225, 45));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(page, context, destination(place, 225, 44));

      await expect(page).toHaveURL(/\/map-arrive\?visit=/, { timeout: 20_000 });
      await expect(page.getByText(`到了！${place.name}`)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('待滿 3 分鐘，自動蓋章')).toBeVisible();

      // Dwell: keep the fix fresh (< GAP_LIMIT) while the server clock advances.
      let point = destination(place, 225, 44);
      let reachedDry = false;
      for (let step = 0; step < 8 && !reachedDry; step += 1) {
        await day.advance(CLOCK_STEP_MS);
        point = nudge(point);
        await moveTo(page, context, point);
        reachedDry = /\/stamp-dry\?visit=/.test(page.url());
      }

      await expect(page).toHaveURL(/\/stamp-dry\?visit=/, { timeout: 20_000 });
      await expect(page.getByText('待滿 3 分鐘，自動幫你蓋好了')).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText('+30 Bites')).toBeVisible();
      await expect(page.getByText('第一次來 +20')).toBeVisible();

      const after = await trpcGet<BitesSummary>(page, 'bites.summary');
      expect(after.balance - before.balance).toBe(50);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
