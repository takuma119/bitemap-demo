/**
 * WP3.7 precise-location journey on the presence server pair: A shares from
 * the `precise` sheet, B's map draws A's live pin, A walks 200 m east and the
 * pin follows through the `precise` SSE event, the share expires with the dev
 * clock, and 停止 removes a second share's pin without a reload.
 */
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

/** Everyone starts on the same H3 cell near 校門口, inside the browse camera. */
const CELL = { lat: 24.95654837101301, lng: 121.24161076316793 } as const;

const A_POINT = { lat: CELL.lat + 0.00001, lng: CELL.lng };
const B_POINT = { lat: CELL.lat - 0.0001, lng: CELL.lng - 0.0004 };
/** ~202 m east at this latitude. */
const MOVE_EAST_DEG = 0.002;

const A_PHONE = '0912 555 741';
const B_PHONE = '0912 555 742';
const A_NAME = '小精測';
const B_NAME = '小準測';

interface TrpcData<T> {
  result: { data: T };
}

/** The dev-clock context and the daytime instant, both set up in `beforeAll`. */
let clock: APIRequestContext;
let day: DaytimeClock;

interface Rig {
  context: BrowserContext;
  page: Page;
  userId: string;
  errors: string[];
}

interface MapWindow {
  __bmMap?: {
    getContainer(): Element;
    project(point: [number, number]): { x: number; y: number };
  };
  __bmEvents?: Array<{ id: string; type: string }>;
}

/**
 * A repeat run inherits a 429 from `presence.update` (the previous run's fix
 * was stamped with the shifted clock) and from `auth.requestOtp`; both are
 * retried below and are the only console errors allowed here.
 */
function isExpectedThrottle(message: { text(): string; location(): { url: string } }): boolean {
  if (!message.text().includes('429')) return false;
  const url = message.location().url;
  return url.includes('/api/trpc/presence.update') || url.includes('/api/trpc/auth.requestOtp');
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (isExpectedThrottle(message)) return;
    errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/** Requests an OTP, waiting out the resend window a repeat inherits. */
async function requestOtp(page: Page, phone: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const status = await page.evaluate(async (phone) => {
      const result = await fetch('/api/trpc/auth.requestOtp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      return result.status;
    }, phone);
    if (status === 200) return;
    expect(status, 'POST auth.requestOtp').toBe(429);
    await page.waitForTimeout(3_000);
  }
  throw new Error('auth.requestOtp was throttled for too long');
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

async function trpcGet<T>(page: Page, path: string): Promise<T> {
  const response = await page.evaluate(async (path) => {
    const result = await fetch(`/api/trpc/${path}`);
    const body = (await result.json()) as unknown;
    return { status: result.status, body };
  }, path);
  expect(response.status, `GET ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

/** OTP sign-up plus onboarding, then a `/api/dev/session` cookie. */
async function createUser(
  browser: Browser,
  user: { phone: string; displayName: string; point: { lat: number; lng: number } },
): Promise<Rig> {
  const context = await browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    geolocation: { latitude: user.point.lat, longitude: user.point.lng },
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  // Pin the browser clock before the first navigation.
  await day.pin(page);
  await mockMapTiles(page);
  const errors = watchErrors(page);

  await page.goto('/');
  await requestOtp(page, user.phone);
  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, user.phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  await trpcPost(page, 'auth.verifyOtp', { phone: user.phone, code: dev.code });
  const session = await trpcGet<{ userId: string; onboardingDone: boolean }>(page, 'auth.session');
  if (!session.onboardingDone) {
    await trpcPost(page, 'me.setCreature', {
      displayName: user.displayName,
      species: 'pig',
      colour: 'orig',
    });
    await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  }
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  if (!session.onboardingDone) await trpcPost(page, 'me.completeOnboarding', null);

  const signedIn = await context.request.post('/api/dev/session', {
    data: { userId: session.userId },
  });
  expect(signedIn.ok()).toBeTruthy();
  return { context, page, userId: session.userId, errors };
}

/** Reloads and waits for a presence fix the server accepted. */
async function loadHome(page: Page): Promise<void> {
  const accepted = page.waitForResponse(
    (response) =>
      response.url().includes('/api/trpc/presence.update') &&
      response.request().method() === 'POST' &&
      (response.status() === 200 || response.status() === 429),
    { timeout: 25_000 },
  );
  await page.goto('/');
  await accepted;
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 25_000 });
}

/**
 * Geoposition overrides only fire `watchPosition` once per change, and the app
 * drops a fix inside the presence cadence window. Nudge A by a metre at a time
 * until B's pin appears (each retry lands past the 10 s moving cadence).
 *
 * The page clocks are pinned to a fixed instant, so waiting in real time does
 * not age the cadence; advance the server and the pages together instead.
 */
async function ensurePin(a: Rig, pin: Locator): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await day.advance(11_000); // past the 10 s moving cadence
    await a.context.setGeolocation({
      latitude: A_POINT.lat,
      longitude: A_POINT.lng + (attempt + 1) * 0.00001,
      accuracy: 10,
    });
    try {
      await expect(pin).toHaveCount(1, { timeout: 12_000 });
      return;
    } catch {
      // The fix was throttled away; the next nudge is a fresh geolocation.
    }
  }
  await expect(pin).toHaveCount(1, { timeout: 10_000 });
}

/** The marker's own ground truth (the server-rounded position it was drawn at). */
async function markerPoint(page: Page, sharerId: string): Promise<{ lat: number; lng: number }> {
  return page.evaluate((sharerId) => {
    const marker = document.querySelector<HTMLElement>(`[data-precise-sharer="${sharerId}"]`);
    if (marker === null) throw new Error('precise marker missing');
    return { lat: Number(marker.dataset.lat), lng: Number(marker.dataset.lng) };
  }, sharerId);
}

/** How far the drawn marker is from its MapLibre projection, in screen pixels. */
async function markerDrift(
  page: Page,
  sharerId: string,
): Promise<{ dx: number; dy: number } | null> {
  return page.evaluate((sharerId) => {
    const map = (window as unknown as MapWindow).__bmMap;
    const marker = document.querySelector<HTMLElement>(`[data-precise-sharer="${sharerId}"]`);
    if (map === undefined || marker === null) return null;
    const rect = marker.getBoundingClientRect();
    const container = map.getContainer().getBoundingClientRect();
    const point = map.project([Number(marker.dataset.lng), Number(marker.dataset.lat)]);
    return {
      dx: Math.abs(rect.left + rect.width / 2 - (container.left + point.x)),
      dy: Math.abs(rect.bottom - (container.top + point.y)),
    };
  }, sharerId);
}

/** Opens 誰看得到我 → 分享精確位置 and starts a share with B. */
async function shareWithB(a: Rig, b: Rig, duration: '15m' | '1h'): Promise<void> {
  await a.page.goto('/visibility');
  await a.page.locator('[data-go="precise"]').click();
  await expect(a.page.getByRole('dialog', { name: '分享精確位置' })).toBeVisible({
    timeout: 15_000,
  });

  const chip = a.page.locator(`[data-friend-id="${b.userId}"]`);
  await expect(chip).toBeEnabled();
  await chip.click();
  await a.page.locator(`[data-duration="${duration}"]`).click();
  await a.page.getByRole('button', { name: /我了解/ }).click();
  await a.page.getByRole('button', { name: '開始分享' }).click();
  await expect(a.page.locator('.bm-toast')).toHaveText('開始分享位置', { timeout: 15_000 });
}

test.describe('precise share', () => {
  test.setTimeout(300_000);

  test.beforeAll(async () => {
    clock = await request.newContext();
    await resetPresence(clock);
    // Night mode hides strangers and stops the snapshot query, so pin the
    // server and every page to a Taipei weekday noon.
    day = await startDaytimeClock(clock, PRESENCE_BASE_URL);
  });

  test.afterAll(async () => {
    try {
      await day.reset();
    } finally {
      await clock.dispose();
    }
  });

  test('shares a live pin, follows the sharer, expires and stops', async ({ browser }) => {
    const a = await createUser(browser, { phone: A_PHONE, displayName: A_NAME, point: A_POINT });
    const b = await createUser(browser, { phone: B_PHONE, displayName: B_NAME, point: B_POINT });
    try {
      // Friends for 25 h: past the 24 h precise-share rule.
      const befriended = await a.page.request.post('/api/dev/befriend', {
        data: { a: a.userId, b: b.userId, ageMs: 25 * 60 * 60_000 },
      });
      expect(befriended.ok(), 'dev befriend').toBeTruthy();

      await loadHome(a.page);
      await loadHome(b.page);

      // 1. A starts a 15-minute share from the visibility row.
      await shareWithB(a, b, '15m');
      await a.page.goto('/');
      const banner = a.page.locator('.bm-precise-banner');
      await expect(banner).toContainText('正在分享位置給', { timeout: 20_000 });
      await expect(banner).toContainText(B_NAME);

      // 2. B's map draws A's live pin at the shared position, not the coarse
      //    friend pin, and the drawn marker sits on its projected point.
      const pin = b.page.locator(`[data-precise-sharer="${a.userId}"]`);
      await ensurePin(a, pin);
      const before = await markerPoint(b.page, a.userId);
      expect(Math.abs(before.lat - A_POINT.lat)).toBeLessThan(0.0005);
      expect(Math.abs(before.lng - A_POINT.lng)).toBeLessThan(0.0005);
      await expect(
        b.page.locator(`[data-friend-id="${a.userId}"]`),
        'the precise pin replaces the coarse friend pin',
      ).toHaveCount(0);
      const drift = await markerDrift(b.page, a.userId);
      expect(drift).not.toBeNull();
      expect(drift?.dx ?? 999).toBeLessThan(30);
      expect(drift?.dy ?? 999).toBeLessThan(30);

      // 3. A moves 200 m east; the SSE `precise` event moves B's pin within 15 s.
      await a.page.waitForTimeout(11_000); // past the 10 s moving cadence
      // The pinned browser clock does not tick with the wait, so move it with
      // the server or the client throttle drops the moving fix.
      await day.advance(11_000);
      await a.context.setGeolocation({
        latitude: A_POINT.lat,
        longitude: A_POINT.lng + MOVE_EAST_DEG,
        accuracy: 10,
      });
      await expect
        .poll(async () => (await markerPoint(b.page, a.userId)).lng, { timeout: 15_000 })
        .toBeGreaterThan(before.lng + 0.0015);
      // The move reached B through the stream, not the 20 s snapshot poll.
      const received = await b.page.evaluate(
        () =>
          ((window as unknown as MapWindow).__bmEvents ?? []).filter(
            (event) => event.type === 'precise',
          ).length,
      );
      expect(received, 'B received precise events').toBeGreaterThan(0);

      // 4. The 15 minutes run out on the server and on the pages (the pin hook
      //    reads Date.now); the pin goes on the next poll.
      await day.advance(15 * 60_000 + 10_000);
      await expect(pin).toHaveCount(0, { timeout: 30_000 });

      // 5. A second share appears, then 停止 on the banner removes it live.
      await shareWithB(a, b, '1h');
      await a.page.goto('/');
      await expect(pin).toHaveCount(1, { timeout: 30_000 });
      await expect(banner).toBeVisible({ timeout: 20_000 });
      await banner.getByRole('button', { name: '停止' }).click();
      await expect(pin).toHaveCount(0, { timeout: 15_000 });

      expect(a.errors, 'A console errors').toEqual([]);
      expect(b.errors, 'B console errors').toEqual([]);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});
