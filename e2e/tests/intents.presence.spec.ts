/**
 * WP3.3 想約飯 journey on the presence server pair: A posts a nearby intent,
 * B (a stranger near A) only sees A's ghost with the bubble after the 10-minute
 * stranger delay, and switching the audience to friends removes the bubble.
 */
import {
  expect,
  request,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL, PRESENCE_GATE } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

/** 10 minutes past the stranger delay, inside the presence TTL. */
const STRANGER_OFFSET_MS = 10 * 60_000 + 5_000;
const TAIPEI_OFFSET_MS = 8 * 3_600_000;

/** HH:MM of an epoch instant in Taipei, the format the intent bubble uses. */
function taipeiHM(ms: number): string {
  const d = new Date(ms + TAIPEI_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

interface TrpcData<T> {
  result: { data: T };
}

interface IntentUser {
  userId: string;
  phone: string;
  displayName: string;
  point: { lat: number; lng: number };
}

/** Everyone sits in the same H3 res-9 cell as the presence privacy spec. */
const PRESENCE_CELL = { lat: 24.95654837101301, lng: 121.24161076316793 } as const;

const USER_A: IntentUser = {
  userId: 'e2e-intents-a',
  phone: '0912 555 621',
  displayName: '小綠',
  point: { lat: PRESENCE_CELL.lat + 0.00001, lng: PRESENCE_CELL.lng - 0.000012 },
};
const USER_B: IntentUser = {
  userId: 'e2e-intents-b',
  phone: '0912 555 622',
  displayName: '小藍',
  point: { lat: PRESENCE_CELL.lat - 0.00001, lng: PRESENCE_CELL.lng + 0.000012 },
};

interface MapViewWindow {
  __bmMap?: {
    getBounds(): {
      getWest(): number;
      getSouth(): number;
      getEast(): number;
      getNorth(): number;
    };
    jumpTo(options: {
      center: [number, number];
      zoom: number;
      pitch: number;
      bearing: number;
    }): unknown;
  };
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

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

async function onboard(page: Page, user: IntentUser): Promise<string> {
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
    await trpcPost(page, 'me.completeOnboarding', null);
  }
  return session.userId;
}

interface UserRig {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

async function createUser(browser: Browser, user: IntentUser): Promise<UserRig> {
  const context = await browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    geolocation: { latitude: user.point.lat, longitude: user.point.lng },
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  await mockMapTiles(page);
  const errors = watchErrors(page);
  const userId = await onboard(page, user);
  const signedIn = await context.request.post('/api/dev/session', { data: { userId } });
  expect(signedIn.ok()).toBeTruthy();
  return { context, page, errors };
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

async function reloadForSnapshot(page: Page): Promise<void> {
  const snapshot = page.waitForResponse(
    (response) => response.url().includes('/api/trpc/presence.snapshot') && response.ok(),
    { timeout: 25_000 },
  );
  await page.reload();
  await snapshot;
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

test.describe('想約飯 intent bubbles', () => {
  test.setTimeout(240_000);

  test.beforeAll(async () => {
    // Earlier specs in this project share the store and the clock offset.
    const context = await request.newContext();
    try {
      await resetPresence(context);
    } finally {
      await context.dispose();
    }
  });

  test.afterAll(async () => {
    const context = await request.newContext();
    try {
      await context.post(`${PRESENCE_BASE_URL}/api/dev/clock`, { data: { offsetMs: 0 } });
    } finally {
      await context.dispose();
    }
  });

  test('a nearby intent reaches a delayed ghost, a friends-only one does not', async ({
    browser,
  }) => {
    const clock = await request.newContext();
    try {
      const rigs: UserRig[] = [];
      try {
        const a = await createUser(browser, USER_A);
        rigs.push(a);
        const b = await createUser(browser, USER_B);
        rigs.push(b);

        await loadHome(a.page);
        await loadHome(b.page);

        // Right away B is a stranger under the 10-minute delay: no ghost.
        await zoomOutOverGate(b.page);
        await expect(b.page.locator('[data-ghost-id]')).toHaveCount(0);

        // A posts a nearby 拉麵 intent from the sheet.
        await a.page.getByRole('button', { name: '想約飯？' }).click();
        const sheet = a.page.getByRole('dialog', { name: '想約飯' });
        await expect(sheet).toBeVisible();
        await sheet.getByRole('button', { name: '拉麵', exact: true }).click();
        await sheet.getByRole('button', { name: '2 人', exact: true }).click();
        await sheet.getByRole('button', { name: '附近的人', exact: true }).click();
        const posted = a.page.waitForResponse(
          (response) =>
            response.url().includes('/api/trpc/intents.upsert') &&
            response.request().method() === 'POST' &&
            response.ok(),
        );
        await sheet.getByRole('button', { name: '開始想約飯' }).click();
        await posted;

        const mine = await trpcGet<{ untilAt: number }>(a.page, 'intents.mine');
        const bubble = `想吃拉麵・到 ${taipeiHM(mine.untilAt)}`;
        await expect(a.page.getByRole('status')).toHaveText('開始想約飯');
        await expect(
          a.page.getByRole('button', { name: `想約飯中 · 到 ${taipeiHM(mine.untilAt)}` }),
        ).toBeVisible();

        // Age A's stored fix past the stranger delay. A's fix is already in the
        // store; A stays on the map while B reloads for a fresh snapshot.
        const advanced = await clock.post(`${PRESENCE_BASE_URL}/api/dev/clock`, {
          data: { offsetMs: STRANGER_OFFSET_MS },
        });
        expect(advanced.ok()).toBeTruthy();

        await reloadForSnapshot(b.page);
        await zoomOutOverGate(b.page);
        await expect(b.page.locator('[data-ghost-id]')).toHaveCount(1, { timeout: 20_000 });
        await expect(b.page.getByText(bubble)).toBeVisible({ timeout: 20_000 });

        // Friends only: the ghost stays, its bubble disappears.
        await a.page
          .getByRole('button', { name: `想約飯中 · 到 ${taipeiHM(mine.untilAt)}` })
          .click();
        const activeSheet = a.page.getByRole('dialog', { name: '想約飯' });
        await expect(activeSheet).toBeVisible();
        // The active intent prefills the sheet once `intents.mine` settles.
        await expect(activeSheet.getByRole('button', { name: '更新', exact: true })).toBeVisible();
        await activeSheet.getByRole('button', { name: '只有好友', exact: true }).click();
        const updated = a.page.waitForResponse(
          (response) =>
            response.url().includes('/api/trpc/intents.upsert') &&
            response.request().method() === 'POST' &&
            response.ok(),
        );
        await activeSheet.getByRole('button', { name: '更新', exact: true }).click();
        await updated;

        await reloadForSnapshot(b.page);
        await zoomOutOverGate(b.page);
        await expect(b.page.locator('[data-ghost-id]')).toHaveCount(1, { timeout: 20_000 });
        await expect(b.page.locator('[data-ghost-id] .say')).toHaveCount(0);

        for (const rig of rigs) expect(rig.errors).toEqual([]);
      } finally {
        for (const rig of rigs) await rig.context.close();
      }
    } finally {
      await clock.dispose();
    }
  });
});
