/**
 * WP5.6 wardrobe journey on the presence server pair: S buys and equips the
 * ramen hat and an accessory, then a stranger V sees S's ghost wearing the hat
 * and NO accessory (strangers get species, colour and hat only).
 */
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { onboardUser } from '../lib/meals';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL, PRESENCE_GATE } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

/** 10 minutes past the stranger delay, inside the presence TTL. */
const STRANGER_OFFSET_MS = 10 * 60_000 + 5_000;

/** Fits `xpToNext`: 500 + 550 + 600 + 650 + 700 = Lv.6 (accessory slot open). */
const GRANT_XP = 3_000;
const GRANT_BITES = 2_000;

/** Everyone sits in the same H3 res-9 cell as the presence privacy spec. */
const PRESENCE_CELL = { lat: 24.95654837101301, lng: 121.24161076316793 } as const;

const USER_S = { lat: PRESENCE_CELL.lat + 0.00001, lng: PRESENCE_CELL.lng - 0.000012 };
const USER_V = { lat: PRESENCE_CELL.lat - 0.00001, lng: PRESENCE_CELL.lng + 0.000012 };

interface MapViewWindow {
  __bmMap?: {
    jumpTo(options: {
      center: [number, number];
      zoom: number;
      pitch: number;
      bearing: number;
    }): unknown;
  };
}

interface TrpcData<T> {
  result: { data: T };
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

async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const response = await page.evaluate(
    async ({ path, input }) => {
      const suffix =
        input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
      const result = await fetch(`/api/trpc/${path}${suffix}`);
      const body = (await result.json()) as unknown;
      return { status: result.status, body };
    },
    { path, input },
  );
  expect(response.status, `GET ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

interface UserRig {
  userId: string;
  context: BrowserContext;
  page: Page;
  errors: string[];
}

async function createUser(
  browser: Browser,
  point: { lat: number; lng: number },
  displayName: string,
): Promise<UserRig> {
  const context = await browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    geolocation: { latitude: point.lat, longitude: point.lng },
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  // Pin the browser clock before the first navigation.
  await day.pin(page);
  await mockMapTiles(page);
  const errors = watchErrors(page);
  const { userId } = await onboardUser(page, displayName);
  return { userId, context, page, errors };
}

/** Reloads and waits for the fix and the social snapshot. */
async function loadHome(page: Page): Promise<void> {
  const accepted = page.waitForResponse(
    (response) =>
      response.url().includes('/api/trpc/presence.update') &&
      response.request().method() === 'POST' &&
      (response.status() === 200 || response.status() === 429),
    { timeout: 25_000 },
  );
  const snapshot = page.waitForResponse(
    (response) => response.url().includes('/api/trpc/presence.snapshot') && response.ok(),
    { timeout: 25_000 },
  );
  await page.goto('/');
  await accepted;
  await snapshot;
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 25_000 });
}

interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

function readBbox(value: object): Bbox | null {
  const bbox = (value as Record<string, unknown>)['bbox'];
  if (typeof bbox !== 'object' || bbox === null) return null;
  const { west, south, east, north } = bbox as Record<string, unknown>;
  if (
    typeof west !== 'number' ||
    typeof south !== 'number' ||
    typeof east !== 'number' ||
    typeof north !== 'number'
  ) {
    return null;
  }
  return { west, south, east, north };
}

function findBbox(value: unknown): Bbox | null {
  if (typeof value !== 'object' || value === null) return null;
  const own = readBbox(value);
  if (own !== null) return own;
  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = findBbox(child);
    if (found !== null) return found;
  }
  return null;
}

/** True when a snapshot request covers the wide, zoomed-out view. */
function isWideSnapshot(url: string): boolean {
  try {
    const input = new URL(url).searchParams.get('input');
    if (input === null) return false;
    const bbox = findBbox(JSON.parse(input));
    if (bbox === null) return false;
    return bbox.east - bbox.west > 0.005 && bbox.north - bbox.south > 0.01;
  } catch {
    return false;
  }
}

/** Zooms out over 校門口 so the jittered ghost is inside the viewport. */
async function zoomOutOverGate(page: Page): Promise<void> {
  await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 25_000 });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const snapshot = page
      .waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/presence.snapshot') &&
          response.ok() &&
          isWideSnapshot(response.url()),
        { timeout: 4_000 },
      )
      .catch(() => null);
    await page.evaluate(
      ({ lng, lat }) => {
        const map = (window as unknown as MapViewWindow).__bmMap;
        map?.jumpTo({ center: [lng, lat], zoom: 15, pitch: 0, bearing: 0 });
      },
      { lng: PRESENCE_GATE.lng, lat: PRESENCE_GATE.lat },
    );
    if ((await snapshot) !== null) return;
  }
  throw new Error('map never refetched a snapshot for the zoomed-out view');
}

test.describe('wardrobe buy and equip', () => {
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

  test('a bought hat reaches a stranger, the accessory stays private', async ({ browser }) => {
    const rigs: UserRig[] = [];
    try {
      const s = await createUser(browser, USER_S, '換裝小豬');
      rigs.push(s);
      const v = await createUser(browser, USER_V, '路人小藍');
      rigs.push(v);

      // Bites for the two purchases and XP for the Lv.5 accessory slot.
      const granted = await s.page.request.post('/api/dev/grant', {
        data: { userId: s.userId, bites: GRANT_BITES, xp: GRANT_XP },
      });
      expect(granted.ok(), `POST /api/dev/grant -> ${granted.status()}`).toBe(true);

      await loadHome(s.page);
      await loadHome(v.page);

      // S buys the ramen hat and an accessory, then saves.
      await s.page.goto('/wardrobe');
      const view = s.page.locator('.ph-view[data-screen="wardrobe"]');
      await expect(view.locator('button[data-item-id="hat:ramen"]')).toBeVisible();

      await view.locator('button[data-item-id="hat:ramen"]').click();
      const buyHat = s.page.getByRole('button', { name: /用 450 Bites 解鎖/ });
      await expect(buyHat).toBeEnabled();
      await buyHat.click();
      await expect(view.locator('button[data-item-id="hat:ramen"]')).toContainText('穿著中');

      await view.getByRole('button', { name: '配件', exact: true }).click();
      await view.locator('button[data-item-id="acc:chopsticks"]').click();
      const buyAcc = s.page.getByRole('button', { name: /用 250 Bites 解鎖/ });
      await expect(buyAcc).toBeEnabled();
      await buyAcc.click();
      await expect(view.locator('button[data-item-id="acc:chopsticks"]')).toContainText('穿著中');

      const saved = s.page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/wardrobe.equip') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await s.page.getByRole('button', { name: '完成' }).click();
      // The web client batches calls, so the body is `{ "0": input }`.
      const rawBody = (await (await saved).request().postDataJSON()) as Record<string, unknown>;
      expect(rawBody['0'] ?? rawBody).toEqual({ hat: 'ramen', acc: 'chopsticks' });

      // My own 我的 draws the accessory.
      const meView = s.page.locator('.ph-view[data-screen="me"]');
      await expect(meView.locator('.cr-hat[data-hat="ramen"]')).toHaveCount(1);
      await expect(meView.locator('.cr-acc[data-acc="chopsticks"]')).toHaveCount(1);

      // Age S's stored fix past the stranger delay; V reloads for a snapshot.
      await day.advance(STRANGER_OFFSET_MS);
      const snapshot = v.page.waitForResponse(
        (response) => response.url().includes('/api/trpc/presence.snapshot') && response.ok(),
        { timeout: 25_000 },
      );
      await v.page.reload();
      await snapshot;
      await zoomOutOverGate(v.page);

      await expect(v.page.locator('[data-ghost-id]')).toHaveCount(1, { timeout: 20_000 });
      const ghost = v.page.locator('[data-ghost-id]');
      await expect(ghost.locator('.cr-hat[data-hat="ramen"]')).toHaveCount(1);
      await expect(ghost.locator('.cr-acc')).toHaveCount(0);

      const ghostId = await ghost.getAttribute('data-ghost-id');
      expect(ghostId).not.toBeNull();
      const card = await trpcGet<{ hat: string | null } & Record<string, unknown>>(
        v.page,
        'people.ghost',
        { ghostId },
      );
      expect(card.hat).toBe('ramen');
      expect(card.acc).toBeUndefined();

      await ghost.click();
      const ghostCard = v.page.locator('.bm-ghost-card');
      await expect(ghostCard).toBeVisible();
      await expect(ghostCard.locator('.cr-hat[data-hat="ramen"]')).toHaveCount(1);
      await expect(ghostCard.locator('.cr-acc')).toHaveCount(0);

      for (const rig of rigs) expect(rig.errors).toEqual([]);
    } finally {
      for (const rig of rigs) await rig.context.close();
    }
  });
});
