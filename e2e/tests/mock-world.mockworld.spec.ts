/**
 * WP3.9 mock-world journey on its own instance: a brand-new user lands in the
 * driver's world at noon (stranger ghosts after the 10-minute delay and the
 * starter pack), waves at a stranger and gets the persona's reply within 90 s
 * of server time, then turns 示範資料 off and the whole world disappears.
 *
 * The instance is the only one with `MOCK_DRIVER=on`, and its clock is moved
 * through `/api/dev/clock` (the driver computes the stranger delay from server
 * receipt time, so waiting in real time would never age a fix).
 */
import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

import { mockMapTiles } from '../lib/mock-tiles';
import { MOCKWORLD_BASE_URL } from '../lib/mockworld-constants';
import { PRESENCE_GATE } from '../lib/presence-constants';

const DAY_MS = 24 * 60 * 60 * 1_000;
const MINUTE_MS = 60_000;

/**
 * A Monday 11:50 Taipei. The real clock is usually before it, so the first
 * candidate is used; otherwise the next week's Monday keeps the offset positive
 * (a backward jump would stop the driver from recording a fresh fix).
 */
const MONDAY_1150_MS = Date.parse('2026-12-07T11:50:00+08:00');
/** The fixes recorded at 11:50 are exactly this old at the second target. */
const TARGET_1200_05_MS = 10 * MINUTE_MS + 5_000;

const TOWN_NAME = '中原大學';

interface TrpcData<T> {
  result: { data: T };
}

interface ConversationSummaryLike {
  id: string;
  kind: 'dm' | 'meal';
  title: string;
  lastMessage: { body: string; senderName: string | null; at: number } | null;
}

interface ConversationListLike {
  items: ConversationSummaryLike[];
  nextCursor: string | null;
}

interface FriendsOverviewLike {
  friendCount: number;
  inviteCount: number;
  requestCount: number;
}

interface BadgeLike {
  meals: number;
  requests: number;
  bell: number;
}

/** Collects every console/page error; the journey must produce none. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error')
      errors.push(`console: ${message.text()} ${message.location().url}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/** Same-origin tRPC query from the page (so the browser cookies are used). */
async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.evaluate(async (url) => {
    const result = await fetch(url);
    return { status: result.status, body: (await result.json()) as unknown };
  }, `/api/trpc/${path}${query}`);
  expect(response.status, `GET ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

async function setClockOffset(clock: APIRequestContext, offsetMs: number): Promise<void> {
  const response = await clock.post(`${MOCKWORLD_BASE_URL}/api/dev/clock`, {
    data: { offsetMs },
  });
  expect(response.ok(), `POST /api/dev/clock -> ${response.status()}`).toBe(true);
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

/**
 * Zooms out over 校門口 so every stranger in town falls inside the snapshot
 * bbox. Retried because the browse camera's initial ease can finish after our
 * jump and replace the wide moveend with a narrower one.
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
        map?.jumpTo({ center: [lng, lat], zoom: 14, pitch: 0, bearing: 0 });
      },
      { lng: PRESENCE_GATE.lng, lat: PRESENCE_GATE.lat },
    );
    if ((await snapshot) !== null) return;
  }
  throw new Error('map never refetched a snapshot for the zoomed-out view');
}

/** A 約飯 row matched by its title only (previews can contain names too). */
function rowByTitle(page: Page, title: string) {
  return page.locator('.rows .row').filter({ has: page.locator('.tx b', { hasText: title }) });
}

/** 好友 › 好友 shows the four starter-pack friends. */
async function expectStarterFriends(page: Page): Promise<void> {
  await page.goto('/friends');
  const view = page.locator('.ph-view[data-screen="friends"]');
  await expect(view.locator('.hd-t')).toHaveText('好友');
  for (const name of ['阿哲', '小美', 'Mia', '凱文']) {
    await expect(
      view.locator('.rows .row').filter({ hasText: name }).first(),
      `${name} is a starter friend`,
    ).toBeVisible({ timeout: 20_000 });
  }
}

/** The phone+OTP+creature+taste+visibility journey, ending on the map. */
async function signUpThroughOnboarding(page: Page, phone: string): Promise<void> {
  await page.goto('/onboard-phone');
  await page.locator('#ob-ph').fill(phone);
  await page.getByRole('button', { name: '傳送驗證碼' }).click();
  await page.waitForURL('**/onboard-code');

  await page.getByRole('button', { name: '自動填入' }).click();
  await page.waitForURL('**/onboard-creature', { timeout: 10_000 });
  await page.locator('#ob-nm').fill('小旅');
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForURL('**/onboard-taste');

  await page.getByRole('button', { name: '拉麵派' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForURL('**/onboard-visible');

  await page.getByRole('button', { name: '開啟定位' }).click();
  await expect(page.getByText(`你在 ${TOWN_NAME} 附近`)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: '加入', exact: true }).click();
  await expect(page.getByText(/已加入 中原的小鎮/)).toBeVisible();

  // 匿名 is the default; select it explicitly so the intent is recorded.
  await page.getByRole('button', { name: /大概位置/ }).click();
  await page.getByRole('button', { name: '開始' }).click();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 15_000 });
  await expect(page.locator('.ph-view[data-screen="map-home"]')).toBeVisible({
    timeout: 25_000,
  });
}

test.describe('mock world journey', () => {
  test.setTimeout(300_000);

  test.afterAll(async () => {
    // The offset is global to this instance; leave the next repeat a clean base.
    const clock = await request.newContext();
    try {
      await clock.post(`${MOCKWORLD_BASE_URL}/api/dev/clock`, { data: { offsetMs: 0 } });
    } finally {
      await clock.dispose();
    }
  });

  test('a new user meets the mock world at noon and can hide it', async ({ page, context }) => {
    const errors = watchErrors(page);

    // A fresh phone per repeat: the OTP resend window is 60 s per number.
    const repeat = test.info().repeatEachIndex;
    const phone = `0911 888 ${String(700 + repeat)}`;

    // Repeats share the instance and its presence store. Advancing a week per
    // repeat keeps each run's 11:50 fixes newer than the previous run's clock,
    // so the driver records a fresh batch even when the previous run timed out.
    let target1150 = MONDAY_1150_MS;
    while (target1150 <= Date.now()) target1150 += 7 * DAY_MS;
    target1150 += repeat * 7 * DAY_MS;
    const target1200 = target1150 + TARGET_1200_05_MS;

    const clock = await request.newContext();
    try {
      const offset1150 = target1150 - Date.now();
      await setClockOffset(clock, offset1150);

      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({
        latitude: PRESENCE_GATE.lat,
        longitude: PRESENCE_GATE.lng,
      });
      await mockMapTiles(page);
      await page.clock.setFixedTime(new Date(target1150));

      // The driver ticks every real second; three seconds guarantees a fix at
      // 11:50 before the clock jumps past the 10-minute delay.
      await page.waitForTimeout(3_000);

      await signUpThroughOnboarding(page, phone);

      // 12:00:05: the 11:50 fixes are now older than STRANGER_DELAY_MS. The map
      // stays mounted; panning refetches the snapshot against the new server
      // time (a reload would race the initial presence fix into its 5 s
      // server-side rate limit and log a console 429).
      const offset1200 = target1200 - Date.now();
      await setClockOffset(clock, offset1200);
      await page.clock.setFixedTime(new Date(target1200));
      await zoomOutOverGate(page);

      // ≥ 5 stranger ghosts on the map (the driver seeded 30 walkers).
      const ghosts = page.locator('[data-ghost-id]');
      await expect.poll(async () => ghosts.count(), { timeout: 25_000 }).toBeGreaterThanOrEqual(5);

      // Starter pack, counted where the API exposes it. The meal invite and the
      // open table have no screen until Phase 4, so only their counts are
      // asserted here (the open table has no count surface yet).
      const overview = await trpcGet<FriendsOverviewLike>(page, 'friends.overview');
      expect(overview.friendCount).toBe(4);
      expect(overview.inviteCount).toBe(1);
      expect(overview.requestCount).toBe(1);
      const badge = await trpcGet<BadgeLike>(page, 'conversations.badge');
      expect(badge.requests).toBe(1);
      expect(badge.meals).toBeGreaterThanOrEqual(overview.inviteCount);

      await expectStarterFriends(page);

      // 陌生訊息: the starter pack's request from 剛下課的番茄 (shown under its
      // alias, as a stranger request must be).
      await page.getByRole('button', { name: /陌生訊息/ }).click();
      await expect(
        page
          .locator('.card .inset')
          .filter({ hasText: /^嗨！我也想吃拉麵，\d{2}:\d{2} 前一起嗎？$/ })
          .first(),
      ).toBeVisible({ timeout: 20_000 });

      // 聊天: the 小美 DM and the 四人組 meal chat.
      await page.goto('/meals-home');
      await expect(rowByTitle(page, '小美').first()).toBeVisible({ timeout: 20_000 });
      await expect(
        page
          .locator('.rows .row')
          .filter({ hasText: /(午餐|晚餐)四人組/ })
          .first(),
      ).toBeVisible();

      // A ghost whose rotating bubble shows an active 想約飯 intent.
      await page.goto('/');
      await expect(page.locator('[data-map-ready="1"]')).toBeVisible({ timeout: 25_000 });
      await zoomOutOverGate(page);

      const baseline = new Set(
        (await trpcGet<ConversationListLike>(page, 'conversations.list', { limit: 50 })).items.map(
          (row) => row.id,
        ),
      );

      const bubbleGhost = page.locator('[data-ghost-id]').filter({ has: page.locator('.bm-say') });
      await expect(bubbleGhost).toHaveCount(1, { timeout: 45_000 });
      // Place labels sit above some markers at this zoom, so tap the marker
      // element directly instead of hit-testing at its screen point.
      await bubbleGhost.first().evaluate((element) => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      await expect(page).toHaveURL(/\/ghost-card\?g=/, { timeout: 15_000 });

      const card = page.locator('.bm-ghost-card');
      await expect(card).toBeVisible({ timeout: 20_000 });
      await card.getByRole('button', { name: '傳訊息' }).click();

      const wave = page.locator('.bm-wave');
      await expect(wave).toBeVisible();
      const waveBody = '嗨！一起吃點東西嗎？';
      await wave.locator('textarea').fill(waveBody);
      const sent = page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/requests.send') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await wave.getByRole('button', { name: '送出訊息請求' }).click();
      await sent;
      await page.waitForURL((url) => url.pathname === '/', { timeout: 15_000 });
      await expect(page.locator('.bm-toast')).toHaveText('已送出，等對方接受');

      // +91 s of server time makes the wave's 30–90 s reply job due; the
      // driver runs it on its next real-time tick.
      await setClockOffset(clock, offset1200 + 91_000);

      await expect
        .poll(
          async () => {
            const list = await trpcGet<ConversationListLike>(page, 'conversations.list', {
              limit: 50,
            });
            return list.items.filter((row) => row.kind === 'dm' && !baseline.has(row.id)).length;
          },
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(1);

      const after = await trpcGet<ConversationListLike>(page, 'conversations.list', {
        limit: 50,
      });
      const fresh = after.items.find((row) => row.kind === 'dm' && !baseline.has(row.id));
      expect(fresh, 'the accepted wave creates a DM').toBeDefined();
      if (fresh === undefined) throw new Error('missing wave DM');
      expect(fresh.lastMessage, 'the persona replies to the wave').not.toBeNull();
      const replyBody = fresh.lastMessage?.body ?? '';
      expect(replyBody).not.toBe('');

      // 聊天 shows the new DM with the persona's reply, and the DM itself has a
      // bubble that is not mine.
      await page.goto('/meals-home');
      const freshRow = rowByTitle(page, fresh.title).first();
      await expect(freshRow).toBeVisible({ timeout: 20_000 });
      await expect(freshRow).toContainText(replyBody);
      await freshRow.click();
      await expect(page).toHaveURL(new RegExp(`/dm\\?id=${fresh.id}`));
      await expect(page.locator('.dm-hd .dm-n b')).toHaveText(fresh.title);
      await expect(
        page.locator('.msg:not(.me) .bb').filter({ hasText: replyBody }).first(),
      ).toBeVisible({ timeout: 20_000 });

      // 示範資料 off: every persona disappears from the map, 好友 and 聊天.
      await page.goto('/settings');
      const toggle = page.getByRole('switch', { name: '示範資料' });
      await expect(toggle).toBeVisible({ timeout: 20_000 });
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      const hidden = page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/me.setMockVisible') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await toggle.click();
      await hidden;
      await expect(toggle).toHaveAttribute('aria-checked', 'false');

      // The map: only real users are left, and the only one is me.
      const emptySnapshot = page.waitForResponse(
        (response) => response.url().includes('/api/trpc/presence.snapshot') && response.ok(),
        { timeout: 25_000 },
      );
      await page.goto('/');
      await emptySnapshot;
      await expect.poll(() => page.locator('[data-ghost-id]').count(), { timeout: 20_000 }).toBe(0);

      // 好友: none of the four personas and no stranger request.
      await page.goto('/friends');
      await expect(page.locator('.bm-friend-skeleton')).toHaveCount(0, { timeout: 20_000 });
      for (const name of ['阿哲', '小美', 'Mia', '凱文']) {
        await expect(page.locator('.rows .row').filter({ hasText: name })).toHaveCount(0);
      }
      await page.getByRole('button', { name: /陌生訊息/ }).click();
      await expect(page.getByText('目前沒有陌生訊息')).toBeVisible();
      await expect(page.getByText(/嗨！我也想吃拉麵/)).toHaveCount(0);

      // 聊天: no persona DM or meal chat.
      await page.goto('/meals-home');
      await expect(page.locator('.bm-chat-skeleton')).toHaveCount(0, { timeout: 20_000 });
      await expect(page.locator('.rows .row').filter({ hasText: '小美' })).toHaveCount(0);
      await expect(page.locator('.rows .row').filter({ hasText: /(午餐|晚餐)四人組/ })).toHaveCount(
        0,
      );

      // Back on: 阿哲 returns to 好友.
      await page.goto('/settings');
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      const shown = page.waitForResponse(
        (response) =>
          response.url().includes('/api/trpc/me.setMockVisible') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await toggle.click();
      await shown;
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expectStarterFriends(page);

      expect(errors, 'console errors').toEqual([]);
    } finally {
      await clock.dispose();
    }
  });
});
