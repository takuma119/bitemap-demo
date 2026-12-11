/**
 * WP3.6 DM: realtime delivery, unread counts on the 飯局與私訊 row and the
 * 約飯 tab, send idempotency, the report sheet and blocking.
 *
 * Two signed-in users share one server: A is the seeded persona 阿哲, B is a
 * throwaway account this spec creates (OTP plus the onboarding mutations).
 * B must not be a seeded persona: every new account's starter pack messages
 * 小美, so a shared persona's tab badge grows whenever another spec onboards
 * someone, and the unread assertions below would race it. The pair is also
 * befriended with `/api/dev/befriend` so the DM opens without a request.
 * Playwright runs the file's tests in order; the block test is last because a
 * block is permanent.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

interface TrpcData<T> {
  result: { data: T };
}

interface ConversationLike {
  id: string;
  kind: 'dm' | 'meal';
  unread: number;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()} ${message.location().url}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as TrpcData<T>;
  return body.result.data;
}

/** Calls a tRPC mutation from the page so the browser cookie jar is used. */
async function trpcPost<T>(page: Page, path: string, input: unknown): Promise<T> {
  const response = await page.evaluate(
    async ({ path, input }) => {
      const result = await fetch(`/api/trpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return { status: result.status, body: (await result.json()) as unknown };
    },
    { path, input },
  );
  expect(response.status, `POST ${path}`).toBe(200);
  return (response.body as TrpcData<T>).result.data;
}

/**
 * A 約飯 row matched by its title only. Group previews carry a sender name
 * (`小美：…`), so a plain `hasText` on the row would also match meal rows.
 */
function rowByTitle(page: Page, title: string) {
  return page
    .locator('.rows .row:visible')
    .filter({ has: page.locator('.tx b', { hasText: new RegExp(`^${title}$`) }) });
}

async function signIn(page: Page, handle: string): Promise<void> {
  const response = await page.context().request.post('/api/dev/session', { data: { handle } });
  expect(response.ok(), `dev session ${handle} HTTP ${response.status()}`).toBe(true);
}

/**
 * A fresh account for the peer: OTP sign-up plus the onboarding mutations, so
 * it owns its profile (and its own starter pack) instead of sharing a seeded
 * persona with every other spec.
 */
async function onboardPeer(page: Page, phone: string, displayName: string): Promise<void> {
  const base = test.info().project.use.baseURL;
  if (typeof base !== 'string') throw new Error('the chromium project needs a baseURL');
  const origin = new URL(base).origin;
  const post = async (path: string, data: unknown): Promise<void> => {
    const response = await page.context().request.post(`/api/trpc/${path}`, {
      data,
      headers: { origin },
    });
    expect(response.ok(), `POST ${path} HTTP ${response.status()}`).toBe(true);
  };
  await post('auth.requestOtp', { phone });
  const dev = await page.context().request.get(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
  expect(dev.ok(), 'dev OTP').toBe(true);
  const { code } = (await dev.json()) as { code?: string };
  expect(code).toMatch(/^\d{6}$/);
  await post('auth.verifyOtp', { phone, code });
  await post('me.setCreature', { displayName, species: 'pig', colour: 'orig' });
  await post('me.setTaste', { tags: [], budgetBand: 'any' });
  await post('me.setVisibility', { mode: 'anon' });
  await post('me.completeOnboarding', null);
}

const A_HANDLE = 'azhe';
const PEER_PHONE = '0912 556 801';
const PEER_NAME = '小美';

let contextA: BrowserContext;
let contextB: BrowserContext;
let pageA: Page;
let pageB: Page;
let errorsA: string[] = [];
let errorsB: string[] = [];
let dmId = '';

test.describe.serial('DM', () => {
  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    contextA = await browser.newContext();
    contextB = await browser.newContext();
    pageA = await contextA.newPage();
    pageB = await contextB.newPage();
    errorsA = watchErrors(pageA);
    errorsB = watchErrors(pageB);

    await signIn(pageA, A_HANDLE);
    await onboardPeer(pageB, PEER_PHONE, PEER_NAME);
    await pageA.goto('/meals-home');
    await pageB.goto('/meals-home');

    const a = await trpcGet<{ userId: string }>(pageA, 'auth.session');
    const b = await trpcGet<{ userId: string }>(pageB, 'auth.session');
    const befriended = await pageA.request.post('/api/dev/befriend', {
      data: { a: a.userId, b: b.userId },
    });
    expect(befriended.ok(), 'dev befriend').toBe(true);
    const opened = await trpcPost<{ conversationId: string }>(pageA, 'conversations.openDm', {
      userId: b.userId,
    });
    dmId = opened.conversationId;
  });

  test.afterAll(async () => {
    await contextA.close();
    await contextB.close();
  });

  test('delivers a message to the peer in under a second', async () => {
    test.setTimeout(60_000);
    await pageA.goto(`/dm?id=${dmId}`);
    await pageB.goto(`/dm?id=${dmId}`);
    await expect(pageA.locator('.inputbar input')).toBeVisible();
    await expect(pageB.locator('.inputbar input')).toBeVisible();

    await pageB.bringToFront();
    const text = '晚餐吃拉麵，12:30 見';
    await pageA.locator('.inputbar input').fill(text);
    const started = Date.now();
    await pageA.locator('.inputbar .ib.coral').click();
    await expect(pageB.locator('.msg .bb').filter({ hasText: text })).toBeVisible({
      timeout: 5_000,
    });
    const elapsed = Date.now() - started;
    console.log(`DELIVERY ${elapsed}ms`);
    expect(elapsed, 'click to bubble').toBeLessThan(1000);

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('counts unread on the row and the tab, then clears both on open', async () => {
    test.setTimeout(60_000);

    // Read the conversation to a zero baseline first.
    await trpcPost(pageA, 'conversations.send', {
      conversationId: dmId,
      body: '先把未讀清乾淨',
      clientId: crypto.randomUUID(),
    });
    await pageB.bringToFront();
    await pageB.goto(`/dm?id=${dmId}`);
    await expect(pageB.locator('.msg .bb').filter({ hasText: '先把未讀清乾淨' })).toBeVisible();
    await expect
      .poll(
        async () => {
          const list = await trpcGet<{ items: ConversationLike[] }>(pageB, 'conversations.list', {
            limit: 50,
          });
          return list.items.find((row) => row.id === dmId)?.unread ?? -1;
        },
        { timeout: 10_000 },
      )
      .toBe(0);

    await pageB.goto('/meals-home');
    await pageB.getByRole('button', { name: '聊天', exact: true }).click();
    const tabBadge = pageB.locator('.ph-tabs button').nth(1).locator('.bdg');
    const row = rowByTitle(pageB, '阿哲');
    // Wait for the list to render this row with no badge before reading the
    // tab baseline, or the list's own first render could be mistaken for zero.
    await expect(row).toBeVisible();
    await expect(row.locator('.bdg')).toHaveCount(0);
    // The 約飯 tab shows `conversations.badge.meals` (unread plus pending
    // invites and requests), so read the badge API itself rather than deriving
    // it from the conversation list: B's own starter pack carries both.
    const badge = await trpcGet<{ meals: number }>(pageB, 'conversations.badge');
    const baseline = badge.meals;
    if (baseline === 0) {
      await expect(tabBadge).toHaveCount(0);
    } else {
      await expect(tabBadge).toHaveText(String(baseline));
    }

    // Two new lines arrive live: the row shows 2 and the tab rises by 2.
    for (const body of ['第一則未讀', '第二則未讀']) {
      await trpcPost(pageA, 'conversations.send', {
        conversationId: dmId,
        body,
        clientId: crypto.randomUUID(),
      });
    }
    await expect(row.locator('.bdg')).toHaveText('2');
    await expect(tabBadge).toHaveText(String(baseline + 2));

    // Opening the DM marks them read; back on 約飯 both counters are gone.
    await pageB.bringToFront();
    await row.click();
    await expect(pageB).toHaveURL(new RegExp(`/dm\\?id=${dmId}`));
    await expect(pageB.locator('.msg .bb').filter({ hasText: '第二則未讀' })).toBeVisible();
    await pageB.goBack();
    const rowAfter = rowByTitle(pageB, '阿哲');
    await expect(rowAfter).toBeVisible();
    await expect(rowAfter.locator('.bdg')).toHaveCount(0);
    if (baseline === 0) {
      await expect(tabBadge).toHaveCount(0);
    } else {
      await expect(tabBadge).toHaveText(String(baseline));
    }

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('deduplicates a clientId and shows the text once', async () => {
    test.setTimeout(60_000);
    const body = '同一句話只出現一次';
    const clientId = crypto.randomUUID();
    const first = await trpcPost<{ id: string }>(pageA, 'conversations.send', {
      conversationId: dmId,
      body,
      clientId,
    });
    const second = await trpcPost<{ id: string }>(pageA, 'conversations.send', {
      conversationId: dmId,
      body,
      clientId,
    });
    expect(second.id).toBe(first.id);

    await pageB.bringToFront();
    await pageB.goto(`/dm?id=${dmId}`);
    await expect(pageB.locator('.msg .bb').filter({ hasText: body })).toHaveCount(1);

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('reports the peer with a reason and a note', async () => {
    test.setTimeout(60_000);
    await pageB.bringToFront();
    await pageB.goto(`/dm?id=${dmId}`);
    await pageB.locator('button[aria-label="更多"]').click();
    const sheet = pageB.locator('.modal');
    await expect(sheet).toBeVisible();

    await sheet.locator('.row').filter({ hasText: '檢舉' }).click();
    await sheet.getByRole('button', { name: '騷擾' }).click();
    await sheet.locator('.bm-dm-report-note textarea').fill('一直傳奇怪的訊息');
    await sheet.getByRole('button', { name: '送出檢舉' }).click();
    await expect(pageB.locator('.bm-toast')).toHaveText('已收到檢舉，我們會盡快處理');
    // There is no dev reports read route; the toast is the observable result.

    expect(errorsA, 'A console errors').toEqual([]);
    expect(errorsB, 'B console errors').toEqual([]);
  });

  test('blocks the peer: the sender is refused and the chat disappears', async () => {
    test.setTimeout(60_000);
    const blockedText = '封鎖之後不該送出';

    // A opens the DM before the block, so its cache is stale afterwards.
    await pageA.bringToFront();
    await pageA.goto(`/dm?id=${dmId}`);
    await expect(pageA.locator('.inputbar input')).toBeVisible();

    await pageB.bringToFront();
    await pageB.goto(`/dm?id=${dmId}`);
    await pageB.locator('button[aria-label="更多"]').click();
    await pageB.locator('.modal .row').filter({ hasText: '封鎖 阿哲' }).click();
    const confirm = pageB.locator('.bm-block-confirm');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: '封鎖', exact: true }).click();
    await expect(pageB).toHaveURL(/\/meals-home/);
    await expect(rowByTitle(pageB, '阿哲')).toHaveCount(0);

    // A's send is refused and leaves no bubble; the optimistic row is undone.
    await pageA.bringToFront();
    await pageA.locator('.inputbar input').fill(blockedText);
    await pageA.locator('.inputbar .ib.coral').click();
    await expect(pageA.locator('.bm-toast')).toHaveText('無法傳送訊息');
    await expect(pageA.locator('.msg .bb').filter({ hasText: blockedText })).toHaveCount(0);
    await pageB.bringToFront();
    await expect(pageB.getByText(blockedText)).toHaveCount(0);

    // Reloading A's 約飯 shows no DM row.
    await pageA.bringToFront();
    await pageA.goto('/meals-home');
    await pageA.getByRole('button', { name: '聊天', exact: true }).click();
    // Wait for the list to load (the skeleton also renders `.rows .row`) and
    // confirm on the server before asserting zero DM rows.
    await expect(pageA.locator('.bm-chat-skeleton')).toHaveCount(0);
    await expect
      .poll(
        async () => {
          const listA = await trpcGet<{ items: ConversationLike[] }>(pageA, 'conversations.list', {
            limit: 50,
          });
          return listA.items.some((item) => item.id === dmId);
        },
        { timeout: 10_000 },
      )
      .toBe(false);
    await expect(rowByTitle(pageA, '小美')).toHaveCount(0);

    // The refused fetch is the only allowed console error.
    const unexpectedA = errorsA.filter((entry) => !entry.includes('403'));
    expect(unexpectedA, 'A console errors other than the refused send').toEqual([]);
    expect(
      errorsA.filter((entry) => entry.includes('403')).length,
      'at most the one expected 403',
    ).toBeLessThanOrEqual(1);
    expect(errorsB, 'B console errors').toEqual([]);
  });
});
