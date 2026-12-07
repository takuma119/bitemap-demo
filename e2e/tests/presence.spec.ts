/**
 * WP3.1 privacy journey on its own server pair: four geolocated users near
 * 校門口 exercise the presence snapshot (ghosts, 附近 N 人, away zones), the
 * dev clock offset ages their fixes past the stranger delay, and the API's own
 * log must never contain a coordinate.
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
import { readFile } from 'node:fs/promises';

import { startDaytimeClock, type DaytimeClock } from '../lib/daytime';
import { mockMapTiles } from '../lib/mock-tiles';
import { PRESENCE_BASE_URL, PRESENCE_GATE, PRESENCE_LOG_PATH } from '../lib/presence-constants';
import { resetPresence } from '../lib/presence-reset';

/** The dev-clock context and the daytime instant, both set up in `beforeAll`. */
let clock: APIRequestContext;
let day: DaytimeClock;

interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * A viewport wide enough to hold every res-9 cell centre near 校門口 plus its
 * daily jitter: the browse camera (zoom 18.2) only spans ~180 m, so a ghost
 * ~250 m from the viewer fell outside it and the count was flaky.
 */
const WIDE_BBOX: Bbox = { west: 121.22, south: 24.94, east: 121.26, north: 24.975 };

/** 10 minutes 5 seconds: past STRANGER_DELAY_MS, inside PRESENCE_TTL_MS. */
const STRANGER_OFFSET_MS = 10 * 60_000 + 5_000;

interface TrpcData<T> {
  result: { data: T };
}

interface PresenceUser {
  userId: string;
  phone: string;
  displayName: string;
  mode: 'anon' | 'count' | 'hidden';
  point: { lat: number; lng: number };
}

/**
 * The privacy engine displays a stranger at the centre of their H3 res-9 cell,
 * up to 80 m away. Sitting everyone on the same cell centre near 校門口
 * (141 m from it, inside the brief's 150 m) keeps the ghost well within a
 * browse-zoom viewport instead of up to a cell edge away.
 */
const PRESENCE_CELL = { lat: 24.95654837101301, lng: 121.24161076316793 } as const;

/** Four distinct points a couple of metres apart, all in the same H3 cell. */
const USER_A: PresenceUser = {
  userId: 'e2e-presence-a',
  phone: '0912 555 611',
  displayName: '小綠',
  mode: 'anon',
  point: { lat: PRESENCE_CELL.lat + 0.00001, lng: PRESENCE_CELL.lng - 0.000012 },
};
const USER_B: PresenceUser = {
  userId: 'e2e-presence-b',
  phone: '0912 555 612',
  displayName: '小藍',
  mode: 'count',
  point: { lat: PRESENCE_CELL.lat - 0.00001, lng: PRESENCE_CELL.lng + 0.000012 },
};
const USER_C: PresenceUser = {
  userId: 'e2e-presence-c',
  phone: '0912 555 613',
  displayName: '小夜',
  mode: 'hidden',
  point: { lat: PRESENCE_CELL.lat + 0.000012, lng: PRESENCE_CELL.lng + 0.00001 },
};
const USER_D: PresenceUser = {
  userId: 'e2e-presence-d',
  phone: '0912 555 614',
  displayName: '小晴',
  mode: 'anon',
  point: { lat: PRESENCE_CELL.lat - 0.000012, lng: PRESENCE_CELL.lng - 0.00001 },
};

/**
 * `--repeat-each` re-runs this journey back to back against one server, so two
 * throttles answer the first requests of a repeat: `presence.update` (the
 * previous run's fix was stamped with the shifted clock) and `auth.requestOtp`
 * (its 60 s resend window). Both are retried below; only those exact 429s are
 * allowed here — every other console error still fails the test.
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

/**
 * OTP sign-up plus the onboarding mutations, then a `/api/dev/session` cookie
 * (the pattern the other map specs use). Returns the user id.
 */
async function onboard(page: Page, user: PresenceUser): Promise<string> {
  await page.goto('/');
  await requestOtp(page, user.phone);

  const dev = await page.evaluate(async (phone) => {
    const result = await fetch(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
    return (await result.json()) as { code?: string };
  }, user.phone);
  expect(dev.code).toMatch(/^\d{6}$/);

  await trpcPost(page, 'auth.verifyOtp', { phone: user.phone, code: dev.code });
  const session = await trpcGet<{ userId: string; onboardingDone: boolean }>(page, 'auth.session');

  // `--repeat-each` reuses one server and DB, so a later repeat signs into the
  // user the previous repeat created; the profile (and its onboarding) stays.
  if (!session.onboardingDone) {
    await trpcPost(page, 'me.setCreature', {
      displayName: user.displayName,
      species: 'pig',
      colour: 'orig',
    });
    await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  }
  // Always re-applied: a repeat must not inherit the previous run's final mode.
  await trpcPost(page, 'me.setVisibility', { mode: user.mode });
  if (!session.onboardingDone) await trpcPost(page, 'me.completeOnboarding', null);
  return session.userId;
}

interface UserRig {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

async function createUser(browser: Browser, user: PresenceUser): Promise<UserRig> {
  const context = await browser.newContext({
    viewport: { width: 394, height: 853 },
    deviceScaleFactor: 2,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    geolocation: { latitude: user.point.lat, longitude: user.point.lng },
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  // Pin the browser clock before the first navigation, so the initial load
  // already reads the daytime instant.
  await day.pin(page);
  await mockMapTiles(page);
  const errors = watchErrors(page);
  const userId = await onboard(page, user);
  const signedIn = await context.request.post('/api/dev/session', { data: { userId } });
  expect(signedIn.ok()).toBeTruthy();
  return { context, page, errors };
}

/**
 * Reloads and waits for the server's reply to a presence.update. On a
 * `--repeat-each` repeat the store still holds the previous run's fix (stamped
 * with the shifted clock), so the new fix is throttled with 429 — the stored
 * fix satisfies the same precondition, so that reply counts too.
 */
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

/** Reloads for a fresh snapshot (a reload clears the query cache). */
async function reloadForSnapshot(page: Page): Promise<void> {
  const snapshot = page.waitForResponse(
    (response) => response.url().includes('/api/trpc/presence.snapshot') && response.ok(),
    { timeout: 25_000 },
  );
  await page.reload();
  await snapshot;
}

async function pillCount(page: Page, count: number): Promise<void> {
  await expect(page.getByRole('button', { name: `附近 ${count} 人` })).toBeVisible({
    timeout: 20_000,
  });
}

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

interface SnapshotData {
  ghosts: unknown[];
  nearbyCount: number;
}

/** Reads D's own snapshot JSON straight from the page. */
async function readSnapshot(page: Page, fixedBbox?: Bbox): Promise<TrpcData<SnapshotData>> {
  const response = await page.evaluate(async (fixedBbox) => {
    const map = (window as unknown as MapViewWindow).__bmMap;
    const bounds = map?.getBounds();
    const bbox =
      fixedBbox ??
      (bounds === undefined
        ? { west: 121.2, south: 24.95, east: 121.3, north: 24.97 }
        : {
            west: bounds.getWest(),
            south: bounds.getSouth(),
            east: bounds.getEast(),
            north: bounds.getNorth(),
          });
    const result = await fetch(
      `/api/trpc/presence.snapshot?input=${encodeURIComponent(JSON.stringify({ bbox }))}`,
    );
    const body = (await result.json()) as unknown;
    return { status: result.status, body };
  }, fixedBbox);
  expect(response.status).toBe(200);
  return response.body as TrpcData<SnapshotData>;
}

/** Reads a bbox off an object, or null when it carries none. */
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

/** Finds the bbox in a (batched) tRPC query input, whatever the wrapper. */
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
    // The browse camera spans ~0.002° across; the zoomed-out view ~0.008°.
    return bbox.east - bbox.west > 0.005 && bbox.north - bbox.south > 0.01;
  } catch {
    return false;
  }
}

/**
 * Zooms D's map out over 校門口 so the ghosts (cell centre + up to 80 m of
 * jitter) are inside the viewport, then waits for the snapshot the moveend
 * refetch (debounced 400 ms) produces before the caller asserts a count.
 *
 * Retried: right after a reload the browse-preset ease to D's fix can start
 * after our jump and finish with a narrower moveend, whose debounce timer
 * replaces ours, so the wide snapshot may never be requested on the first try.
 */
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

test.describe('presence snapshot privacy', () => {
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
    // Every run leaves the instance at its base clock.
    try {
      await day.reset();
    } finally {
      await clock.dispose();
    }
  });

  test('ghosts, nearby count, away zones and a coordinate-free log', async ({ browser }) => {
    const rigs: UserRig[] = [];
    try {
      const a = await createUser(browser, USER_A);
      rigs.push(a);
      const b = await createUser(browser, USER_B);
      rigs.push(b);
      const c = await createUser(browser, USER_C);
      rigs.push(c);
      const d = await createUser(browser, USER_D);
      rigs.push(d);

      // Each of A/B/C has a fix the server accepted before the clock moves.
      await loadHome(a.page);
      await loadHome(b.page);
      await loadHome(c.page);
      await loadHome(d.page);

      // 1. Right away no stranger is old enough, so D sees none and 0 nearby.
      await zoomOutOverGate(d.page);
      await expect(d.page.locator('[data-ghost-id]')).toHaveCount(0);
      await pillCount(d.page, 0);
      const early = await readSnapshot(d.page, WIDE_BBOX);
      expect(early.result.data.ghosts).toHaveLength(0);

      // 2. Age every stored fix past the 10-minute stranger delay, on the
      //    server and on every page (client throttles read Date.now).
      await day.advance(STRANGER_OFFSET_MS);

      await reloadForSnapshot(d.page);
      await zoomOutOverGate(d.page);
      // Only A is anonymous: B counts but is not a ghost, C is hidden, D is me.
      await expect(d.page.locator('[data-ghost-id]')).toHaveCount(1, { timeout: 20_000 });
      await pillCount(d.page, 2);
      const aged = await readSnapshot(d.page, WIDE_BBOX);
      expect(aged.result.data.ghosts).toHaveLength(1);
      expect(aged.result.data.nearbyCount).toBe(2);

      // The one ghost really is A: hiding A removes it and drops the count.
      await trpcPost(a.page, 'me.setVisibility', { mode: 'hidden' });
      await reloadForSnapshot(d.page);
      await zoomOutOverGate(d.page);
      await expect(d.page.locator('[data-ghost-id]')).toHaveCount(0);
      await pillCount(d.page, 1);
      const hidden = await readSnapshot(d.page, WIDE_BBOX);
      expect(hidden.result.data.ghosts).toHaveLength(0);
      expect(hidden.result.data.nearbyCount).toBe(1);
      await trpcPost(a.page, 'me.setVisibility', { mode: 'anon' });

      // 3. C appears nowhere in D's snapshot or its aliases.
      const snapshot = await readSnapshot(d.page);
      const snapshotText = JSON.stringify(snapshot);
      expect(snapshotText).not.toContain(USER_C.userId);
      expect(snapshotText).not.toContain(USER_C.displayName);
      expect(snapshot.result.data.ghosts.length).toBeLessThanOrEqual(1);

      // 4. The API's own log proves the capture works and leaks no coordinate.
      await expect
        .poll(
          async () => {
            try {
              return (await readFile(PRESENCE_LOG_PATH, 'utf8')).includes('presence.update');
            } catch {
              return false;
            }
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      const log = await readFile(PRESENCE_LOG_PATH, 'utf8');
      // A bare 6-digit fraction can collide with pino's `time`/`responseTime`
      // values by chance, so the digits check runs against the log without the
      // fields that never carry a coordinate.
      const logWithoutTimings = log
        .split('\n')
        .map((line) => {
          try {
            const entry: unknown = JSON.parse(line);
            if (entry === null || typeof entry !== 'object') return '';
            const record = { ...(entry as Record<string, unknown>) };
            delete record.time;
            delete record.pid;
            delete record.responseTime;
            delete record.reqId;
            return JSON.stringify(record);
          } catch {
            return '';
          }
        })
        .join('\n');
      for (const user of [USER_A, USER_B, USER_C, USER_D]) {
        for (const value of [user.point.lat, user.point.lng]) {
          for (const decimals of [4, 5, 6]) {
            expect(log).not.toContain(value.toFixed(decimals));
          }
          const digits = value.toFixed(6).split('.')[1] ?? '';
          expect(digits).toMatch(/^\d{6}$/);
          expect(logWithoutTimings).not.toContain(digits);
        }
      }

      for (const rig of rigs) expect(rig.errors).toEqual([]);
    } finally {
      for (const rig of rigs) await rig.context.close();
    }
  });
});
