/**
 * WP2.8 示範位置 journeys: the map-away offer, the on-map joystick, the
 * settings rows and the onboarding offer (`rules.md` §18).
 */
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';

const NOON = new Date('2026-12-07T12:08:00+08:00');
const TAIPEI = { latitude: 25.033, longitude: 121.5654 };
const DEMO_JOYSTICK_RIM_SPEED_MPS = 5;

interface TrpcData<T> {
  result: { data: T };
}

interface DemoState {
  available: boolean;
  on: boolean;
  lat: number | null;
  lng: number | null;
  spotName: string | null;
  clockSpeed: 1 | 16;
  spots: Array<{ id: string; name: string; lat: number; lng: number }>;
}

interface SessionData {
  userId: string;
  onboardingDone: boolean;
}

interface MapWindow {
  __bmMap?: { getCenter: () => { lat: number; lng: number } };
}

interface Point {
  lat: number;
  lng: number;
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

async function signIn(context: BrowserContext, userId: string): Promise<void> {
  const response = await context.request.post('/api/dev/session', { data: { userId } });
  expect(response.ok()).toBeTruthy();
}

/** OTP API sign-in plus the onboarding mutations, leaving the browser signed in. */
async function onboardFreshUser(page: Page, phone: string, name: string): Promise<string> {
  await mockMapTiles(page);
  await page.goto('/');
  await trpcPost(page, 'auth.requestOtp', { phone });

  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  await trpcPost(page, 'auth.verifyOtp', { phone, code: dev.code });
  const session = await trpcGet<SessionData>(page, 'auth.session');
  expect(session.onboardingDone).toBe(false);

  await trpcPost(page, 'me.setCreature', { displayName: name, species: 'pig', colour: 'orig' });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  return session.userId;
}

function haversineM(a: Point, b: Point): number {
  const radius = 6_371_000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function markerPoint(page: Page): Promise<Point> {
  const marker = page.locator('.pal.me[data-lat]').first();
  await expect(marker).toBeVisible({ timeout: 20_000 });
  return marker.evaluate((element) => ({
    lat: Number((element as HTMLElement).dataset.lat),
    lng: Number((element as HTMLElement).dataset.lng),
  }));
}

async function mapCenter(page: Page): Promise<Point> {
  return page.evaluate(() => {
    const map = (window as unknown as MapWindow).__bmMap;
    if (map === undefined) throw new Error('map not ready');
    const center = map.getCenter();
    return { lat: center.lat, lng: center.lng };
  });
}

test('a far user turns on 示範位置 from map-away and stands at 校門口', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const userId = await onboardFreshUser(page, '0912 555 701', '小晴');
  await signIn(context, userId);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(TAIPEI);
  await page.clock.setFixedTime(NOON);

  await page.goto('/');
  await expect(page.locator('[data-map-view="away"]')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '用示範位置逛中原' }).click();

  await expect(page.locator('[data-map-view="home"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('示範位置 · 校門口')).toBeVisible({ timeout: 15_000 });

  const demo = await trpcGet<DemoState>(page, 'demo.get');
  expect(demo.on).toBe(true);
  expect(demo.spotName).toBe('校門口');
  const spot = demo.spots.find((entry) => entry.name === '校門口');
  expect(spot).toBeDefined();
  if (spot === undefined) return;

  const marker = await markerPoint(page);
  expect(haversineM(marker, { lat: spot.lat, lng: spot.lng })).toBeLessThan(30);
  expect(errors).toEqual([]);
});

test('the joystick walks east and the map follows', async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const presenceRequests: Array<{ spoofed: boolean }> = [];
  const presenceStatuses: number[] = [];

  const userId = await onboardFreshUser(page, '0912 555 702', '小晴');
  await signIn(context, userId);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(TAIPEI);

  const demo = await trpcGet<DemoState>(page, 'demo.get');
  const spot = demo.spots[0];
  expect(spot).toBeDefined();
  if (spot === undefined) return;
  await trpcPost(page, 'demo.setLocation', { on: true, spotId: spot.id });

  page.on('request', (request) => {
    if (!request.url().includes('presence.update')) return;
    presenceRequests.push({ spoofed: (request.postData() ?? '').includes('"spoofed":true') });
  });
  page.on('response', (response) => {
    if (!response.url().includes('presence.update')) return;
    presenceStatuses.push(response.status());
  });

  // Freeze the clock at noon so the map is on the day presentation, but let
  // timers run while the engine boots; the walk itself pauses time.
  await page.clock.install({ time: NOON });
  await page.clock.resume();
  await page.goto('/');
  await expect(page.locator('[data-map-view="home"]')).toBeVisible({ timeout: 20_000 });
  const joystick = page.locator('[data-joystick="1"]');
  await expect(joystick).toBeVisible({ timeout: 20_000 });
  const start = await markerPoint(page);

  // Let the server's 5 s presence floor pass in real time, then pause time so
  // the joystick's rAF walk can be advanced deterministically.
  await page.waitForTimeout(5_500);
  const pausedAt = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(pausedAt + 2_000);
  presenceRequests.length = 0;
  presenceStatuses.length = 0;
  const box = await joystick.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  const centreX = box.x + box.width / 2;
  const centreY = box.y + box.height / 2;
  await page.mouse.move(centreX, centreY);
  await page.mouse.down();
  await page.mouse.move(centreX + box.width / 2 + 12, centreY, { steps: 2 });
  await page.clock.runFor(4_000);
  await page.mouse.up();
  await page.clock.runFor(100);

  await expect
    .poll(async () => haversineM(start, await markerPoint(page)), { timeout: 10_000 })
    .toBeGreaterThan(10);
  const final = await markerPoint(page);

  const travelled = haversineM(start, final);
  expect(Math.abs(travelled - DEMO_JOYSTICK_RIM_SPEED_MPS * 4)).toBeLessThan(2);
  // East means longitude increases; north/south drift stays under 2 m.
  expect(final.lng).toBeGreaterThan(start.lng);
  expect(Math.abs(final.lat - start.lat) * 111_320).toBeLessThan(2);

  const centre = await mapCenter(page);
  expect(haversineM(centre, final)).toBeLessThan(5);

  for (const entry of presenceRequests) expect(entry.spoofed).toBe(true);
  for (const status of presenceStatuses) expect(status).toBe(200);
  expect(errors).toEqual([]);
});

test('settings names 校門口, ×16 survives a reload, and turning 示範位置 off goes away', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const userId = await onboardFreshUser(page, '0912 555 703', '小晴');
  await signIn(context, userId);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(TAIPEI);
  await page.clock.setFixedTime(NOON);

  const demo = await trpcGet<DemoState>(page, 'demo.get');
  const spot = demo.spots[0];
  expect(spot).toBeDefined();
  if (spot === undefined) return;
  await trpcPost(page, 'demo.setLocation', { on: true, spotId: spot.id });

  await page.goto('/settings');
  const demoRow = page.locator('.bm-demo-row').filter({ hasText: '示範位置' });
  await expect(demoRow).toContainText('校門口', { timeout: 15_000 });

  await page.getByRole('button', { name: '×16' }).click();
  await expect(page.getByRole('button', { name: '×16' })).toHaveClass(/on/);

  await page.reload();
  await expect(page.getByRole('button', { name: '×16' })).toHaveClass(/on/, {
    timeout: 15_000,
  });

  await page.locator('.bm-demo-row').filter({ hasText: '示範位置' }).click();
  await page.getByRole('button', { name: '關閉' }).click();
  await expect(page.locator('.bm-demo-modal')).toHaveCount(0);

  await page.goto('/');
  await expect(page.locator('[data-map-view="away"]')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('onboarding far from every town offers 示範位置 and then the 中原 join prompt', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(TAIPEI);

  await mockMapTiles(page);
  await page.goto('/onboard-phone');
  await page.locator('#ob-ph').fill('0912 555 704');
  await page.getByRole('button', { name: '傳送驗證碼' }).click();
  await page.waitForURL('**/onboard-code');
  await page.getByRole('button', { name: '自動填入' }).click();
  await page.waitForURL('**/onboard-creature', { timeout: 10_000 });
  await page.locator('#ob-nm').fill('小晴');
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForURL('**/onboard-taste');
  await page.getByRole('button', { name: '略過' }).click();
  await page.waitForURL('**/onboard-visible');

  await page.getByRole('button', { name: '開啟定位' }).click();
  await expect(page.getByText('附近還沒有小鎮，先加入中原大學 逛逛？')).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: '用示範位置逛中原' }).click();

  await expect(page.getByText('你在 中原大學 附近')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: '加入', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
