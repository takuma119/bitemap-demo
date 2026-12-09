import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { onboardUser, trpcGet, trpcPost } from '../lib/meals';

async function newUserContext(
  browser: Browser,
  displayName: string,
): Promise<{
  ctx: BrowserContext;
  page: Page;
  userId: string;
  errors: string[];
  allowNextError: (pattern: RegExp) => void;
}> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors: string[] = [];
  const allowed: RegExp[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const idx = allowed.findIndex((re) => re.test(text));
    if (idx !== -1) {
      allowed.splice(idx, 1);
      return;
    }
    errors.push(text);
  });
  page.on('pageerror', (err) => errors.push(err.message));

  const { userId } = await onboardUser(page, displayName);
  return {
    ctx,
    page,
    userId,
    errors,
    allowNextError: (pattern: RegExp) => allowed.push(pattern),
  };
}

async function setRole(page: Page, userId: string, role: 'admin' | 'user'): Promise<void> {
  const res = await page.request.post('/api/dev/role', { data: { userId, role } });
  expect(res.ok(), `/api/dev/role HTTP ${res.status()}`).toBe(true);
}

test.describe('admin page (WP6.7 + WP6.2)', () => {
  test('gate: non-admin sees 沒有權限, no 管理 row in 設定, 0 console errors; API returns 401/403', async ({
    browser,
    request,
  }) => {
    // Anonymous API call → 401
    const anonRes = await request.get('/api/trpc/admin.reports.queue');
    expect(anonRes.status()).toBe(401);

    const user = await newUserContext(browser, '一般測試者');
    try {
      // Signed-in non-admin API call → 403
      const userRes = await user.page.request.get('/api/trpc/admin.reports.queue');
      expect(userRes.status()).toBe(403);

      await user.page.goto('/settings');
      await expect(user.page.getByText('安全中心')).toBeVisible();
      await expect(user.page.getByRole('button', { name: /^管理/ })).toHaveCount(0);

      await user.page.goto('/admin');
      await expect(user.page.getByText('沒有權限')).toBeVisible();
      expect(user.errors).toEqual([]);
    } finally {
      await user.ctx.close();
    }
  });

  test('queue + place hide/restore: 3 reports auto-hide, admin restores and resolves', async ({
    browser,
  }) => {
    const admin = await newUserContext(browser, '管理員甲');
    const u1 = await newUserContext(browser, '檢舉人一');
    const u2 = await newUserContext(browser, '檢舉人二');
    const u3 = await newUserContext(browser, '檢舉人三');

    try {
      await setRole(admin.page, admin.userId, 'admin');

      const created = await trpcPost<{ id: string }>(u1.page, 'places.create', {
        name: `待檢舉麵攤${Date.now() % 10000}`,
        category: 'noodles',
        lat: 24.9574,
        lng: 121.2421,
      });

      for (const reporter of [u1, u2, u3]) {
        await trpcPost(reporter.page, 'places.report', {
          id: created.id,
          kind: 'not_exist',
        });
      }
      // Also file a non-auto-dismissed report so the group stays in the queue after restore for 處理完成.
      await trpcPost(u1.page, 'places.report', {
        id: created.id,
        kind: 'hours_wrong',
      });

      // Auto-hidden after 3 not_exist reports
      const hiddenRes = await u1.page.request.get(
        `/api/trpc/places.get?input=${encodeURIComponent(JSON.stringify({ id: created.id }))}`,
      );
      expect(hiddenRes.status()).toBe(404);

      await admin.page.goto('/settings');
      await expect(admin.page.getByRole('button', { name: /^管理/ })).toBeVisible();
      await admin.page.getByRole('button', { name: /^管理/ }).click();
      await expect(admin.page).toHaveURL(/\/admin$/);

      const card = admin.page.locator(`[data-report-target="place:${created.id}"]`);
      await expect(card).toBeVisible();
      await expect(card.getByText(/3 人檢舉/)).toBeVisible();

      await card.getByRole('button', { name: '恢復' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已恢復');

      // Visible again to U1
      const visible = await trpcGet<{ id: string }>(u1.page, 'places.get', {
        id: created.id,
      });
      expect(visible.id).toBe(created.id);

      await card.getByRole('button', { name: '處理完成' }).click();
      await expect(card).toHaveCount(0);
      expect(admin.errors).toEqual([]);
    } finally {
      await Promise.all([admin.ctx.close(), u1.ctx.close(), u2.ctx.close(), u3.ctx.close()]);
    }
  });

  test('photo + comment hide and restore via queue', async ({ browser }) => {
    const admin = await newUserContext(browser, '管理員乙');
    const author = await newUserContext(browser, '發文者');
    const reporter = await newUserContext(browser, '回報者');

    try {
      await setRole(admin.page, admin.userId, 'admin');

      const place = await trpcPost<{ id: string }>(author.page, 'places.create', {
        name: `審核測試店${Date.now() % 10000}`,
        category: 'noodles',
        lat: 24.9578,
        lng: 121.2429,
      });

      const commentText = `測試留言-${Date.now() % 10000}`;
      const seededRes = await admin.page.request.post('/api/dev/seed-moderation', {
        data: {
          userId: author.userId,
          placeId: place.id,
          reporterId: reporter.userId,
          comment: commentText,
        },
      });
      expect(seededRes.ok()).toBe(true);
      const { visitId, photoId } = (await seededRes.json()) as {
        visitId: string;
        photoId: string;
      };

      // Photo is initially 200
      expect((await admin.page.request.get(`/media/${photoId}.webp`)).status()).toBe(200);

      await admin.page.goto('/admin');

      // Hide & restore photo
      const photoCard = admin.page.locator(`[data-report-target="photo:${photoId}"]`);
      await expect(photoCard).toBeVisible();
      await photoCard.getByRole('button', { name: '隱藏' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已隱藏');
      expect((await admin.page.request.get(`/media/${photoId}.webp`)).status()).toBe(404);

      await photoCard.getByRole('button', { name: '恢復' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已恢復');
      expect((await admin.page.request.get(`/media/${photoId}.webp`)).status()).toBe(200);

      // Hide & restore comment
      const commentCard = admin.page.locator(`[data-report-target="comment:${visitId}"]`);
      await expect(commentCard).toBeVisible();
      await commentCard.getByRole('button', { name: '隱藏' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已隱藏');

      const hiddenComments = await trpcGet<{ items: Array<{ text: string }> }>(
        reporter.page,
        'places.comments',
        { id: place.id },
      );
      expect(hiddenComments.items.some((c) => c.text === commentText)).toBe(false);

      await commentCard.getByRole('button', { name: '恢復' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已恢復');

      const restoredComments = await trpcGet<{ items: Array<{ text: string }> }>(
        reporter.page,
        'places.comments',
        { id: place.id },
      );
      expect(restoredComments.items.some((c) => c.text === commentText)).toBe(true);
      expect(admin.errors).toEqual([]);
    } finally {
      await Promise.all([admin.ctx.close(), author.ctx.close(), reporter.ctx.close()]);
    }
  });

  test('ban user signs them out on next request; unban allows signing in again', async ({
    browser,
  }) => {
    const admin = await newUserContext(browser, '管理員丙');
    const uniqueName = `被停權者${Date.now() % 10000}`;
    const u4 = await newUserContext(browser, uniqueName);

    try {
      await setRole(admin.page, admin.userId, 'admin');

      await u4.page.goto('/settings');
      await expect(u4.page.getByText('安全中心')).toBeVisible();

      await admin.page.goto('/admin');
      await admin.page.getByRole('tab', { name: '使用者' }).click();
      await admin.page.getByPlaceholder('搜尋名字或 @handle').fill(uniqueName);

      const userRow = admin.page.locator(`[data-admin-user="${u4.userId}"]`);
      await expect(userRow).toBeVisible();
      // Banning severs U4's open SSE stream on the server.
      u4.allowNextError(/ERR_INCOMPLETE_CHUNKED_ENCODING/i);
      await userRow.getByRole('button', { name: '停權' }).click();
      await admin.page.getByRole('button', { name: '確認停權' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已停權');

      // U4's next tRPC request hits 401 → app clears session and navigates to sign-in.
      u4.allowNextError(/401|Unauthorized/i);
      await u4.page.getByRole('button', { name: /編輯個人資料/ }).click();
      await expect(u4.page).toHaveURL(/\/onboard-phone$/);

      // Admin unbans U4
      await userRow.getByRole('button', { name: '解除停權' }).click();
      await admin.page.locator('.bm-admin-modal').getByRole('button', { name: '解除停權' }).click();
      await expect(admin.page.getByRole('status')).toContainText('已解除停權');

      // U4 can sign in again via a fresh dev session
      const reSignIn = await u4.page.context().request.post('/api/dev/session', {
        data: { userId: u4.userId },
      });
      expect(reSignIn.ok()).toBe(true);
      const session = await trpcGet<{ userId: string } | null>(u4.page, 'auth.session');
      expect(session?.userId).toBe(u4.userId);

      expect(admin.errors).toEqual([]);
      expect(u4.errors).toEqual([]);
    } finally {
      await Promise.all([admin.ctx.close(), u4.ctx.close()]);
    }
  });

  test('merge duplicate places keeps favourites from both and drops the other', async ({
    browser,
  }) => {
    const admin = await newUserContext(browser, '管理員丁');
    const u1 = await newUserContext(browser, '收藏者甲');
    const u2 = await newUserContext(browser, '收藏者乙');

    try {
      await setRole(admin.page, admin.userId, 'admin');
      const suffix = Date.now() % 10000;
      const name1 = `中原重複牛肉麵${suffix}`;
      const name2 = `中原重複牛肉麵${suffix}店`;

      const p1 = await trpcPost<{ id: string }>(u1.page, 'places.create', {
        name: name1,
        category: 'noodles',
        lat: 24.9565,
        lng: 121.2415,
      });
      // ~20 m away (force: true to bypass duplicate-creation warning)
      const p2 = await trpcPost<{ id: string }>(u2.page, 'places.create', {
        name: name2,
        category: 'noodles',
        lat: 24.95668,
        lng: 121.2415,
        force: true,
      });

      await trpcPost(u1.page, 'places.favorite', { id: p1.id, on: true });
      await trpcPost(u2.page, 'places.favorite', { id: p2.id, on: true });
      await trpcPost(u1.page, 'places.report', { id: p1.id, kind: 'duplicate' });

      await admin.page.goto('/admin');
      await admin.page.getByRole('tab', { name: '店家' }).click();

      const dupCard = admin.page.locator(`[data-duplicate-place="${p1.id}"]`);
      await expect(dupCard).toBeVisible();
      await dupCard.getByRole('button', { name: '合併' }).first().click();

      await expect(admin.page.getByText('保留哪一家？')).toBeVisible();
      await admin.page.getByRole('button', { name: `保留「${name1}」` }).click();
      await expect(admin.page.getByRole('status')).toContainText(/已合併，搬移 \d+ 筆/);

      // Dropped place 404s
      const droppedRes = await u1.page.request.get(
        `/api/trpc/places.get?input=${encodeURIComponent(JSON.stringify({ id: p2.id }))}`,
      );
      expect(droppedRes.status()).toBe(404);

      // Kept place keeps both users' favourites
      const p1ForU1 = await trpcGet<{ favourite: boolean }>(u1.page, 'places.get', {
        id: p1.id,
      });
      const p1ForU2 = await trpcGet<{ favourite: boolean }>(u2.page, 'places.get', {
        id: p1.id,
      });
      expect(p1ForU1.favourite).toBe(true);
      expect(p1ForU2.favourite).toBe(true);
      expect(admin.errors).toEqual([]);
    } finally {
      await Promise.all([admin.ctx.close(), u1.ctx.close(), u2.ctx.close()]);
    }
  });

  test('mock counts tab matches admin.mock.status', async ({ browser }) => {
    const admin = await newUserContext(browser, '管理員戊');
    try {
      await setRole(admin.page, admin.userId, 'admin');

      await admin.page.goto('/admin');
      await admin.page.getByRole('tab', { name: '示範資料' }).click();

      const expected = await trpcGet<{
        counts: Record<string, { mock: number; real: number }>;
      }>(admin.page, 'admin.mock.status');

      for (const [key, pair] of Object.entries(expected.counts)) {
        const row = admin.page.locator(`tr[data-count-key="${key}"]`);
        await expect(row).toBeVisible();
        await expect(row.locator('[data-count-col="mock"]')).toHaveText(String(pair.mock));
        await expect(row.locator('[data-count-col="real"]')).toHaveText(String(pair.real));
      }
      expect(admin.errors).toEqual([]);
    } finally {
      await admin.ctx.close();
    }
  });
});
