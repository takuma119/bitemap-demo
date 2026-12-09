import { expect, test } from '@playwright/test';
import type { ConsoleMessage, Page } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';

import { befriend, createMeal, nextMeetAt, onboardUser, trpcGet, trpcPost } from '../lib/meals';

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    errors.push(String(err));
  });
  return errors;
}

function formatTaipeiHHMM(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

interface NotificationListResponse {
  items: Array<{
    id: string;
    kind: string;
    title: string;
    body: string;
    readAt: number | null;
    href: string;
  }>;
  nextCursor: string | null;
}

interface PushLogEntry {
  endpoint: string;
  payload: {
    title: string;
    body: string;
    href: string;
    tag?: string;
  };
}

test.describe('notifications and PWA (WP6.1)', () => {
  test('live invite toast, bell dot, deep link, read state, and mark all read', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errorsA = trackConsoleErrors(pageA);
    const errorsB = trackConsoleErrors(pageB);

    try {
      const userA = await onboardUser(pageA, '通知小王');
      const userB = await onboardUser(pageB, '通知小李');
      await befriend(pageA, userA.userId, userB.userId);

      // B opens map-home so its SSE stream is live.
      await pageB.goto('/');
      await expect(pageB.locator('.bm-bell')).toBeVisible({ timeout: 15_000 });

      // A invites B to a meal.
      const meetAt = nextMeetAt();
      const hhmm = formatTaipeiHHMM(meetAt);
      await createMeal(pageA, { meetAt, inviteUserIds: [userB.userId] });

      // Within 5s B sees the live toast and the bell dot.
      const expectedBody = `通知小王 邀你 ${hhmm} 吃飯`;
      await expect(pageB.locator('.bm-notif-toast')).toContainText(expectedBody, {
        timeout: 5_000,
      });
      await expect(pageB.locator('.bm-bell .bdg')).toBeVisible({ timeout: 5_000 });

      // B opens the bell → /notifications lists it first and unread.
      await pageB.locator('.bm-bell').click();
      await expect(pageB).toHaveURL(/\/notifications$/);

      const firstRow = pageB.locator('.bm-notif-row').first();
      await expect(firstRow).toContainText(expectedBody);
      await expect(firstRow).toHaveClass(/is-unread/);

      const listData = await trpcGet<NotificationListResponse>(pageB, 'notifications.list', {
        limit: 10,
      });
      const inviteItem = listData.items[0];
      expect(inviteItem?.body).toBe(expectedBody);
      const expectedHref = inviteItem?.href ?? '/meals-home';

      // Tap → navigates to item's href and shows the meal/invite.
      await firstRow.click();
      await expect(pageB).toHaveURL(
        new RegExp(`${expectedHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      );
      await expect(pageB.getByText('通知小王')).toBeVisible({ timeout: 10_000 });

      // Back on /notifications → the row is now read.
      await pageB.goto('/notifications');
      const backFirstRow = pageB.locator('.bm-notif-row').first();
      await expect(backFirstRow).toContainText(expectedBody);
      await expect(backFirstRow).not.toHaveClass(/is-unread/);

      // Trigger a second invite so we can test 全部已讀.
      await createMeal(pageA, { meetAt, inviteUserIds: [userB.userId] });
      await expect(pageB.locator('.bm-notif-row.is-unread')).toHaveCount(1, { timeout: 5_000 });

      await pageB.locator('.bm-notif-readall').click();
      await expect(pageB.locator('.bm-notif-dot')).toHaveCount(0);

      const badge = await trpcGet<{ bell: number }>(pageB, 'conversations.badge');
      expect(badge.bell).toBe(0);

      expect(errorsA).toEqual([]);
      expect(errorsB).toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('deep links: friend request and fixed-mode decision', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    const errorsA = trackConsoleErrors(pageA);
    const errorsB = trackConsoleErrors(pageB);

    try {
      const userA = await onboardUser(pageA, '深連甲');
      const userB = await onboardUser(pageB, '深連乙');

      // 1. Friend request: A -> B (not friends yet).
      await trpcPost(pageA, 'friends.request', { userId: userB.userId });

      await pageB.goto('/notifications');
      const friendRow = pageB.locator('.bm-notif-row', { hasText: '深連甲' }).first();
      await expect(friendRow).toBeVisible({ timeout: 10_000 });
      await friendRow.click();
      await expect(pageB).toHaveURL(/\/friends$/);
      await expect(pageB.getByText('陌生訊息')).toBeVisible();

      // 2. Decision: meal decided -> /meal-chat?id=<mealId>.
      await befriend(pageA, userA.userId, userB.userId);
      const mealId = await createMeal(pageA, {
        mode: 'swipe',
        inviteUserIds: [userB.userId],
      });
      const invites = await trpcGet<{ items: Array<{ inviteId: string; mealId: string }> }>(
        pageB,
        'meals.invitesForMe',
        {},
      );
      const invite = invites.items.find((item) => item.mealId === mealId);
      expect(invite, 'B should see the invite').toBeDefined();
      await trpcPost(pageB, 'meals.respondInvite', {
        inviteId: invite!.inviteId,
        action: 'accept',
      });
      await trpcPost(pageA, 'meals.decideNow', { id: mealId });

      await pageB.goto('/notifications');
      const decidedRow = pageB.locator('.bm-notif-row', { hasText: '就吃 ' }).first();
      await expect(decidedRow).toBeVisible({ timeout: 10_000 });
      await decidedRow.click();
      await expect(pageB).toHaveURL(new RegExp(`/meal-chat\\?id=${mealId}$`));
      await expect(pageB.locator('textarea, input').first()).toBeVisible({ timeout: 10_000 });

      expect(errorsA).toEqual([]);
      expect(errorsB).toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('push subscribe, offline delivery via fake transport, live suppression, and unsubscribe', async ({
    browser,
  }) => {
    const endpoint = `https://push.example.test/${randomBytes(8).toString('hex')}`;
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    // Stub Notification & PushManager before any page loads in ctxB.
    await ctxB.addInitScript((ep: string) => {
      let currentSub: {
        endpoint: string;
        toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
        unsubscribe: () => Promise<boolean>;
      } | null = null;

      const makeSub = () => ({
        endpoint: ep,
        toJSON: () => ({
          endpoint: ep,
          keys: {
            p256dh:
              'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
            auth: 'tBHItJI5svbpez7KI4CCXg',
          },
        }),
        unsubscribe: () => {
          currentSub = null;
          window.localStorage.removeItem('bm_test_push_sub');
          return Promise.resolve(true);
        },
      });

      if (window.localStorage.getItem('bm_test_push_sub') === '1') {
        currentSub = makeSub();
      }

      Object.defineProperty(window, 'Notification', {
        configurable: true,
        value: {
          permission: 'granted',
          requestPermission: () => Promise.resolve('granted'),
        },
      });

      if (typeof window.PushManager !== 'undefined') {
        window.PushManager.prototype.getSubscription = () =>
          Promise.resolve(currentSub as unknown as PushSubscription);
        window.PushManager.prototype.subscribe = () => {
          currentSub = makeSub();
          window.localStorage.setItem('bm_test_push_sub', '1');
          return Promise.resolve(currentSub as unknown as PushSubscription);
        };
      }
    }, endpoint);

    const pageA = await ctxA.newPage();
    let pageB = await ctxB.newPage();
    const errorsA = trackConsoleErrors(pageA);
    const errorsB = trackConsoleErrors(pageB);

    try {
      const userA = await onboardUser(pageA, '推播甲');
      const userB = await onboardUser(pageB, '推播乙');
      await befriend(pageA, userA.userId, userB.userId);

      // Enable SW registration and open Settings.
      await pageB.goto('/settings?sw=1');
      await pageB.evaluate(() => window.localStorage.setItem('bm_sw', '1'));
      await pageB.evaluate(() => navigator.serviceWorker.ready);

      const pushToggle = pageB.getByRole('switch', { name: '通知' });
      await expect(pushToggle).toBeVisible({ timeout: 10_000 });
      await expect(pushToggle).not.toBeChecked();
      await pushToggle.click();
      await expect(pushToggle).toBeChecked({ timeout: 10_000 });

      // Reload and verify toggle stays on.
      await pageB.reload();
      const pushToggleReloaded = pageB.getByRole('switch', { name: '通知' });
      await expect(pushToggleReloaded).toBeChecked({ timeout: 10_000 });

      // Close all of B's pages so B has no live SSE stream.
      await pageB.close();
      // Give the server a moment to observe the SSE close.
      await pageA.waitForTimeout(300);

      // Clear push log, then A sends B a DM.
      const delRes = await pageA.request.delete('/api/dev/push-log');
      expect(delRes.ok()).toBe(true);

      const opened = await trpcPost<{ conversationId: string }>(pageA, 'conversations.openDm', {
        userId: userB.userId,
      });
      await trpcPost(pageA, 'conversations.send', {
        conversationId: opened.conversationId,
        body: '今天吃什麼',
        clientId: randomUUID(),
      });

      // Poll GET /api/dev/push-log (≤ 10s) for B's endpoint.
      let entries: PushLogEntry[] = [];
      await expect
        .poll(
          async () => {
            const res = await pageA.request.get('/api/dev/push-log');
            const all = (await res.json()) as PushLogEntry[];
            entries = all.filter((e) => e.endpoint === endpoint);
            return entries.length;
          },
          { timeout: 10_000 },
        )
        .toBe(1);

      const entry = entries[0]!;
      expect(entry.payload.body).toBe('推播甲：今天吃什麼');
      expect(entry.payload.href).toBe(`/dm?id=${opened.conversationId}`);
      const serialized = JSON.stringify(entry);
      expect(serialized).not.toMatch(/\d+\.\d{4,}/);
      expect(serialized).not.toContain(userA.userId);
      expect(serialized).not.toContain(userB.userId);

      // Reopen B's page (live SSE stream) → another DM must not trigger push.
      pageB = await ctxB.newPage();
      const errorsB2 = trackConsoleErrors(pageB);
      await pageB.goto('/settings?sw=1');
      await expect(pageB.getByRole('switch', { name: '通知' })).toBeChecked({ timeout: 10_000 });
      await pageB.waitForTimeout(300);

      await trpcPost(pageA, 'conversations.send', {
        conversationId: opened.conversationId,
        body: '我在線上喔',
        clientId: randomUUID(),
      });
      await pageA.waitForTimeout(500);
      const afterLiveRes = await pageA.request.get('/api/dev/push-log');
      const afterLive = ((await afterLiveRes.json()) as PushLogEntry[]).filter(
        (e) => e.endpoint === endpoint,
      );
      expect(afterLive).toHaveLength(1);

      // Toggle off → pushUnsubscribe; close B's page; third DM → no new push.
      await pageB.getByRole('switch', { name: '通知' }).click();
      await expect(pageB.getByRole('switch', { name: '通知' })).not.toBeChecked({
        timeout: 10_000,
      });
      await pageB.close();
      await pageA.waitForTimeout(300);

      await trpcPost(pageA, 'conversations.send', {
        conversationId: opened.conversationId,
        body: '關掉推播了',
        clientId: randomUUID(),
      });
      await pageA.waitForTimeout(500);
      const afterOffRes = await pageA.request.get('/api/dev/push-log');
      const afterOff = ((await afterOffRes.json()) as PushLogEntry[]).filter(
        (e) => e.endpoint === endpoint,
      );
      expect(afterOff).toHaveLength(1);

      expect(errorsA).toEqual([]);
      expect(errorsB).toEqual([]);
      expect(errorsB2).toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('PWA manifest, PNG icons, service worker registration, and install card snooze', async ({
    browser,
  }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = trackConsoleErrors(page);

    try {
      await onboardUser(page, '安裝小陳');

      // 1. Manifest + PNG icons with declared dimensions.
      const manifestRes = await page.request.get('/manifest.webmanifest');
      expect(manifestRes.status()).toBe(200);
      const manifest = (await manifestRes.json()) as {
        display: string;
        start_url: string;
        icons: Array<{ src: string; sizes: string; type?: string }>;
      };
      expect(manifest.display).toBe('standalone');
      expect(typeof manifest.start_url).toBe('string');
      expect(manifest.start_url.length).toBeGreaterThan(0);
      expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

      for (const icon of manifest.icons) {
        const iconRes = await page.request.get(icon.src);
        expect(iconRes.status(), `icon ${icon.src}`).toBe(200);
        expect(iconRes.headers()['content-type']).toContain('image/png');
        const buf = await iconRes.body();
        // PNG IHDR width is bytes 16..19, height is bytes 20..23 (big-endian).
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        expect(`${width}x${height}`).toBe(icon.sizes);
      }

      // 2. Service worker registration with ?sw=1.
      await page.goto('/notifications?sw=1');
      const swScriptUrl = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return reg.active?.scriptURL ?? '';
      });
      expect(swScriptUrl).toMatch(/\/sw\.js$/);

      // 3. Install card: synthetic beforeinstallprompt -> 安裝 calls prompt() once, card gone.
      await page.evaluate(() => {
        const w = window as unknown as { __promptCalls?: number };
        w.__promptCalls = 0;
        const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
        };
        ev.prompt = () => {
          w.__promptCalls = (w.__promptCalls ?? 0) + 1;
          return Promise.resolve();
        };
        ev.userChoice = Promise.resolve({ outcome: 'accepted' });
        window.dispatchEvent(ev);
      });

      const installCard = page.locator('.bm-install');
      await expect(installCard).toBeVisible();
      await installCard.locator('.bm-install-btn').click();
      await expect(installCard).toBeHidden();
      const promptCalls = await page.evaluate(
        () => (window as unknown as { __promptCalls?: number }).__promptCalls ?? 0,
      );
      expect(promptCalls).toBe(1);

      // 4. Dismissing (✕) snoozes for 14 days: a second synthetic event stays hidden.
      await page.evaluate(() => {
        const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
        };
        ev.prompt = () => Promise.resolve();
        ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
        window.dispatchEvent(ev);
      });
      await expect(installCard).toBeVisible();
      await installCard.locator('.bm-install-close').click();
      await expect(installCard).toBeHidden();

      await page.evaluate(() => {
        const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
        };
        ev.prompt = () => Promise.resolve();
        ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
        window.dispatchEvent(ev);
      });
      await expect(installCard).toBeHidden();

      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
