/**
 * WP5.8 place photos on the shared presence instance: a walker stamps a place
 * (`stamp-dry`), uploads a real image through the client helper, another user
 * sees it on the place card and reports it, and two more reports hide it for
 * everyone. The server clock is global, so `afterAll` resets it.
 */
import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test';

import { destination } from '../../packages/shared/src/geo';
import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { befriend, onboardUser, trpcGet, trpcPost } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

const SCHOOL = { lat: 24.957228, lng: 121.240428 } as const;
/** The presence server rate-limits a fix to one per 5 s; the clock moves past it. */
const CLOCK_STEP_MS = 45_000;

/** A 1×1 PNG; enough for sharp to decode and re-encode to WebP. */
const PHOTO_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface NearbyOutput {
  items: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface PlacePhotoOutput {
  id: string;
  placeId: string;
  url: string;
  uploader: { label: string };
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

async function newContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    permissions: ['geolocation'],
  });
}

test.describe('place photos', () => {
  test.setTimeout(300_000);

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

  test('upload from stamp-dry, view from the card, and hide after three reports', async ({
    browser,
  }) => {
    const contexts: BrowserContext[] = [];
    const errors: string[] = [];
    try {
      // --- User A: walk to the place and reach stamp-dry. ---
      const contextA = await newContext(browser);
      contexts.push(contextA);
      const pageA = await contextA.newPage();
      await day.pin(pageA);
      await mockMapTiles(pageA);
      errors.push(...watchErrors(pageA));

      const userA = await onboardUser(pageA, '蓋章阿明');
      const place = await stampPlace(pageA);

      const start = destination(place, 225, 250);
      await contextA.setGeolocation({ latitude: start.lat, longitude: start.lng, accuracy: 10 });
      await pageA.goto('/', { waitUntil: 'load' });
      await pageA.goto(`/map-nav?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
      await expect(pageA.getByTestId('nav-turn-title')).not.toHaveText('規劃路線中…', {
        timeout: 20_000,
      });

      await day.advance(CLOCK_STEP_MS);
      await moveTo(pageA, contextA, destination(place, 225, 120));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(pageA, contextA, destination(place, 225, 45));
      await day.advance(CLOCK_STEP_MS);
      await moveTo(pageA, contextA, destination(place, 225, 44));

      await expect(pageA).toHaveURL(/\/map-arrive\?visit=/, { timeout: 20_000 });
      await expect(pageA.getByText('待滿 3 分鐘，自動蓋章')).toBeVisible();

      let point = destination(place, 225, 44);
      let reachedDry = false;
      for (let step = 0; step < 8 && !reachedDry; step += 1) {
        await day.advance(CLOCK_STEP_MS);
        point = nudge(point);
        await moveTo(pageA, contextA, point);
        reachedDry = /\/stamp-dry\?visit=/.test(pageA.url());
      }
      await expect(pageA).toHaveURL(/\/stamp-dry\?visit=/, { timeout: 20_000 });

      // --- The upload itself: raw PNG in, WebP served back. ---
      const upload = pageA.waitForResponse(
        (response) =>
          response.url().includes(`/api/places/${place.id}/photos`) &&
          response.request().method() === 'POST',
      );
      await pageA
        .getByTestId('stamp-dry-photo-input')
        .setInputFiles({ name: 'ramen.png', mimeType: 'image/png', buffer: PHOTO_PNG });
      expect((await upload).status()).toBe(201);
      await expect(pageA.locator('.bm-toast')).toHaveText('已新增照片');

      const photos = await trpcGet<PlacePhotoOutput[]>(pageA, 'places.photos', { id: place.id });
      expect(photos).toHaveLength(1);
      const photo = photos[0];
      if (photo === undefined) throw new Error('the upload did not appear in places.photos');
      expect(photo.url).toMatch(/^\/media\/[0-9a-f-]{36}\.webp$/);

      // --- User B: the card shows the photo, the viewer reports it. ---
      const contextB = await newContext(browser);
      contexts.push(contextB);
      const pageB = await contextB.newPage();
      await mockMapTiles(pageB);
      errors.push(...watchErrors(pageB));
      const userB = await onboardUser(pageB, '看照片小華');
      // A friend sees the uploader's real name instead of 「BiteMap 使用者」.
      await befriend(pageA, userA.userId, userB.userId);

      // A is done: close it now so its pinned clock cannot keep MapLibre's
      // fake-time render loop running under the rest of the test.
      contexts.splice(contexts.indexOf(contextA), 1);
      await contextA.close();

      // Keep the map quiet: a fix puts the place inside the viewport, so the
      // card does not fly there. No fake page clock here (MapLibre's render
      // loop misbehaves under Playwright's clock on this screen).
      await contextB.setGeolocation({
        latitude: SCHOOL.lat,
        longitude: SCHOOL.lng,
        accuracy: 10,
      });
      await pageB.goto(`/map-place?id=${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
      const tile = pageB.getByTestId('place-photo-tile').first();
      await expect(tile).toBeVisible({ timeout: 20_000 });
      const image = tile.locator('img');
      await expect
        .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth), {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
      expect(await image.getAttribute('src')).toBe(photo.url);

      await tile.click();
      const dialog = pageB.getByRole('dialog', { name: '照片檢視' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('蓋章阿明')).toBeVisible();
      await expect(dialog.getByTestId('photo-report-btn')).toBeVisible();
      await expect(dialog.getByTestId('photo-delete-btn')).toHaveCount(0);

      await dialog.getByTestId('photo-report-btn').click();
      await dialog.getByText('不當內容').click();
      await dialog.getByTestId('photo-report-submit').click();
      await expect(pageB.locator('.bm-toast')).toHaveText('已送出檢舉');
      await dialog.getByRole('button', { name: '關閉' }).click();
      await expect(dialog).toHaveCount(0);

      // --- Users C and D make it three distinct reporters. ---
      const contextC = await newContext(browser);
      contexts.push(contextC);
      const pageC = await contextC.newPage();
      errors.push(...watchErrors(pageC));
      await onboardUser(pageC, '檢舉一號');
      await trpcPost(pageC, 'safety.reports.create', {
        targetKind: 'photo',
        targetId: photo.id,
        reason: 'inappropriate',
      });

      const contextD = await newContext(browser);
      contexts.push(contextD);
      const pageD = await contextD.newPage();
      errors.push(...watchErrors(pageD));
      await onboardUser(pageD, '檢舉二號');
      await trpcPost(pageD, 'safety.reports.create', {
        targetKind: 'photo',
        targetId: photo.id,
        reason: 'inappropriate',
      });

      // The `place.changed {what:'photos'}` broadcast removes the tile.
      await expect(pageB.getByTestId('place-photo-tile')).toHaveCount(0, { timeout: 20_000 });
      await expect(pageB.getByText('招牌')).toBeVisible();

      // The bytes are gone too, checked through the request context so no
      // browser `<img>` fetch logs a console error.
      expect((await pageB.request.get(photo.url)).status()).toBe(404);

      expect(errors).toEqual([]);
    } finally {
      for (const context of contexts) await context.close();
    }
  });
});
