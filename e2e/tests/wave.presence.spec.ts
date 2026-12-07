/**
 * WP3.4 stranger journey on the shared presence server: B taps A's ghost,
 * waves at A's intent, A accepts the alias-only request in 好友 › 陌生訊息 and
 * the DM reveals both real names. A duplicate wave is the one expected 4xx.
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

/** The dev-clock context and the daytime instant, both set up in `beforeAll`. */
let clock: APIRequestContext;
let day: DaytimeClock;

interface WaveUser {
  userId: string;
  phone: string;
  displayName: string;
  point: { lat: number; lng: number };
}

/** Everyone sits in the same H3 res-9 cell as the presence privacy spec. */
const PRESENCE_CELL = { lat: 24.95654837101301, lng: 121.24161076316793 } as const;

const USER_A: WaveUser = {
  userId: 'e2e-wave-a',
  phone: '0912 555 631',
  displayName: '阿傑測試',
  point: { lat: PRESENCE_CELL.lat + 0.00001, lng: PRESENCE_CELL.lng - 0.000012 },
};
const USER_B: WaveUser = {
  userId: 'e2e-wave-b',
  phone: '0912 555 632',
  displayName: '小B測試',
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

interface WatchedErrors {
  errors: string[];
  allowed: number;
}

/** The one deliberate 409: a second wave to the same pending ghost. */
function isExpectedSendConflict(message: { text(): string; location(): { url: string } }): boolean {
  if (!message.text().includes('409')) return false;
  return message.location().url.includes('/api/trpc/requests.send');
}

function watchErrors(page: Page): WatchedErrors {
  const watched: WatchedErrors = { errors: [], allowed: 0 };
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (isExpectedSendConflict(message)) {
      watched.allowed += 1;
      return;
    }
    watched.errors.push(message.text());
  });
  page.on('pageerror', (error) => watched.errors.push(error.message));
  return watched;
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

async function trpcGet<T>(page: Page, path: string): Promise<T> {
  const response = await page.evaluate(async (path) => {
    const result = await fetch(`/api/trpc/${path}`);
    const body = (await result.json()) as unknown;
    return { status: result.status, body };
  }, path);
  expect(response.status, `GET ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

async function onboard(page: Page, user: WaveUser): Promise<string> {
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
  // Always re-applied: a repeat must not inherit a hidden/away mode.
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  return session.userId;
}

interface UserRig {
  context: BrowserContext;
  page: Page;
  watched: WatchedErrors;
}

async function createUser(browser: Browser, user: WaveUser): Promise<UserRig> {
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
  const watched = watchErrors(page);
  const userId = await onboard(page, user);
  const signedIn = await context.request.post('/api/dev/session', { data: { userId } });
  expect(signedIn.ok()).toBeTruthy();
  return { context, page, watched };
}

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

test.describe('陌生訊息 request journey', () => {
  test.setTimeout(240_000);

  test.beforeAll(async () => {
    // Earlier specs in this project share the store and the clock offset.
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

  test('a stranger wave becomes a named DM after the recipient accepts', async ({ browser }) => {
    const rigs: UserRig[] = [];
    try {
      const a = await createUser(browser, USER_A);
      rigs.push(a);
      const b = await createUser(browser, USER_B);
      rigs.push(b);

      await loadHome(a.page);
      await loadHome(b.page);

      // A opens a nearby 拉麵 intent.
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
      const hm = taipeiHM(mine.untilAt);

      // Age A's fix past the stranger delay, on the server and on both pages
      // (their throttles read Date.now), and let B refetch the snapshot.
      await day.advance(STRANGER_OFFSET_MS);
      await reloadForSnapshot(b.page);
      await zoomOutOverGate(b.page);

      const ghost = b.page.locator('[data-ghost-id]');
      await expect(ghost).toHaveCount(1, { timeout: 20_000 });
      await ghost.first().click();

      const card = b.page.locator('.bm-ghost-card');
      await expect(card).toBeVisible();
      const alias = (await card.locator('.big-t').innerText()).trim();
      expect(alias).not.toBe('');
      expect(alias).not.toContain(USER_A.displayName);
      await expect(card).toContainText(`想吃拉麵 · 到 ${hm} · 還差 2 人`);
      await expect(b.page.getByText(USER_A.displayName)).toHaveCount(0);

      // The card's ⋯ sheet must draw over the map, never an empty DM shell.
      await card.getByRole('button', { name: '檢舉或封鎖' }).click();
      await expect(b.page).toHaveURL(/\/ghost-report\?/);
      await expect(b.page.locator('[data-screen="dm"]')).toHaveCount(0);
      await b.page.getByRole('button', { name: '關閉' }).click();
      await expect(card).toBeVisible();

      // 傳訊息 → the wave sheet prefilled from the intent.
      await card.getByRole('button', { name: '傳訊息' }).click();
      const wave = b.page.locator('.bm-wave');
      await expect(wave).toBeVisible();
      const textarea = wave.locator('textarea');
      await expect(textarea).toHaveValue(`嗨！我也想吃拉麵，${hm} 前一起嗎？`);
      await expect(wave).toContainText('/80');

      const sent = b.page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/requests.send') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await wave.getByRole('button', { name: '送出訊息請求' }).click();
      await sent;
      await expect(b.page.locator('.bm-toast')).toHaveText('已送出，等對方接受');
      expect(new URL(b.page.url()).pathname).toBe('/');

      // A second wave to the same pending ghost is the one allowed 4xx.
      await ghost.first().click();
      await expect(card).toBeVisible();
      await card.getByRole('button', { name: '傳訊息' }).click();
      await expect(wave).toBeVisible();
      const conflict = b.page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/requests.send') &&
          response.request().method() === 'POST' &&
          response.status() === 409,
      );
      await wave.getByRole('button', { name: '送出訊息請求' }).click();
      await conflict;
      await expect(b.page.locator('.bm-toast')).toHaveText('已經送出，等對方接受');
      await wave.getByRole('button', { name: '關閉' }).click();

      // A sees only B's alias in 陌生訊息, never B's name. The onboarding
      // starter pack also leaves an older mock request, so B's is the newest.
      const inbox = await trpcGet<{
        items: Array<{ alias: string; body: string }>;
      }>(a.page, 'requests.inbox');
      const sender = inbox.items[0];
      expect(sender?.body).toBe(`嗨！我也想吃拉麵，${hm} 前一起嗎？`);
      const senderAlias = sender?.alias ?? '';
      expect(senderAlias).not.toBe('');

      await a.page.goto('/friends');
      await a.page.getByRole('button', { name: /陌生訊息/ }).click();
      await expect(a.page.getByText(senderAlias).first()).toBeVisible({ timeout: 20_000 });
      await expect(a.page.getByText(USER_B.displayName)).toHaveCount(0);
      await expect(a.page.getByText('接受前，對方看不到你的名字，也不知道你讀了')).toBeVisible();

      // 接受 → the DM opens with the sender's real name.
      const accepted = a.page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/requests.accept') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      const senderRow = a.page.locator('.card').filter({ hasText: senderAlias });
      await senderRow.getByRole('button', { name: '接受', exact: true }).click();
      await accepted;
      await expect(a.page).toHaveURL(/\/dm\?id=/);
      await expect(a.page.locator('.dm-hd .dm-n b')).toHaveText(USER_B.displayName, {
        timeout: 20_000,
      });

      // B's 約飯 list now holds the DM under A's real name.
      await b.page.goto('/meals-home');
      await expect(b.page.getByText(USER_A.displayName).first()).toBeVisible({
        timeout: 20_000,
      });

      expect(a.watched.allowed).toBe(0);
      expect(b.watched.allowed).toBe(1);
      for (const rig of rigs) expect(rig.watched.errors).toEqual([]);
    } finally {
      for (const rig of rigs) await rig.context.close();
    }
  });
});
